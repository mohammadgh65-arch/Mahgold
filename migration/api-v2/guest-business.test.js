'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createGuestBusinessRouter } = require('./guest-business');
const { COOKIE, csrfForToken, digestToken } = require('./guest-scope');

const SECRET = 'guest-scope-hmac-secret-for-ci-only-123456789';
const token = crypto.randomBytes(32);
const raw = token.toString('base64url');
const csrf = csrfForToken(SECRET, token);
const key = '00000000-0000-4000-8000-000000000011';
const productId = '00000000-0000-4000-8000-000000000012';
const payload = {
  customerName: 'Guest Customer',
  customerPhone: '+989121234567',
  shippingAddress: 'Tehran, Guest Street, Building 9',
  customerNote: 'Guest checkout',
  items: [{ productId, quantity: 2 }]
};

async function serve(pool, t) {
  const app = express();
  app.use(express.json());
  app.use('/api', createGuestBusinessRouter({ pool, hmacSecret: SECRET }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}
function scopeRow(sql) {
  assert.match(sql, /UPDATE mahgold_private\.guest_scopes SET last_seen_at/);
  return { rowCount: 1, rows: [{ id: 'scope-server-side', expires_at: new Date(Date.now() + 60000).toISOString() }] };
}

test('guest checkout requires valid CSRF and rejects spoofed owner/price fields', async t => {
  let checkoutCalls = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('SET last_seen_at')) return scopeRow(sql);
    checkoutCalls++;
    return { rows: [{ data: { order_id: 'guest-order' } }] };
  } }, t);
  const headers = { Cookie: COOKIE + '=' + raw, 'Content-Type': 'application/json', 'Idempotency-Key': key };
  const noCsrf = await fetch(base + '/api/guest-checkout', {
    method: 'POST', headers, body: JSON.stringify(payload)
  });
  assert.equal(noCsrf.status, 403);
  const spoofed = await fetch(base + '/api/guest-checkout', {
    method: 'POST',
    headers: { ...headers, 'X-CSRF-Token': csrf },
    body: JSON.stringify({ ...payload, guest_scope_id: 'attacker', total_toman: 1 })
  });
  assert.equal(spoofed.status, 400);
  assert.equal(checkoutCalls, 0);
});

test('guest checkout sends only HMAC digest, server key, validated items and contact data to scoped DB function', async t => {
  let args, sql;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('SET last_seen_at')) return scopeRow(statement);
    sql = statement; args = values.map(value => Buffer.isBuffer(value) ? Buffer.from(value) : value);
    return { rows: [{ data: { order_id: 'guest-order', status: 'pending', replayed: false } }] };
  } }, t);
  const response = await fetch(base + '/api/guest-checkout', {
    method: 'POST',
    headers: {
      Cookie: COOKIE + '=' + raw, 'Content-Type': 'application/json',
      'X-CSRF-Token': csrf, 'Idempotency-Key': key
    },
    body: JSON.stringify(payload)
  });
  assert.equal(response.status, 201);
  assert.match(sql, /guest_checkout/);
  assert.ok(Buffer.isBuffer(args[0]));
  assert.deepEqual(args[0], digestToken(SECRET, token));
  assert.equal(args[1], key);
  assert.equal(args[2], payload.customerName);
  assert.deepEqual(JSON.parse(args[6]), payload.items);
  assert.equal(args[0].equals(token), false);
});

test('guest checkout returns HTTP 200 on replay and fails closed for auto-priced products', async t => {
  let calls = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('SET last_seen_at')) return scopeRow(sql);
    calls++;
    if (calls === 1) return { rows: [{ data: { order_id: 'guest-order', replayed: true } }] };
    const error = new Error('auto_pricing_parity_unverified');
    error.code = '0A000';
    throw error;
  } }, t);
  const headers = {
    Cookie: COOKIE + '=' + raw, 'Content-Type': 'application/json',
    'X-CSRF-Token': csrf, 'Idempotency-Key': key
  };
  const replay = await fetch(base + '/api/guest-checkout', {
    method: 'POST', headers, body: JSON.stringify(payload)
  });
  assert.equal(replay.status, 200);
  const auto = await fetch(base + '/api/guest-checkout', {
    method: 'POST', headers: { ...headers, 'Idempotency-Key': '00000000-0000-4000-8000-000000000013' },
    body: JSON.stringify(payload)
  });
  assert.equal(auto.status, 503);
  assert.equal((await auto.json()).error, 'auto_pricing_parity_unverified');
});

test('guest checkout rejects malformed and duplicate item identifiers before SQL mutation', async t => {
  let checkoutCalls = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('SET last_seen_at')) return scopeRow(sql);
    checkoutCalls++;
    return { rows: [{ data: {} }] };
  } }, t);
  const headers = {
    Cookie: COOKIE + '=' + raw, 'Content-Type': 'application/json',
    'X-CSRF-Token': csrf, 'Idempotency-Key': key
  };
  for (const items of [
    [{ productId: 'not-uuid', quantity: 1 }],
    [{ productId, quantity: 1 }, { productId, quantity: 2 }],
    [{ productId, quantity: 100 }],
    [{ productId, quantity: 1, price: 1 }]
  ]) {
    const response = await fetch(base + '/api/guest-checkout', {
      method: 'POST', headers, body: JSON.stringify({ ...payload, items })
    });
    assert.equal(response.status, 400);
  }
  assert.equal(checkoutCalls, 0);
});


test('guest checkout maps database business failures to stable non-sensitive HTTP errors', async t => {
  const cases = [
    { code: 'P0003', status: 409, error: 'insufficient_stock' },
    { code: '0A000', status: 503, error: 'auto_pricing_parity_unverified' },
    { code: '22003', status: 409, error: 'checkout_amount_overflow' },
    { code: 'P0002', status: 409, error: 'product_unavailable' },
    { code: 'P0001', message: 'idempotency_conflict', status: 409, error: 'idempotency_conflict' }
  ];
  for (const [index, item] of cases.entries()) {
    const base = await serve({ async query(sql) {
      if (sql.includes('SET last_seen_at')) return scopeRow(sql);
      const failure = new Error(item.message || 'private database diagnostic must not leak');
      failure.code = item.code;
      throw failure;
    } }, t);
    const response = await fetch(base + '/api/guest-checkout', {
      method: 'POST',
      headers: {
        Cookie: COOKIE + '=' + raw,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrf,
        'Idempotency-Key': '00000000-0000-4000-8000-0000000000' + String(index + 30).padStart(2, '0')
      },
      body: JSON.stringify(payload)
    });
    assert.equal(response.status, item.status);
    assert.deepEqual(await response.json(), { ok: false, error: item.error });
  }
});
