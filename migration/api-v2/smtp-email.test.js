'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createSmtpMailer, SmtpDeliveryError } = require('./smtp-email');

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
