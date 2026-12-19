'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAuthRouter } = require('./auth');

const OTP_SECRET = 'o'.repeat(48);
const RATE_SECRET = 'r'.repeat(48);
const RAW_SESSION = 'opaque-checkout-session-token';
const CSRF = 'checkout-csrf-token';
const SESSION_ID = '00000000-0000-4000-8000-000000000101';
const USER_ID = '00000000-0000-4000-8000-000000000102';
const OTP_ID = '00000000-0000-4000-8000-000000000103';
const DESTINATION = '+989121234567';
const TOKEN_DIGEST = crypto.createHash('sha256').update(RAW_SESSION).digest('hex');
const CSRF_DIGEST = crypto.createHmac('sha256', RATE_SECRET).update('csrf:' + CSRF).digest('hex');

function sessionRow() {
  return {
    session_id: SESSION_ID, user_id: USER_ID, csrf_digest: CSRF_DIGEST,
    email: null, phone: null, phone_verified_at: null,
    full_name: 'Customer', role: 'customer', is_active: true
  };
}

async function serve(pool, sendCheckoutSmsOtp, t) {
  const app = express();
  app.use(express.json());
  app.use('/api/auth', createAuthRouter({
    pool, otpHmacSecret: OTP_SECRET, rateHmacSecret: RATE_SECRET,
    sendCheckoutSmsOtp
  }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

function requestHeaders() {
  return {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
}

test('checkout OTP fails closed when no SMS provider is configured', async t => {
  let connects = 0;
  const pool = {
    async query(sql) {
      assert.match(sql, /FROM mahgold_private\.auth_sessions/);
      return { rowCount: 1, rows: [sessionRow()] };
    },
    async connect() { connects++; throw new Error('must not connect without provider'); }
  };
  const base = await serve(pool, undefined, t);
  const response = await fetch(base + '/api/auth/checkout/otp/request', {
    method: 'POST', headers: requestHeaders(),
    body: JSON.stringify({ destination: '09121234567' })
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    ok: false, error: 'checkout_sms_delivery_not_configured'
  });
  assert.equal(connects, 0);
});

test('checkout OTP request and verification are session-bound and issue a one-use proof', async t => {
  let deliveredCode = '';
  let insertedOtpArgs;
  let grantedArgs;
  const otpDigest = code => crypto.createHmac('sha256', OTP_SECRET)
    .update(DESTINATION + ':checkout:' + code).digest('hex');

  const client = {
    async query(sql, args = []) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rowCount: 0, rows: [] };
      if (sql.includes('SELECT id FROM mahgold_private.auth_sessions')) {
        assert.deepEqual(args, [SESSION_ID, USER_ID, TOKEN_DIGEST]);
        return { rowCount: 1, rows: [{ id: SESSION_ID }] };
      }
      if (sql.includes('INSERT INTO mahgold_private.auth_rate_limits')) return { rowCount: 1, rows: [{ request_count: 1 }] };
      if (sql.includes('SELECT 1 FROM mahgold_private.auth_otps')) return { rowCount: 0, rows: [] };
      if (sql.includes('UPDATE mahgold_private.auth_otps SET consumed_at = now()') && sql.includes('WHERE destination')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INSERT INTO mahgold_private.auth_otps')) {
        insertedOtpArgs = args;
        return { rowCount: 1, rows: [{ id: OTP_ID }] };
      }
      if (sql.includes('SELECT id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps')) {
        assert.deepEqual(args, [USER_ID, SESSION_ID, DESTINATION]);
        return { rowCount: 1, rows: [{
          id: OTP_ID, code_digest: otpDigest(deliveredCode), attempts: 0,
          expires_at: new Date(Date.now() + 240000)
        }] };
      }
      if (sql.includes('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id')) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('UPDATE public.app_users SET phone')) {
        assert.deepEqual(args, [USER_ID, DESTINATION]);
        return { rowCount: 1, rows: [{ id: USER_ID }] };
      }
      if (sql.includes('SELECT mahgold_private.grant_customer_checkout_otp')) {
        grantedArgs = args;
        return { rowCount: 1, rows: [{ grant_customer_checkout_otp: null }] };
      }
      throw new Error('Unexpected SQL in checkout OTP test: ' + sql);
    },
    release() {}
  };
  const pool = {
    async query(sql) {
      assert.match(sql, /FROM mahgold_private\.auth_sessions/);
      return { rowCount: 1, rows: [sessionRow()] };
    },
    async connect() { return client; }
  };
  const base = await serve(pool, async ({ destination, code, expiresInSeconds }) => {
    assert.equal(destination, DESTINATION);
    assert.equal(expiresInSeconds, 300);
    deliveredCode = code;
  }, t);

  const request = await fetch(base + '/api/auth/checkout/otp/request', {
    method: 'POST', headers: requestHeaders(),
    body: JSON.stringify({ destination: '09121234567' })
  });
  assert.equal(request.status, 202);
  assert.equal((await request.json()).ok, true);
  assert.ok(insertedOtpArgs);
  assert.equal(insertedOtpArgs[0], USER_ID);
  assert.equal(insertedOtpArgs[1], SESSION_ID);
  assert.equal(insertedOtpArgs[2], DESTINATION);
  assert.equal(insertedOtpArgs[3], otpDigest(deliveredCode));

  const verify = await fetch(base + '/api/auth/checkout/otp/verify', {
    method: 'POST', headers: requestHeaders(),
    body: JSON.stringify({ destination: DESTINATION, code: deliveredCode })
  });
  assert.equal(verify.status, 200);
  assert.deepEqual(await verify.json(), { ok: true, verified: true, expiresInSeconds: 300 });
  assert.deepEqual(grantedArgs, [TOKEN_DIGEST, OTP_ID]);
});

test('checkout OTP endpoints reject missing CSRF before touching the database', async t => {
  let queried = false;
  const pool = {
    async query() { queried = true; return { rowCount: 1, rows: [sessionRow()] }; },
    async connect() { throw new Error('must not connect'); }
  };
  const base = await serve(pool, async () => {}, t);
  const response = await fetch(base + '/api/auth/checkout/otp/verify', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ destination: DESTINATION, code: '123456' })
  });
  assert.equal(response.status, 403);
  assert.equal(queried, true); // Session lookup only; no OTP query or transaction.
});
