'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAdminBusinessRouter, digest } = require('./admin-business');

const SECRET = 'admin-csrf-hmac-secret-for-ci-only-123456';
const RAW_SESSION = 'opaque-admin-session-cookie-token';
const CSRF = 'admin-csrf-token';
const STEP_UP_TOKEN = 'admin-step-up-proof-token-for-ci-only-123456';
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

test('admin order status requires authenticated admin, CSRF and valid allow-listed body', async t => {
  let mutations = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { order_id: ORDER_ID, status: 'cancelled' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json'
  };
  const noCsrf = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'cancelled' })
  });
  assert.equal(noCsrf.status, 403);
  const invalidOrder = await fetch(base + '/api/admin/orders/not-a-uuid/status', {
    method: 'PATCH', headers: { ...headers, 'X-CSRF-Token': CSRF },
    body: JSON.stringify({ status: 'cancelled' })
  });
  assert.equal(invalidOrder.status, 400);
  const spoofed = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH',
    headers: { ...headers, 'X-CSRF-Token': CSRF },
    body: JSON.stringify({ status: 'cancelled', admin_id: 'attacker', user_id: 'attacker' })
  });
  assert.equal(spoofed.status, 400);
  assert.equal(mutations, 0);
});

test('admin order status calls atomic DB function with authenticated session only', async t => {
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
      'X-CSRF-Token': CSRF
    },
    body: JSON.stringify({ status: 'cancelled', note: 'Customer requested cancellation' })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_update_order_status/);
  assert.deepEqual(args, [
    digest(RAW_SESSION), ORDER_ID, 'cancelled',
    'Customer requested cancellation'
  ]);
});

test('admin order status maps session permission failures and invalid DB transitions safely', async t => {
  const base = await serve({ async query(sql, values) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    const isCancelled = values[2] === 'cancelled';
    const error = new Error(isCancelled ? 'admin_permission_denied' : 'invalid_order_status_transition');
    error.code = isCancelled ? '42501' : '23514';
    throw error;
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json', 'X-CSRF-Token': CSRF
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

test('admin category creation requires admin session and CSRF', async t => {
  let sql, args;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values;
    return { rows: [{ data: { category_id: CATEGORY_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const response = await fetch(base + '/api/admin/categories', {
    method: 'POST', headers, body: JSON.stringify(CATEGORY_PAYLOAD)
  });
  assert.equal(response.status, 201);
  assert.match(sql, /admin_save_category/);
  assert.deepEqual(args, [digest(RAW_SESSION), null, null, JSON.stringify(CATEGORY_PAYLOAD)]);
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
    'X-CSRF-Token': CSRF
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

test('inventory reconciliation apply validates its body and requires no per-operation proof', async t => {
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
  const sessionOnly = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers, body: JSON.stringify({ apply: true })
  });
  assert.equal(sessionOnly.status, 200);
  const unknownField = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers,
    body: JSON.stringify({ apply: true, admin_id: 'attacker' })
  });
  assert.equal(unknownField.status, 400);
  const badBatch = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST', headers: { ...headers },
    body: JSON.stringify({ apply: true, batchSize: 501 })
  });
  assert.equal(badBatch.status, 400);
  assert.equal(calls, 1);
});

test('inventory reconciliation apply sends only the authenticated session digest to the atomic DB function', async t => {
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
      'X-CSRF-Token': CSRF
    },
    body: JSON.stringify({ apply: true, batchSize: 7 })
  });
  assert.equal(response.status, 200);
  assert.match(sql, /admin_reconcile_inventory/);
  assert.deepEqual(args, [digest(RAW_SESSION), null, true, 7]);
});

test('inventory reconciliation maps invalid session permissions safely', async t => {
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    const error = new Error('admin_permission_denied');
    error.code = '42501';
    throw error;
  } }, t);
  const response = await fetch(base + '/api/admin/inventory/reconcile', {
    method: 'POST',
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'Content-Type': 'application/json',
      'X-CSRF-Token': CSRF
    },
    body: JSON.stringify({ apply: true })
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), { ok: false, error: 'admin_permission_denied' });
});


const PRODUCT_ID = '00000000-0000-4000-8000-000000000123';
const PRODUCT_PAYLOAD = {
  name: 'CI jewelry ring', category: 'انگشتر', description: 'fixture',
  weight_grams: 1.25, karat: 18, price_toman: 12500000, stock: 4,
  is_active: true, pricing_mode: 'manual'
};

test('admin jewelry product creation requires administrator session and CSRF', async t => {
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
    'X-Admin-Step-Up-Token': STEP_UP_TOKEN
  };
  const response = await fetch(base + '/api/admin/products', {
    method: 'POST', headers, body: JSON.stringify(PRODUCT_PAYLOAD)
  });
  assert.equal(response.status, 201);
  assert.match(sql, /admin_save_product/);
  assert.deepEqual(args, [digest(RAW_SESSION), digest(STEP_UP_TOKEN), null, JSON.stringify(PRODUCT_PAYLOAD)]);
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
    'X-CSRF-Token': CSRF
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
    'X-Admin-Step-Up-Token': STEP_UP_TOKEN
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

test('manual gold quote API is fail-closed until pricing reconciliation is certified', async t => {
  let quoteWrites = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    quoteWrites++;
    throw new Error('manual quote mutation must remain disabled');
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const response = await fetch(base + '/api/admin/market-quotes/gold-18k/manual', {
    method: 'POST', headers,
    body: JSON.stringify({ price_toman: '5000000', reason: 'manual correction' })
  });
  assert.equal(response.status, 423);
  assert.deepEqual(await response.json(), { ok: false, error: 'pricing_reconciliation_pending' });
  assert.equal(quoteWrites, 0);
});

test('provider handoff API is fail-closed while quote ingestion is gated', async t => {
  let quoteWrites = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    quoteWrites++;
    throw new Error('provider handoff mutation must remain disabled');
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const response = await fetch(base + '/api/admin/market-quotes/gold-18k/provider-handoff', {
    method: 'POST', headers,
    body: JSON.stringify({ reason: 'restore Talasanj after manual review' })
  });
  assert.equal(response.status, 423);
  assert.deepEqual(await response.json(), { ok: false, error: 'pricing_reconciliation_pending' });
  assert.equal(quoteWrites, 0);
});

test('admin router rejects short CSRF secret at construction', () => {
  assert.throws(() => createAdminBusinessRouter({
    pool: { query() {} }, rateHmacSecret: 'short'
  }), /at least 32 bytes/);
});

test('public store name update requires admin session, CSRF and exact fields', async t => {
  let sql, args, mutations=0;
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql=statement;args=values;mutations++;
    return {rows:[{data:{updated:true,store_name:'مه گلد'}}]};
  }},t);
  const headers={
    Cookie:'mahgold_session='+RAW_SESSION,'Content-Type':'application/json',
    'X-CSRF-Token':CSRF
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
  assert.deepEqual(args,[digest(RAW_SESSION),null,'مه گلد']);
  assert.equal(mutations,1);
});



test('admin product API validates and persists manual and automatic pricing payloads', async t => {
  const calls = [];
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    calls.push({ statement, values });
    return { rows: [{ data: { product_id: PRODUCT_ID, action: 'saved', price_toman: 145071 } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up-Token': STEP_UP_TOKEN
  };
  const { pricing_mode, ...withoutMode } = PRODUCT_PAYLOAD;
  const invalidBodies = [
    withoutMode,
    { ...PRODUCT_PAYLOAD, pricing_mode: 'other' },
    { ...PRODUCT_PAYLOAD, labor_value: '2.12345' },
    { ...PRODUCT_PAYLOAD, pricing_mode: 'auto', price_toman: undefined,
      labor_mode: 'percent', labor_value: '5.0000', seller_profit_percent: '7.0000',
      commission_percent: '0.0000', vat_percent: '9.0000' },
    { ...PRODUCT_PAYLOAD, pricing_mode: 'auto', price_toman: undefined,
      labor_mode: 'percent', labor_value: '5.0000', seller_profit_percent: '7.0000',
      commission_percent: '0.0000', vat_percent: '10.0000', category: 'سکه' },
    { ...PRODUCT_PAYLOAD, pricing_mode: 'auto', price_toman: undefined,
      labor_mode: 'percent', labor_value: '-1.0000', seller_profit_percent: '7.0000',
      commission_percent: '0.0000', vat_percent: '10.0000' },
    { ...PRODUCT_PAYLOAD, pricing_mode: 'auto', labor_mode: 'percent',
      labor_value: '5.0000', seller_profit_percent: '7.0000',
      commission_percent: '0.0000', vat_percent: '10.0000' }
  ];
  for (const body of invalidBodies) {
    const response = await fetch(base + '/api/admin/products', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(calls.length, 0);

  const autoPayload = {
    name: 'CI auto ring', category: 'انگشتر', description: 'fixture',
    weight_grams: 1.25, karat: 18, stock: 0, is_active: true,
    pricing_mode: 'auto', labor_mode: 'percent', labor_value: '5.0000',
    seller_profit_percent: '7.0000', commission_percent: '0.0000', vat_percent: '10.0000'
  };
  const autoCreate = await fetch(base + '/api/admin/products', {
    method: 'POST', headers, body: JSON.stringify(autoPayload)
  });
  assert.equal(autoCreate.status, 201);
  assert.match(calls[0].statement, /admin_save_product/);
  assert.deepEqual(calls[0].values, [
    digest(RAW_SESSION), digest(STEP_UP_TOKEN), null, JSON.stringify(autoPayload)
  ]);

  const autoUpdate = await fetch(base + '/api/admin/products/' + PRODUCT_ID, {
    method: 'PATCH', headers, body: JSON.stringify(autoPayload)
  });
  assert.equal(autoUpdate.status, 200);
  assert.deepEqual(calls[1].values, [
    digest(RAW_SESSION), digest(STEP_UP_TOKEN), PRODUCT_ID, JSON.stringify(autoPayload)
  ]);

  const manualPayload = { ...PRODUCT_PAYLOAD };
  const manualResponse = await fetch(base + '/api/admin/products', {
    method: 'POST', headers, body: JSON.stringify(manualPayload)
  });
  assert.equal(manualResponse.status, 201);
  assert.match(calls[2].statement, /admin_save_product/);
  assert.deepEqual(calls[2].values, [
    digest(RAW_SESSION), digest(STEP_UP_TOKEN), null, JSON.stringify(manualPayload)
  ]);
  assert.equal(calls.length, 3);
});

test('admin category writes accept manager-defined names with safe slugs', async t => {
  let mutations = 0;
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    mutations++;
    return { rows: [{ data: { category_id: CATEGORY_ID, action: 'created' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION, 'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const accepted=await fetch(base+'/api/admin/categories',{method:'POST',headers,body:JSON.stringify({...CATEGORY_PAYLOAD,name:'سکه',slug:'coins'})});assert.equal(accepted.status,201);
  for (const body of [
    { ...CATEGORY_PAYLOAD, name: 'سکه', slug: 'Invalid Slug!' },
    { ...CATEGORY_PAYLOAD, name: '<script>', slug: 'unsafe-name' },
    { ...CATEGORY_PAYLOAD, name: 'x', slug: 'x' }
  ]) {
    const response = await fetch(base + '/api/admin/categories', {
      method: 'POST', headers, body: JSON.stringify(body)
    });
    assert.equal(response.status, 400);
  }
  assert.equal(mutations, 1);
});


test('admin product catalog read requires administrator session and CSRF and returns an allow-listed projection', async t => {
  let sql,args;
  const rows=[{id:'p1',name:'Ring',category:'انگشتر',description:'fixture',image_url:null,
    weight_grams:'1.250',karat:'18.00',price_toman:'1250000',pricing_mode:'manual',stock:4,
    is_active:false,tag:null,attributes:{size:'6'},created_at:'2026-12-01T00:00:00.000Z',
    updated_at:'2026-12-02T00:00:00.000Z',seller_profit_percent:'7.0000',commission_percent:'2.0'}];
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions'))return adminSession();
    sql=statement;args=values;return {rows,rowCount:rows.length};
  }},t);
  const headers={Cookie:'mahgold_session='+RAW_SESSION,'X-CSRF-Token':CSRF};
  const noCsrf=await fetch(base+'/api/admin/products',{headers:{Cookie:'mahgold_session='+RAW_SESSION}});
  assert.equal(noCsrf.status,403);
  const response=await fetch(base+'/api/admin/products?active=all&limit=1&offset=0&category='+encodeURIComponent('انگشتر'),{headers});
  const body=await response.json();
  assert.equal(response.status,200);
  assert.deepEqual(args,['انگشتر','all',2,0]);
  assert.match(sql,/FROM public\.products/);
  assert.match(sql,/EXISTS \(SELECT 1 FROM public\.categories/);
  assert.ok(sql.includes('p.seller_profit_percent'));
  assert.ok(sql.includes('p.labor_value'));
  assert.equal(body.data.items[0].is_active,false);
  assert.equal(body.data.items[0].seller_profit_percent,'7.0000');
  assert.equal(body.data.items[0].commission_percent,'2.0');
  assert.equal(body.data.has_more,false);
});

test('admin catalog list rejects invalid filters and bounds pagination before querying', async t => {
  let reads=0;
  const base=await serve({async query(statement){
    if(statement.includes('FROM mahgold_private.auth_sessions'))return adminSession();
    reads++;return {rows:[],rowCount:0};
  }},t);
  const headers={Cookie:'mahgold_session='+RAW_SESSION,'X-CSRF-Token':CSRF};
  for(const url of [
    '/api/admin/products?category=x',
    '/api/admin/products?active=unknown',
    '/api/admin/products?limit=101',
    '/api/admin/products?offset=10001',
    '/api/admin/categories?unexpected=1'
  ]){
    const response=await fetch(base+url,{headers});
    assert.equal(response.status,400,url);
  }
  assert.equal(reads,0);
});

test('admin category catalog read includes inactive and manager-defined rows', async t => {
  let sql,args;
  const rows=[{id:'c1',name:'انگشتر',slug:'rings',description:'',icon:null,sort_order:1,is_active:false,created_at:'2026-12-01T00:00:00.000Z'}];
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions'))return adminSession();
    sql=statement;args=values;return {rows,rowCount:rows.length};
  }},t);
  const response=await fetch(base+'/api/admin/categories?active=inactive&limit=10',{headers:{
    Cookie:'mahgold_session='+RAW_SESSION,'X-CSRF-Token':CSRF
  }});
  const body=await response.json();
  assert.equal(response.status,200);
  assert.deepEqual(args,['inactive',11,0]);
  assert.match(sql,/FROM public\.categories WHERE true/);
  assert.equal(body.data.items[0].is_active,false);
});

test('dashboard summary is authenticated, CSRF-protected and returns aggregates only', async t => {
  let summaryCalls = 0, summarySql = '';
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    summaryCalls++; summarySql = statement;
    return { rows: [{
      today_sales_toman: '1200000', month_sales_toman: '8500000',
      today_weight_grams: '1.250', month_weight_grams: '8.750',
      new_orders: '3', out_of_stock_products: '2',
      available_units: '27', available_weight_grams: '18.375',
      gold18k_price_toman: '7500000.00',
      gold18k_observed_at: '2026-12-11T12:00:00.000Z',
      gold18k_is_live: true, gold18k_source: 'talasanj'
    }] };
  } }, t);
  const headers = { Cookie: 'mahgold_session=' + RAW_SESSION, 'X-CSRF-Token': CSRF };
  const denied = await fetch(base + '/api/admin/dashboard/summary', { headers: { Cookie: headers.Cookie } });
  assert.equal(denied.status, 403);
  assert.equal(summaryCalls, 0);
  const response = await fetch(base + '/api/admin/dashboard/summary', { headers });
  assert.equal(response.status, 200);
  assert.match(summarySql, /sales_amount AS/);
  assert.match(summarySql, /sales_weight AS/);
  const salesAmountSql = summarySql.split('sales_weight AS')[0];
  const salesWeightSql = summarySql.split('sales_weight AS')[1].split('pending AS')[0];
  for (const cteSql of [salesAmountSql, salesWeightSql]) {
    assert.match(
      cteSql,
      /COALESCE\(o\.paid_at, o\.created_at\)\s*>=\s*date_trunc\('month', now\(\)\)/
    );
    assert.match(
      cteSql,
      /COALESCE\(o\.paid_at, o\.created_at\)\s*<\s*date_trunc\('month', now\(\)\)\s*\+\s*interval '1 month'/
    );
  }
   assert.match(summarySql, /COALESCE\(o\.paid_at, o\.created_at\)/);
   assert.match(summarySql, /observed_at >= now\(\) - interval '5 minutes'/);
  assert.match(summarySql, /SUM\(stock\)/);
  assert.match(summarySql, /SUM\(weight_grams \* stock\)/);
  assert.match(summarySql, /stock = 0/);
  const body = await response.json();
  assert.deepEqual(body.data, {
    today_sales_toman: '1200000', month_sales_toman: '8500000',
    today_weight_grams: '1.250', month_weight_grams: '8.750',
    new_orders: '3', out_of_stock_products: '2',
    available_units: '27', available_weight_grams: '18.375',
    gold18k: {
      price_toman: '7500000.00',
      observed_at: '2026-12-11T12:00:00.000Z',
      is_live: true, source: 'talasanj'
    }
  });
  assert.equal(summaryCalls, 1);
});


test('product stock changes outside the inventory ledger are rejected with conflict', async t => {
  const base = await serve({ async query(statement) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    if (statement.includes('admin_save_product')) {
      throw Object.assign(new Error('inventory_adjustment_required'), { code: '55000' });
    }
    throw new Error('unexpected SQL');
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up-Token': STEP_UP_TOKEN
  };
  const response = await fetch(base + '/api/admin/products/' + PRODUCT_ID, {
    method: 'PATCH', headers, body: JSON.stringify(PRODUCT_PAYLOAD)
  });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { ok: false, error: 'inventory_adjustment_required' });
});

test('public store settings read requires administrator session and CSRF', async t => {
  let reads = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    reads++;
    assert.match(sql, /SELECT store_name FROM public\.store_settings WHERE id=1/);
    return { rows: [{ store_name: 'مه‌گلد' }] };
  } }, t);
  const headers = { Cookie: 'mahgold_session=' + RAW_SESSION };
  const denied = await fetch(base + '/api/admin/store-settings', { headers });
  assert.equal(denied.status, 403);
  const allowed = await fetch(base + '/api/admin/store-settings', {
    headers: { ...headers, 'X-CSRF-Token': CSRF }
  });
  assert.equal(allowed.status, 200);
  assert.deepEqual((await allowed.json()).data, { store_name: 'مه‌گلد' });
  assert.equal(reads, 1);
});

test('public store settings update validates and audits through the protected database function', async t => {
  let sql, args, mutations = 0;
  const base = await serve({ async query(statement, values) {
    if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql = statement; args = values; mutations++;
    return { rows: [{ data: { updated: true, store_name: 'مه‌گلد نو' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  const invalid = await fetch(base + '/api/admin/store-settings', {
    method: 'PATCH', headers, body: JSON.stringify({ store_name: '<script>bad</script>' })
  });
  assert.equal(invalid.status, 400);
  const spoofed = await fetch(base + '/api/admin/store-settings', {
    method: 'PATCH', headers, body: JSON.stringify({ store_name: 'مه‌گلد', is_admin: true })
  });
  assert.equal(spoofed.status, 400);
  assert.equal(mutations, 0);
  const saved = await fetch(base + '/api/admin/store-settings', {
    method: 'PATCH', headers, body: JSON.stringify({ store_name: 'مه‌گلد نو' })
  });
  assert.equal(saved.status, 200);
  assert.match(sql, /admin_save_public_store_name/);
  assert.deepEqual(args, [digest(RAW_SESSION), null, 'مه‌گلد نو']);
  assert.deepEqual((await saved.json()).data, { updated: true, store_name: 'مه‌گلد نو' });
});

test('admin customer directory requires administrator session and CSRF', async t => {
  let queries = 0;
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    queries++; return { rows: [] };
  } }, t);
  const headers = { Cookie: 'mahgold_session=' + RAW_SESSION };
  const noCsrf = await fetch(base + '/api/admin/customers', { headers });
  assert.equal(noCsrf.status, 403);
  const invalid = await fetch(base + '/api/admin/customers?limit=101', {
    headers: { ...headers, 'X-CSRF-Token': CSRF }
  });
  assert.equal(invalid.status, 400);
  assert.equal(queries, 0);
  const denied = await fetch(base + '/api/admin/customers', {
    headers: { ...headers, 'X-CSRF-Token': CSRF }
  });
  assert.equal(denied.status, 200);
});

test('admin customer directory is read-only, paginated and parameterized', async t => {
  let statement, values;
  const base = await serve({ async query(sql, params) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    statement = sql; values = params;
    return { rows: [{
      id: '00000000-0000-4000-8000-000000000123',
      full_name: 'مشتری نمونه', phone: '09120000000', email: 'sample@example.test',
      is_active: true, created_at: '2026-01-01T00:00:00.000Z', total_count: '1'
    }] };
  } }, t);
  const response = await fetch(base + '/api/admin/customers?q=' + encodeURIComponent('مشتری') + '&limit=10&offset=0', {
    headers: { Cookie: 'mahgold_session=' + RAW_SESSION, 'X-CSRF-Token': CSRF }
  });
  assert.equal(response.status, 200);
  assert.match(statement, /FROM public\.app_users/);
  assert.match(statement, /role = 'customer'/);
  assert.match(statement, /ILIKE/);
  assert.doesNotMatch(statement, /UPDATE |INSERT |DELETE /i);
  assert.deepEqual(values, ['مشتری', 11, 0]);
  const body = await response.json();
  assert.equal(body.data.items[0].full_name, 'مشتری نمونه');
  assert.equal(body.data.total, '1');
});


test('admin product gallery read requires session and CSRF and calls the admin-only getter', async t => {
  let sql, args, reads=0;
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql=statement;args=values;reads++;
    return {rows:[{data:[{media_id:17,key:'gallery-one.webp',url:'/media/gallery-one.webp',width:800,height:800,sort_order:0}]}]};
  }},t);
  const cookie='mahgold_session='+RAW_SESSION;
  const denied=await fetch(base+'/api/admin/products/'+PRODUCT_ID+'/gallery',{headers:{Cookie:cookie}});
  assert.equal(denied.status,403);
  const invalid=await fetch(base+'/api/admin/products/not-a-uuid/gallery',{headers:{Cookie:cookie,'X-CSRF-Token':CSRF}});
  assert.equal(invalid.status,400);
  assert.equal(reads,0);
  const response=await fetch(base+'/api/admin/products/'+PRODUCT_ID+'/gallery',{headers:{Cookie:cookie,'X-CSRF-Token':CSRF}});
  assert.equal(response.status,200);
  assert.match(sql,/admin_get_product_gallery\(\$1,\$2::uuid\)/);
  assert.deepEqual(args,[digest(RAW_SESSION),PRODUCT_ID]);
  assert.deepEqual((await response.json()).data.items,[{media_id:17,key:'gallery-one.webp',url:'/media/gallery-one.webp',width:800,height:800,sort_order:0}]);
});

test('admin product gallery write validates unique media IDs and calls the audited database function', async t => {
  let sql,args,writes=0;
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    sql=statement;args=values;writes++;
    return {rows:[{data:{product_id:PRODUCT_ID,media_ids:[17,29],image_url:'/media/first.webp'}}]};
  }},t);
  const headers={Cookie:'mahgold_session='+RAW_SESSION,'Content-Type':'application/json','X-CSRF-Token':CSRF};
  const noCsrf=await fetch(base+'/api/admin/products/'+PRODUCT_ID+'/gallery',{method:'PUT',headers:{Cookie:headers.Cookie,'Content-Type':'application/json'},body:JSON.stringify({media_ids:[17]})});
  assert.equal(noCsrf.status,403);
  for(const body of [
    {media_ids:[17,17]},
    {media_ids:[0]},
    {media_ids:[1.5]},
    {media_ids:['17']},
    {media_ids:[],extra:true},
    {media_ids:Array.from({length:101},(_,i)=>i+1)}
  ]){
    const response=await fetch(base+'/api/admin/products/'+PRODUCT_ID+'/gallery',{method:'PUT',headers,body:JSON.stringify(body)});
    assert.equal(response.status,400);
  }
  assert.equal(writes,0);
  const response=await fetch(base+'/api/admin/products/'+PRODUCT_ID+'/gallery',{method:'PUT',headers,body:JSON.stringify({media_ids:[17,29]})});
  assert.equal(response.status,200);
  assert.match(sql,/admin_set_product_gallery\(\$1,\$2::uuid,\$3::bigint\[\]\)/);
  assert.deepEqual(args,[digest(RAW_SESSION),PRODUCT_ID,[17,29]]);
  assert.deepEqual((await response.json()).data,{product_id:PRODUCT_ID,media_ids:[17,29],image_url:'/media/first.webp'});
  assert.equal(writes,1);
});

test('admin order status uses canonical underscore tokens and the four-argument session authorization contract', async t => {
  let statement = '', values = null, mutations = 0;
  const base = await serve({ async query(sql, params) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    statement = sql;
    values = params;
    mutations++;
    return { rows: [{ data: { order_id: ORDER_ID, previous_status: 'pending', status: 'awaiting_payment' } }] };
  } }, t);
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };

  const legacyToken = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'awaiting-payment' })
  });
  assert.equal(legacyToken.status, 400);
  assert.equal(mutations, 0);

  const canonicalToken = await fetch(base + '/api/admin/orders/' + ORDER_ID + '/status', {
    method: 'PATCH', headers, body: JSON.stringify({ status: 'awaiting_payment' })
  });
  assert.equal(canonicalToken.status, 200);
  assert.ok(statement.includes('admin_update_order_status($1, $2::uuid, $3, $4)'));
  assert.deepEqual(values, [digest(RAW_SESSION), ORDER_ID, 'awaiting_payment', '']);
  assert.equal(mutations, 1);
});



test('admin product save exposes allow-listed database validation reasons without leaking SQL details', async t => {
  const cases = [
    { code: '22023', message: 'invalid_product_image_url', status: 400, error: 'invalid_product_image_url' },
    { code: '22023', message: 'gold_quote_stale_or_invalid', status: 400, error: 'gold_quote_stale_or_invalid' },
    { code: '22023', message: 'private database detail must not escape', status: 400, error: 'invalid_product_request' },
    { code: '22003', message: 'calculated_price_out_of_range', status: 400, error: 'calculated_price_out_of_range' },
    { code: '23514', message: 'products_internal_check', status: 409, error: 'product_constraint_violation' }
  ];
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF,
    'X-Admin-Step-Up-Token': STEP_UP_TOKEN
  };
  for (const item of cases) {
    const base = await serve({ async query(statement) {
      if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
      throw Object.assign(new Error(item.message), { code: item.code });
    } }, t);
    const response = await fetch(base + '/api/admin/products', {
      method: 'POST', headers, body: JSON.stringify(PRODUCT_PAYLOAD)
    });
    assert.equal(response.status, item.status);
    assert.deepEqual(await response.json(), { ok: false, error: item.error });
  }
});


test('admin product save returns precise validation errors before database writes', async t => {
  const cases = [
    { name: 'unknown field', mutate: body => { body.unexpected = true; }, error: 'unknown_product_field' },
    { name: 'invalid category', mutate: body => { body.category = ''; }, error: 'invalid_product_category' },
    { name: 'invalid pricing mode', mutate: body => { body.pricing_mode = 'automatic'; }, error: 'invalid_product_pricing_mode' },
    { name: 'invalid manual price', mutate: body => { body.price_toman = -1; }, error: 'invalid_manual_product_price' },
    { name: 'invalid stock', mutate: body => { body.stock = -1; }, error: 'invalid_product_stock' },
    { name: 'invalid weight', mutate: body => { body.weight_grams = '1.2'; }, error: 'invalid_product_weight' },
    { name: 'invalid karat', mutate: body => { body.karat = 0; }, error: 'invalid_product_karat' },
    { name: 'invalid name', mutate: body => { body.name = '  '; }, error: 'invalid_product_fields' },
    { name: 'invalid active flag', mutate: body => { body.is_active = 'yes'; }, error: 'invalid_product_active_flag' },
    { name: 'automatic pricing requires complete financial inputs', mutate: body => {
      body.pricing_mode = 'auto';
      delete body.price_toman;
      body.labor_mode = 'percent';
      body.labor_value = '5.0000';
    }, error: 'invalid_auto_pricing_configuration' },
    { name: 'automatic pricing fields are forbidden in manual mode', mutate: body => {
      body.labor_mode = 'percent';
      body.labor_value = '5.0000';
    }, error: 'invalid_auto_pricing_configuration' }
  ];
  const headers = {
    Cookie: 'mahgold_session=' + RAW_SESSION,
    'Content-Type': 'application/json',
    'X-CSRF-Token': CSRF
  };
  for (const item of cases) {
    let writes = 0;
    const base = await serve({ async query(statement) {
      if (statement.includes('FROM mahgold_private.auth_sessions')) return adminSession();
      writes++;
      throw new Error('database must not be called for invalid payload');
    } }, t);
    const payload = structuredClone(PRODUCT_PAYLOAD);
    item.mutate(payload);
    const response = await fetch(base + '/api/admin/products', {
      method: 'POST', headers, body: JSON.stringify(payload)
    });
    assert.equal(response.status, 400, item.name);
    assert.deepEqual(await response.json(), { ok: false, error: item.error }, item.name);
    assert.equal(writes, 0, item.name);
  }
});
