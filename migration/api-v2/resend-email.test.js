'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createResendMailer, ResendDeliveryError, API_URL } = require('./resend-email');

const KEY = 're_test_secret_123456789';
const FROM = 'Mahgold <noreply@mah-gold.ir>';

test('Resend adapter sends customer OTP by email using server-side bearer credentials', async () => {
  let request;
  const mailer = createResendMailer({
    apiKey: KEY,
    from: FROM,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, status: 200, json: async () => ({ id: 'email_test_1' }) };
    }
  });
  const result = await mailer.sendCustomerOtp({
    channel: 'email', destination: 'customer@example.test', code: '123456', expiresInSeconds: 300
  });
  const body = JSON.parse(request.options.body);
  assert.equal(result.accepted, true);
  assert.equal(request.url, API_URL);
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.Authorization, 'Bearer ' + KEY);
  assert.deepEqual(body.to, ['customer@example.test']);
  assert.equal(body.from, FROM);
  assert.match(body.text, /123456/);
  assert.match(body.html, /dir="rtl"/);
});

test('Resend adapter supports admin OTP and explicitly refuses SMS delivery', async () => {
  let recipient;
  const mailer = createResendMailer({
    apiKey: KEY,
    from: FROM,
    fetchImpl: async (_url, options) => {
      recipient = JSON.parse(options.body).to[0];
      return { ok: true, status: 200 };
    }
  });
  await mailer.sendAdminOtp({ email: 'admin@example.test', code: '654321', expiresInSeconds: 300 });
  assert.equal(recipient, 'admin@example.test');
  await assert.rejects(
    mailer.sendCustomerOtp({ channel: 'sms', destination: '+989121234567', code: '123456', expiresInSeconds: 300 }),
    error => error.code === 'sms_delivery_not_configured'
  );
});

test('Resend adapter validates credentials, sender, destination and OTP before network calls', async () => {
  assert.throws(() => createResendMailer({ apiKey: 'bad', from: FROM }), /RESEND_API_KEY/);
  assert.throws(() => createResendMailer({ apiKey: KEY, from: 'not-an-email' }), /verified sender/);
  let calls = 0;
  const mailer = createResendMailer({
    apiKey: KEY, from: FROM,
    fetchImpl: async () => { calls++; return { ok: true }; }
  });
  await assert.rejects(
    mailer.sendAdminOtp({ email: 'bad-email', code: '123456', expiresInSeconds: 300 }),
    error => error.code === 'invalid_otp_email_request'
  );
  await assert.rejects(
    mailer.sendAdminOtp({ email: 'admin@example.test', code: '12345', expiresInSeconds: 300 }),
    error => error.code === 'invalid_otp_email_request'
  );
  assert.equal(calls, 0);
});

test('Resend adapter maps provider auth and network failures without exposing credentials', async () => {
  const unauthorized = createResendMailer({
    apiKey: KEY, from: FROM,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => KEY })
  });
  await assert.rejects(
    unauthorized.sendAdminOtp({ email: 'admin@example.test', code: '123456', expiresInSeconds: 300 }),
    error => error instanceof ResendDeliveryError &&
      error.code === 'resend_authentication_failed' && !error.message.includes(KEY)
  );

  const network = createResendMailer({
    apiKey: KEY, from: FROM,
    fetchImpl: async () => { throw new Error(KEY); }
  });
  await assert.rejects(
    network.sendAdminOtp({ email: 'admin@example.test', code: '123456', expiresInSeconds: 300 }),
    error => error.code === 'resend_network_error' && !error.message.includes(KEY)
  );
});
