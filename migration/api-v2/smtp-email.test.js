'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSmtpMailer, probeSmtpTls, SmtpDeliveryError } = require('./smtp-email');
const { EventEmitter } = require('node:events');

const CONFIG = { host: 'mail.mah-gold.ir', port: 465, secure: true, user: 'admin@mah-gold.ir', pass: 'fixture-value', from: 'admin@mah-gold.ir' };

test('SMTP requires authenticated implicit TLS configuration', () => {
  assert.throws(() => createSmtpMailer({ ...CONFIG, port: 587 }), /SMTP_PORT=465/);
  assert.throws(() => createSmtpMailer({ ...CONFIG, secure: false }), /SMTP_SECURE=true/);
  assert.throws(() => createSmtpMailer({ ...CONFIG, pass: '' }), /SMTP_PASSWORD/);
  assert.throws(() => createSmtpMailer({ ...CONFIG, from: 'invalid' }), /MAHGOLD_EMAIL_FROM/);
});

test('invalid OTP and SMS requests never open a connection', async () => {
  let connections = 0;
  const mailer = createSmtpMailer({ ...CONFIG, connect: () => { connections++; throw new Error('unexpected'); } });
  await assert.rejects(mailer.sendAdminOtp({ email: 'bad', code: '123456', expiresInSeconds: 300 }), error => error instanceof SmtpDeliveryError && error.code === 'invalid_otp_email_request');
  await assert.rejects(mailer.sendCustomerOtp({ channel: 'sms', destination: '+989121234567', code: '123456', expiresInSeconds: 300 }), error => error.code === 'sms_delivery_not_configured');
  assert.equal(connections, 0);
});

test('SMTP transport failures are sanitized', async () => {
  const mailer = createSmtpMailer({ ...CONFIG, connect: () => { throw new Error('private fixture detail'); } });
  await assert.rejects(mailer.sendAdminOtp({ email: 'admin@example.test', code: '123456', expiresInSeconds: 300 }), error => error.code === 'smtp_delivery_failed' && !error.message.includes('private fixture detail'));
});

test('SMTP TLS probe verifies the certificate and reads only the server greeting', async () => {
  const socket = new EventEmitter();
  socket.authorized = true;
  socket.destroyed = false;
  socket.setTimeout = () => {};
  socket.destroy = () => { socket.destroyed = true; };
  const connect = options => {
    assert.equal(options.host, CONFIG.host);
    assert.equal(options.port, 465);
    assert.equal(options.servername, CONFIG.host);
    assert.equal(options.rejectUnauthorized, true);
    process.nextTick(() => {
      socket.emit('secureConnect');
      queueMicrotask(() => socket.emit('data', Buffer.from('220 mail.example.test ESMTP ready\\r\\n')));
    });
    return socket;
  };
  const result = await probeSmtpTls({ host: CONFIG.host, port: 465, secure: true, connect });
  assert.deepEqual(result, { tls: 'authorized', smtp: 'greeting_received' });
  assert.equal(socket.destroyed, true);
});

test('SMTP TLS probe rejects invalid certificate and never issues SMTP commands', async () => {
  const socket = new EventEmitter();
  socket.authorized = false;
  socket.destroyed = false;
  socket.setTimeout = () => {};
  socket.destroy = () => { socket.destroyed = true; };
  const connect = () => {
    process.nextTick(() => socket.emit('secureConnect'));
    return socket;
  };
  await assert.rejects(
    probeSmtpTls({ host: CONFIG.host, connect }),
    error => error.code === 'smtp_tls_certificate_invalid'
  );
  assert.equal(socket.destroyed, true);
});

test('SMTP TLS probe rejects insecure or non-465 configuration before connecting', async () => {
  let connections = 0;
  const connect = () => { connections++; };
  await assert.rejects(probeSmtpTls({ host: CONFIG.host, port: 587, connect }), /smtp_probe_configuration_invalid/);
  await assert.rejects(probeSmtpTls({ host: CONFIG.host, secure: false, connect }), /smtp_probe_configuration_invalid/);
  assert.equal(connections, 0);
});
