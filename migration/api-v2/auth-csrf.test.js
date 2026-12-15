'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAuthRouter } = require('./auth');

const OTP_SECRET = 'o'.repeat(48);
const RATE_SECRET = 'r'.repeat(48);
const RAW_SESSION = 'existing-opaque-customer-session';

async function serve(pool, t) {
  const app = express();
  app.use(express.json());
  const testPool = {
    query: pool.query.bind(pool),
    async connect() {
      return {
        query: pool.query.bind(pool),
        release() {}
      };
    }
  };
  app.use('/api/auth', createAuthRouter({
    pool: testPool, otpHmacSecret: OTP_SECRET, rateHmacSecret: RATE_SECRET
  }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

function sessionRow() {
  return { rowCount: 1, rows: [{
    session_id: 'session-row-id', user_id: 'customer-row-id',
    csrf_digest: 'a'.repeat(64), email: null, phone: '+989123456789',
    full_name: 'Customer', role: 'customer', is_active: true
  }] };
}

test('GET /csrf requires a valid session and rotates only its stored CSRF digest', async t => {
  const calls = [];
  const base = await serve({ async query(sql, values) {
    calls.push({ sql, values });
    if (sql.includes('FROM mahgold_private.auth_sessions')) return sessionRow();
    return { rowCount: 1, rows: [] };
  } }, t);
  const response = await fetch(base + '/api/auth/csrf', {
    headers: { Cookie: 'mahgold_session=' + RAW_SESSION }
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.match(body.csrfToken, /^[A-Za-z0-9_-]{40,}$/);
  assert.equal(calls.length, 2);
  assert.match(calls[0].sql, /s\.token_digest = \$1/);
  assert.match(calls[1].sql, /UPDATE mahgold_private\.auth_sessions SET csrf_digest/);
  assert.deepEqual(calls[1].values, [
    crypto.createHmac('sha256', RATE_SECRET).update('csrf:' + body.csrfToken).digest('hex'),
    'session-row-id'
  ]);
});

test('GET /csrf rejects requests without a customer session', async t => {
  let queried = false;
  const base = await serve({ async query() { queried = true; return { rowCount: 0, rows: [] }; } }, t);
  const response = await fetch(base + '/api/auth/csrf');
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { ok: false, error: 'authentication_required' });
  assert.equal(queried, false);
});
