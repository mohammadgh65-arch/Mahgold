'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createCustomerBusinessRouter, tokenDigest } = require('./customer-business');

const RATE_SECRET = 'r'.repeat(48);
const RAW_SESSION = 'opaque-session-token-from-authentication';
const CSRF = 'csrf-token-from-authentication';
const csrfDigest = crypto.createHmac('sha256', RATE_SECRET).update('csrf:' + CSRF).digest('hex');

async function serve(pool, t) {
  const app = express();
  app.use(express.json());
  app.use('/api', createCustomerBusinessRouter({ pool, rateHmacSecret: RATE_SECRET }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}
function sessionResult() {
  return { rowCount: 1, rows: [{
    session_id: 'session-id', user_id: 'verified-customer-id',
    csrf_digest: csrfDigest, email: 'customer@example.test', phone: null,
    full_name: 'Customer', role: 'customer', is_active: true
  }] };
}

test('GET cart derives identity from verified session and calls scoped snapshot function', async t => {
  let args, sql;
  const base = await serve({ async query(q, values) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    sql = q; args = values; return { rows: [{ data: [{ productId: 'p1', quantity: 2 }] }] };
  } }, t);
  const response = await fetch(base + '/api/cart', { headers: { Cookie: 'mahgold_session=' + RAW_SESSION } });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, [{ productId: 'p1', quantity: 2 }]);
  assert.match(sql, /customer_cart_snapshot/);
  assert.deepEqual(args, [tokenDigest(RAW_SESSION)]);
});

test('PUT cart requires CSRF and rejects malformed product/quantity before DB mutation', async t => {
  let mutationCalls = 0;
  const base = await serve({ async query(q) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    mutationCalls++;
    return { rows: [{ data: [] }] };
  } }, t);
  const headers = { Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json' };
  const noCsrf = await fetch(base + '/api/cart/00000000-0000-4000-8000-000000000001', {
    method: 'PUT', headers, body: JSON.stringify({ quantity: 1 })
  });
  assert.equal(noCsrf.status, 403);
  const invalid = await fetch(base + '/api/cart/not-a-uuid', {
    method: 'PUT', headers: { ...headers, 'X-CSRF-Token': CSRF }, body: JSON.stringify({ quantity: 1 })
  });
  assert.equal(invalid.status, 400);
  assert.equal(mutationCalls, 0);
});

test('PUT and DELETE cart call parameterized session-scoped database functions', async t => {
  const calls = [];
  const productId = '00000000-0000-4000-8000-000000000001';
  const base = await serve({ async query(q, values) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    calls.push({ q, values });
    return { rows: [{ data: [{ productId, quantity: 3 }] }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'X-CSRF-Token': CSRF,
    'Content-Type': 'application/json'
  };
  const put = await fetch(base + '/api/cart/' + productId, {
    method: 'PUT', headers, body: JSON.stringify({ quantity: 3, user_id: 'attacker' })
  });
  assert.equal(put.status, 200);
  const del = await fetch(base + '/api/cart/' + productId, { method: 'DELETE', headers });
  assert.equal(del.status, 200);
  assert.equal(calls.length, 2);
  assert.match(calls[0].q, /customer_cart_set/);
  assert.match(calls[1].q, /customer_cart_remove/);
  assert.equal(calls[0].values[0], tokenDigest(RAW_SESSION));
  assert.equal(calls[0].values[1], productId);
  assert.equal(calls[0].values[2], 3);
  assert.equal(calls[1].values[0], tokenDigest(RAW_SESSION));
});

test('GET orders uses the verified session-scoped order history function', async t => {
  let sql, values;
  const base = await serve({ async query(q, args) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    sql = q; values = args;
    return { rows: [{ data: [{ id: 'owned-order', status: 'pending', items: [] }] }] };
  } }, t);
  const response = await fetch(base + '/api/orders', { headers: { Cookie: 'mahgold_session=' + RAW_SESSION } });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).data, [{ id: 'owned-order', status: 'pending', items: [] }]);
  assert.match(sql, /customer_orders_snapshot/);
  assert.deepEqual(values, [tokenDigest(RAW_SESSION)]);
});


test('POST checkout requires CSRF and a UUID idempotency key before database mutation', async t => {
  let checkoutCalls = 0;
  const base = await serve({ async query(q) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    checkoutCalls++;
    return { rows: [{ data: { order_id: 'order-1' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json'
  };
  const payload = {
    customerName: 'Customer Name', customerPhone: '+989121234567',
    shippingAddress: 'Tehran, Example Street, No 10'
  };
  const noCsrf = await fetch(base + '/api/checkout', {
    method: 'POST', headers: { ...headers, 'Idempotency-Key': '00000000-0000-4000-8000-000000000001' },
    body: JSON.stringify(payload)
  });
  assert.equal(noCsrf.status, 403);
  const invalidKey = await fetch(base + '/api/checkout', {
    method: 'POST', headers: { ...headers, 'X-CSRF-Token': CSRF, 'Idempotency-Key': 'not-a-uuid' },
    body: JSON.stringify(payload)
  });
  assert.equal(invalidKey.status, 400);
  assert.equal(checkoutCalls, 0);
});

test('POST checkout sends only validated contact fields, session digest and idempotency key to DB function', async t => {
  let args, sql;
  const key = '00000000-0000-4000-8000-000000000001';
  const base = await serve({ async query(q, values) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    sql = q; args = values;
    return { rows: [{ data: { order_id: 'order-1', status: 'pending', total_toman: 2000 } }] };
  } }, t);
  const response = await fetch(base + '/api/checkout', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'Idempotency-Key': key
    },
    body: JSON.stringify({
      customerName: 'Customer Name', customerPhone: '+989121234567',
      shippingAddress: 'Tehran, Example Street, No 10',
      customerNote: 'Call first', customer_id: 'attacker', total_toman: 1, items: []
    })
  });
  assert.equal(response.status, 400); // Unexpected fields are rejected, not trusted or silently accepted.
  assert.equal(args, undefined);
  const valid = await fetch(base + '/api/checkout', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'Idempotency-Key': key
    },
    body: JSON.stringify({
      customerName: 'Customer Name', customerPhone: '+989121234567',
      shippingAddress: 'Tehran, Example Street, No 10', customerNote: 'Call first'
    })
  });
  assert.equal(valid.status, 201);
  assert.match(sql, /customer_checkout/);
  assert.deepEqual(args, [
    tokenDigest(RAW_SESSION), key, 'Customer Name', '+989121234567',
    'Tehran, Example Street, No 10', 'Call first'
  ]);
});


test('POST checkout returns HTTP 200 for a durable idempotency replay', async t => {
  const key = '00000000-0000-4000-8000-000000000002';
  const base = await serve({ async query(q) {
    if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
    return { rows: [{ data: { order_id: 'prior-order', status: 'pending', replayed: true } }] };
  } }, t);
  const response = await fetch(base + '/api/checkout', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'Idempotency-Key': key
    },
    body: JSON.stringify({
      customerName: 'Customer Name', customerPhone: '+989121234567',
      shippingAddress: 'Tehran, Example Street, No 10'
    })
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).data.replayed, true);
});


test('POST checkout maps business conflicts and safety gates to stable non-sensitive HTTP errors', async t => {
  const cases = [
    { code: '28000', message: 'checkout_otp_required', status: 428, error: 'checkout_otp_required' },
    { code: 'P0003', status: 409, error: 'insufficient_stock' },
    { code: '0A000', status: 503, error: 'auto_pricing_parity_unverified' },
    { code: '22003', status: 409, error: 'checkout_amount_overflow' },
    { code: 'P0002', status: 409, error: 'product_unavailable' },
    { code: 'P0001', message: 'idempotency_conflict', status: 409, error: 'idempotency_conflict' }
  ];
  for (const [index, item] of cases.entries()) {
    const base = await serve({ async query(q) {
      if (q.includes('FROM mahgold_private.auth_sessions')) return sessionResult();
      const failure = new Error(item.message || 'internal database detail must not leak');
      failure.code = item.code;
      throw failure;
    } }, t);
    const response = await fetch(base + '/api/checkout', {
      method: 'POST',
      headers: {
        Cookie: 'mahgold_session=' + RAW_SESSION,
        'Content-Type': 'application/json',
        'X-CSRF-Token': CSRF,
        'Idempotency-Key': '00000000-0000-4000-8000-0000000000' + String(index + 20).padStart(2, '0')
      },
      body: JSON.stringify({
        customerName: 'Customer Name',
        customerPhone: '+989121234567',
        shippingAddress: 'Tehran, Example Street, No 10'
      })
    });
    assert.equal(response.status, item.status);
    assert.deepEqual(await response.json(), { ok: false, error: item.error });
  }
});
