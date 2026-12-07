'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAdminBusinessRouter, digest } = require('./admin-business');

const SECRET = 'admin-csrf-hmac-secret-for-ci-only-123456';
const RAW_SESSION = 'opaque-admin-session-cookie-token';
const PROOF = crypto.randomBytes(32).toString('base64url');
const CSRF = 'admin-csrf-token';
const csrfDigest = crypto.createHmac('sha256', SECRET).update('csrf:' + CSRF).digest('hex');
const ORDER_ID = '00000000-0000-4000-8000-000000000099';

async function serve(pool, t) {
  const app = express();
  app.use(express.json());
  app.use('/api', createAdminBusinessRouter({ pool, rateHmacSecret: SECRET }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}
function adminSession() {
  return { rowCount: 1, rows: [{
    session_id: 'admin-session-id', user_id: 'admin-user-id',
    csrf_digest: csrfDigest, expires_at: new Date(Date.now() + 60000),
    email: 'admin@example.test', full_name: 'Admin', role: 'admin'
  }] };
}

test('admin order status requires authenticated admin, CSRF, valid order and one-use proof shape', async t => {
  let mutations = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { order_id: ORDER_ID, status: 'cancelled' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-Admin-Step-Up': PROOF
  };
  const noCsrf = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'cancelled' })
  });
  assert.equal(noCsrf.status, 403);
  const badProof = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH',
    headers: { ...headers, 'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': 'short' },
    body: JSON.stringify({ status: 'cancelled' })
  });
  assert.equal(badProof.status, 400);
  const spoofed = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH',
    headers: { ...headers, 'X-CSRF-Token': CSRF },
    body: JSON.stringify({ status: 'cancelled', admin_id: 'attacker', user_id: 'attacker' })
  });
  assert.equal(spoofed.status, 400);
  assert.equal(mutations, 0);
});

test('admin order status calls atomic DB function with server session/proof digests and allow-listed fields', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { order_id: ORDER_ID, previous_status: 'pending', status: 'cancelled' } }] };
  } }, t);
  const response = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'X-Admin-Step-Up': PROOF
    },
    body: JSON.stringify({ status: 'cancelled', note: 'Customer requested cancellation' })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_update_order_status/);
  assert.deepEqual(args, [
    digest(RAW_SESSION), digest(PROOF), ORDER_ID, 'cancelled',
    'Customer requested cancellation'
  ]);
});

test('admin order status maps expired/consumed proof and invalid DB transitions safely', async t => {
  const base = await serve({ async query(sql, values) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    const isCancelled = values[3] === 'cancelled';
    const error = new Error(isCancelled ? 'admin_step_up_required' : 'invalid_order_status_transition');
    error.code = isCancelled ? '42501' : '23514';
    throw error;
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json', 'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  const expired = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'cancelled' })
  });
  assert.equal(expired.status, 403);
  const transition = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'completed' })
  });
  assert.equal(transition.status, 409);
});



const CATEGORY_ID = '00000000-0000-4000-8000-000000000321';
const CATEGORY_PAYLOAD = {
  name: 'انگشتر', slug: 'rings', description: 'Decorative rings',
  icon: 'ring', sort_order: 10, is_active: true
};

test('admin category creation requires admin session, CSRF and scoped MFA', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { category_id: CATEGORY_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  const noProof = await fetch(base + '/api/admin/categories', {
    method: 'POST', headers: { ...headers, 'X-Admin-Step-Up': '' },
    body: JSON.stringify(CATEGORY_PAYLOAD)
  });
  assert.equal(noProof.status, 403);
  const response = await fetch(base + '/api/admin/categories', {
    method: 'POST', headers, body: JSON.stringify(CATEGORY_PAYLOAD)
  });
  assert.equal(response.status, 201);
  assert.match(sql, /admin_save_category/);
  assert.deepEqual(args, [digest(RAW_SESSION), digest(PROOF), null, JSON.stringify(CATEGORY_PAYLOAD)]);
});

test('admin category update validates UUID and rejects unknown fields before database mutation', async t => {
  let calls = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls++;
    return { rows: [{ data: { category_id: CATEGORY_ID, action: 'updated' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  const invalidId = await fetch(base + '/api/admin/categories/not-a-uuid', {
    method: 'PATCH', headers, body: JSON.stringify(CATEGORY_PAYLOAD)
  });
  assert.equal(invalidId.status, 400);
  const unknown = await fetch(base + '/api/admin/categories/' + CATEGORY_ID, {
    method: 'PATCH', headers,
    body: JSON.stringify({ ...CATEGORY_PAYLOAD, is_admin: true })
  });
  assert.equal(unknown.status, 400);
  assert.equal(calls, 0);
});

test('inventory reconciliation dry-run is admin/CSRF protected and never applies changes', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { applied: false, issue_count: 3 } }] };
  } }, t);
  const response = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF
    },
    body: JSON.stringify({ batchSize: 25 })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_reconcile_inventory/);
  assert.deepEqual(args, [digest(RAW_SESSION), null, false, 25]);
  assert.deepEqual((await response.json()).data, { applied: false, issue_count: 3 });
});

test('inventory reconciliation apply requires a scoped step-up proof and validates its body', async t => {
  let calls = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls++;
    return { rows: [{ data: { applied: true } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const missingProof = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers, body: JSON.stringify({ apply: true })
  });
  assert.equal(missingProof.status, 403);
  const unknownField = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers: { ...headers, 'X-Admin-Step-Up': PROOF },
    body: JSON.stringify({ apply: true, admin_id: 'attacker' })
  });
  assert.equal(unknownField.status, 400);
  const badBatch = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers: { ...headers, 'X-Admin-Step-Up': PROOF },
    body: JSON.stringify({ apply: true, batchSize: 501 })
  });
  assert.equal(badBatch.status, 400);
  assert.equal(calls, 0);
});

test('inventory reconciliation apply sends only session and proof digests to the atomic DB function', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { applied: true, issue_count_before: 2 } }] };
  } }, t);
  const response = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'X-Admin-Step-Up': PROOF
    },
    body: JSON.stringify({ apply: true, batchSize: 7 })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_reconcile_inventory/);
  assert.deepEqual(args, [digest(RAW_SESSION), digest(PROOF), true, 7]);
});

test('inventory reconciliation maps consumed or invalid step-up proofs safely', async t => {
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    const error = new Error('admin_step_up_required');
    error.code = '42501';
    throw error;
  } }, t);
  const response = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF,
      'X-Admin-Step-Up': PROOF
    },
    body: JSON.stringify({ apply: true })
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { ok: false, error: 'step_up_invalid_expired_or_consumed' });
});


const PRODUCT_ID = '00000000-0000-4000-8000-000000000123';
const PRODUCT_PAYLOAD = {
  name: 'CI jewelry ring', category: 'انگشتر', description: 'fixture',
  weight_grams: 1.25, karat: 18, price_toman: 12500000, stock: 4,
  is_active: true, pricing_mode: 'manual'
};

test('admin jewelry product creation requires CSRF and a one-use step-up proof', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { product_id: PRODUCT_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up': PROOF
  };
  const response = await fetch(base + '/api/admin/products', {
    method: 'POST', headers, body: JSON.stringify(PRODUCT_PAYLOAD)
  });
  assert.equal(response.status, 201);
  assert.match(sql, /admin_save_product/);
  assert.deepEqual(args, [digest(RAW_SESSION), digest(PROOF), null, JSON.stringify(PRODUCT_PAYLOAD)]);
});

test('admin jewelry product update validates identifier and rejects unapproved fields', async t => {
  let calls = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls++;
    return { rows: [{ data: { product_id: PRODUCT_ID, action: 'updated' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up': PROOF
  };
  const invalidId = await fetch(base + '/api/admin/products/not-a-uuid', {
    method: 'PATCH', headers, body: JSON.stringify(PRODUCT_PAYLOAD)
  });
  assert.equal(invalidId.status, 400);
  const unknown = await fetch(base + '/api/admin/products/' + PRODUCT_ID, {
    method: 'PATCH', headers,
    body: JSON.stringify({ ...PRODUCT_PAYLOAD, role: 'admin' })
  });
  assert.equal(unknown.status, 400);
  const unsafeMoney = await fetch(base + '/api/admin/products', {
    method: 'POST', headers,
    body: JSON.stringify({ ...PRODUCT_PAYLOAD, price_toman: Number.MAX_SAFE_INTEGER + 2 })
  });
  assert.equal(unsafeMoney.status, 400);
  assert.equal(calls, 0);
});

test('admin product route rejects over-scale and out-of-domain numeric values before SQL', async t => {
  let mutations = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { product_id: PRODUCT_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up': PROOF
  };
  const invalidBodies = [
    { ...PRODUCT_PAYLOAD, weight_grams: 1.2345 },
    { ...PRODUCT_PAYLOAD, weight_grams: 1000000000 },
    { ...PRODUCT_PAYLOAD, karat: 18.001 },
    { ...PRODUCT_PAYLOAD, karat: 24.01 }
  ];
  for (const body of invalidBodies) {
    const response = await fetch(base + '/api/admin/products', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(mutations, 0);

  const upperDomain = await fetch(base + '/api/admin/products', {
    method: 'POST', headers,
    body: JSON.stringify({ ...PRODUCT_PAYLOAD, weight_grams: 999999999, karat: 24 })
  });
  assert.equal(upperDomain.status, 201);
  assert.equal(mutations, 1);
});

test('manual gold quote API accepts only positive safe-integer Toman strings', async t => {
  let calls = 0, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls++; args = values;
    return { rows: [{ data: { source: 'manual', is_live: false, price_toman: 5000000 } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  for (const price of [5000000, '0', '5000000.1', '9007199254740992']) {
    const response = await fetch(base + '/api/admin/market-quotes/gold-18k/manual', {
      method: 'POST', headers,
      body: JSON.stringify({ price_toman: price, reason: 'manual correction' })
    });
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
  const response = await fetch(base + '/api/admin/market-quotes/gold-18k/manual', {
    method: 'POST', headers,
    body: JSON.stringify({ price_toman: '5000000', reason: 'manual correction' })
  });
  assert.equal(response.status, 200);
  assert.match(args[2], /^5000000$/);
  assert.equal(args[3], 'manual correction');
  assert.match(args[0], /^[a-f0-9]{64}$/);
  assert.match(args[1], /^[a-f0-9]{64}$/);
});

test('provider handoff API requires exact reason body and forwards only session/proof digests', async t => {
  let calls = 0, sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls++; sql = statement; args = values;
    return { rows: [{ data: { authorized_next_source: 'talasanj', one_observation_only: true } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  for (const body of [
    { reason: '' },
    { reason: 'restore provider', extra: true },
    { reason: '   ' },
    { reason: 123 }
  ]) {
    const response = await fetch(base + '/api/admin/market-quotes/gold-18k/provider-handoff', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(calls, 0);
  const response = await fetch(base + '/api/admin/market-quotes/gold-18k/provider-handoff', {
    method: 'POST', headers, body: JSON.stringify({ reason: 'restore Talasanj after manual review' })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_authorize_talasanj_gold18_handoff/);
  assert.match(args[0], /^[a-f0-9]{64}$/);
  assert.match(args[1], /^[a-f0-9]{64}$/);
  assert.equal(args[2], 'restore Talasanj after manual review');
});

test('admin router rejects short CSRF secret at construction', () => {
  assert.throws(() => createAdminBusinessRouter({
    pool: { query() {} }, rateHmacSecret: 'short'
  }), /at least 32 bytes/);
});

test('public store name update requires admin session, CSRF, exact fields and scoped MFA proof', async t => {
  let sql, args, mutations=0;
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql=statement;args=values;mutations++;
    return {rows:[{data:{updated:true,store_name:'مه گلد'}}]};
  }},t);
  const headers={
    Cookie:'mahgold_session='+RAW_SESSION,'Content-Type':'application/json',
    'X-CSRF-Token':CSRF,'X-Admin-Step-Up':PROOF
  };
  const noCsrf=await fetch(base+'/api/admin/store-settings',{method:'PATCH',
    headers:{...headers,'X-CSRF-Token':''},body:JSON.stringify({store_name:'مه گلد'})});
  assert.equal(noCsrf.status,403);
  const unknown=await fetch(base+'/api/admin/store-settings',{method:'PATCH',
    headers,body:JSON.stringify({store_name:'مه گلد',default_markup_percent:99})});
  assert.equal(unknown.status,400);
  const invalid=await fetch(base+'/api/admin/store-settings',{method:'PATCH',
    headers,body:JSON.stringify({store_name:'<script>x</script>'})});
  assert.equal(invalid.status,400);
  const ok=await fetch(base+'/api/admin/store-settings',{method:'PATCH',
    headers,body:JSON.stringify({store_name:'مه گلد'})});
  assert.equal(ok.status,200);
  assert.match(sql,/admin_save_public_store_name/);
  assert.deepEqual(args,[digest(RAW_SESSION),digest(PROOF),'مه گلد']);
  assert.equal(mutations,1);
});



test('admin product writes are manual-only and require an explicit pricing_mode', async t => {
  let mutations = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { product_id: PRODUCT_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  const { pricing_mode, ...withoutMode } = PRODUCT_PAYLOAD;
  for (const body of [
    { ...PRODUCT_PAYLOAD, pricing_mode: 'auto' },
    withoutMode,
    { ...PRODUCT_PAYLOAD, category: 'سکه' }
  ]) {
    const response = await fetch(base + '/api/admin/products', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(mutations, 0);
});

test('admin category writes enforce the four approved names and matching slugs', async t => {
  let mutations = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { category_id: CATEGORY_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF
  };
  for (const body of [
    { ...CATEGORY_PAYLOAD, name: 'سکه', slug: 'coins' },
    { ...CATEGORY_PAYLOAD, name: 'گردنبند', slug: 'rings' }
  ]) {
    const response = await fetch(base + '/api/admin/categories', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(mutations, 0);
});
