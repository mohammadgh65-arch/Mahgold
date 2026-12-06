'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Duplex } = require('node:stream');
const { createSmtpMailer, SmtpDeliveryError } = require('./smtp-email');

const CONFIG = {
  host: 'mail.mah-gold.ir',
  port: 465,
  secure: true,
  user: 'admin@mah-gold.ir',
  pass: 'fixture-password',
  from: 'admin@mah-gold.ir'
};

function smtpFixture({ rcptCode = 250, ehloResponse } = {}) {
  const writes = [];
  let dataAccepted = false;
  const socket = new Duplex({
    read() {},
    write(chunk, encoding, callback) {
      const value = chunk.toString('utf8');
      writes.push(value);
      queueMicrotask(() => {
        if (value.startsWith('EHLO ')) {
          socket.push(ehloResponse || '250-mail.test\r\n250-AUTH PLAIN\r\n250 SIZE 100000\r\n');
        } else if (value.startsWith('AUTH PLAIN ')) {
          const decoded = Buffer.from(value.trim().slice('AUTH PLAIN '.length), 'base64').toString('utf8');
          assert.equal(decoded, '\0' + CONFIG.user + '\0' + CONFIG.pass);
          socket.push('235 2.7.0 authenticated\r\n');
        } else if (value.startsWith('MAIL FROM:')) {
          socket.push('250 2.1.0 sender ok\r\n');
        } else if (value.startsWith('RCPT TO:')) {
          socket.push(String(rcptCode) + (rcptCode === 250 || rcptCode === 251 ? ' 2.1.5 recipient ok\r\n' : ' 5.1.1 recipient rejected\r\n'));
        } else if (value === 'DATA\r\n') {
          socket.push('354 end with dot\r\n');
        } else if (value.endsWith('\r\n.\r\n')) {
          dataAccepted = true;
          socket.push('250 2.0.0 queued\r\n');
        } else if (value === 'QUIT\r\n') {
          socket.push('221 2.0.0 bye\r\n');
        } else {
          socket.destroy(new Error('Unexpected SMTP client write'));
        }
      });
      callback();
    }
  });
  // net.Socket exposes setTimeout; Duplex does not implement it by default.
  socket.setTimeout = function setTimeout() { return this; };

  const connect = options => {
    assert.equal(options.host, CONFIG.host);
    assert.equal(options.port, 465);
    assert.equal(options.servername, CONFIG.host);
    assert.equal(options.rejectUnauthorized, true);
    queueMicrotask(() => {
      socket.emit('secureConnect');
      socket.push('220 mail.test ESMTP ready\r\n');
    });
    return socket;
  };

  return { connect, writes, get dataAccepted() { return dataAccepted; } };
}

test('complete implicit-TLS SMTP exchange handles multiline EHLO and 251 recipient acceptance', async () => {
  const fixture = smtpFixture({ rcptCode: 251 });
  const mailer = createSmtpMailer({ ...CONFIG, connect: fixture.connect });
  const result = await mailer.sendAdminOtp({
    email: 'admin@example.test',
    code: '123456',
    expiresInSeconds: 300
  });

  assert.deepEqual(result, { accepted: true });
  assert.equal(fixture.dataAccepted, true);
  assert.deepEqual(
    fixture.writes.filter(value => /^(EHLO|AUTH|MAIL FROM|RCPT TO|DATA|QUIT)/.test(value.trim())),
    [
      'EHLO mah-gold.ir\r\n',
      'AUTH PLAIN ' + Buffer.from('\0' + CONFIG.user + '\0' + CONFIG.pass).toString('base64') + '\r\n',
      'MAIL FROM:<' + CONFIG.from + '>\r\n',
      'RCPT TO:<admin@example.test>\r\n',
      'DATA\r\n',
      'QUIT\r\n'
    ]
  );
  const message = fixture.writes.find(value => value.startsWith('From: '));
  assert.ok(message);
  assert.match(message, /To: <admin@example\.test>/);
  assert.match(message, /Subject: =\?UTF-8\?B\?/);
  assert.match(message, /Content-Type: multipart\/alternative/);
  assert.match(message, /کد یک‌بارمصرف شما/);
});

test('SMTP recipient rejection stops before DATA and is exposed as a sanitized error', async () => {
  const fixture = smtpFixture({ rcptCode: 550 });
  const mailer = createSmtpMailer({ ...CONFIG, connect: fixture.connect });

  await assert.rejects(
    mailer.sendAdminOtp({
      email: 'admin@example.test',
      code: '123456',
      expiresInSeconds: 300
    }),
    error => error instanceof SmtpDeliveryError &&
      error.code === 'smtp_server_rejected_request' &&
      !error.message.includes('admin@example.test')
  );

  assert.equal(fixture.dataAccepted, false);
  assert.equal(fixture.writes.some(value => value === 'DATA\r\n'), false);
  assert.equal(fixture.writes.some(value => value.startsWith('From: ')), false);
  assert.equal(fixture.writes.some(value => value === 'QUIT\r\n'), false);
});


test('SMTP refuses AUTH PLAIN when the server does not advertise it', async () => {
  const fixture = smtpFixture({
    ehloResponse: '250-mail.test\r\n250 SIZE 100000\r\n'
  });
  const mailer = createSmtpMailer({ ...CONFIG, connect: fixture.connect });

  await assert.rejects(
    mailer.sendAdminOtp({
      email: 'admin@example.test',
      code: '123456',
      expiresInSeconds: 300
    }),
    error => error instanceof SmtpDeliveryError && error.code === 'smtp_auth_not_supported'
  );

  assert.equal(fixture.writes.some(value => value.startsWith('AUTH PLAIN ')), false);
  assert.equal(fixture.writes.some(value => value.startsWith('MAIL FROM:')), false);
});

test('SMTP rejects a multiline response that changes reply code mid-response', async () => {
  const fixture = smtpFixture({
    ehloResponse: '250-mail.test\r\n550 unexpected\r\n250 completed\r\n'
  });
  const mailer = createSmtpMailer({ ...CONFIG, connect: fixture.connect });

  await assert.rejects(
    mailer.sendAdminOtp({
      email: 'admin@example.test',
      code: '123456',
      expiresInSeconds: 300
    }),
    error => error instanceof SmtpDeliveryError && error.code === 'smtp_invalid_response'
  );

  assert.equal(fixture.writes.some(value => value.startsWith('AUTH PLAIN ')), false);
});
