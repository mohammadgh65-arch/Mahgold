'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createCustomerSessionMiddleware } = require('./auth');

function response() {
  return {
    statusCode: 200, body: null, cleared: false,
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    clearCookie(name, options) { this.cleared = { name, options }; }
  };
}

test('resolves customer identity only from the verified opaque session cookie', async () => {
  const raw = 'server-issued-session-token-not-a-customer-id';
  const expectedDigest = crypto.createHash('sha256').update(raw).digest('hex');
  let queryArgs, queryText;
  const pool = { async query(sql, args) {
    queryText = sql; queryArgs = args;
    return { rowCount: 1, rows: [{
      session_id: 'session-uuid', user_id: 'verified-user-uuid',
      csrf_digest: 'a'.repeat(64), email: 'customer@example.com',
      phone: null, full_name: 'Customer', role: 'customer', is_active: true
    }] };
  } };
  const middleware = createCustomerSessionMiddleware(pool);
  const req = {
    headers: { cookie: 'other=value; mahgold_session=' + encodeURIComponent(raw) },
    body: { customer_id: 'attacker-selected-user', user_id: 'attacker-selected-user' }
  };
  const res = response();
  let nextCalled = false;
  await middleware(req, res, error => { if (error) throw error; nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(req.auth.user_id, 'verified-user-uuid');
  assert.notEqual(req.auth.user_id, req.body.customer_id);
  assert.equal(req.rawSessionToken, raw);
  assert.deepEqual(queryArgs, [expectedDigest]);
  assert.match(queryText, /s\.revoked_at IS NULL/);
  assert.match(queryText, /s\.expires_at > now\(\)/);
  assert.match(queryText, /u\.is_active = true/);
});

test('rejects missing session cookie without querying PostgreSQL', async () => {
  let queried = false;
  const middleware = createCustomerSessionMiddleware({ async query() { queried = true; return { rowCount: 0, rows: [] }; } });
  const req = { headers: {} }, res = response();
  let nextCalled = false;
  await middleware(req, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { ok: false, error: 'authentication_required' });
  assert.equal(queried, false);
  assert.equal(nextCalled, false);
});

test('rejects expired, revoked, or inactive sessions and clears the cookie', async () => {
  const middleware = createCustomerSessionMiddleware({ async query() { return { rowCount: 0, rows: [] }; } });
  const req = { headers: { cookie: 'mahgold_session=opaque-token' } }, res = response();
  let nextCalled = false;
  await middleware(req, res, () => { nextCalled = true; });
  assert.equal(res.statusCode, 401);
  assert.deepEqual(res.body, { ok: false, error: 'authentication_required' });
  assert.equal(res.cleared.name, 'mahgold_session');
  assert.equal(res.cleared.options.httpOnly, true);
  assert.equal(res.cleared.options.secure, true);
  assert.equal(nextCalled, false);
});

test('rejects malformed or oversized session cookie values', async () => {
  let queried = false;
  const middleware = createCustomerSessionMiddleware({ async query() { queried = true; return { rowCount: 0, rows: [] }; } });
  for (const raw of ['%', 'x'.repeat(257)]) {
    const req = { headers: { cookie: 'mahgold_session=' + raw } }, res = response();
    await middleware(req, res, () => assert.fail('invalid cookie must not authenticate'));
    assert.equal(res.statusCode, 401);
  }
  assert.equal(queried, false);
});
