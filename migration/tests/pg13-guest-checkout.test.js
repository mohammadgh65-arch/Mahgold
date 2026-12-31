'use strict';

// Stage 35 real PostgreSQL 13 integration test. Disposable GitHub Actions DB only.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHmac } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...cfg, ssl: false });
const keyMaterial = randomBytes(32);
const issueToken = () => randomBytes(32);
const digest = token => createHmac('sha256', keyMaterial).update(token).digest();
const contact = {
  name: 'Guest Integration',
  phone: '+989121234567',
  address: 'Tehran, Guest Integration Street, Building 21',
  note: 'Guest CI'
};
async function checkout(db, tokenDigest, key, items, details = contact) {
  return db.query(
    'SELECT mahgold_private.guest_checkout($1,$2::uuid,$3,$4,$5,$6,$7::jsonb) AS data',
    [tokenDigest, key, details.name, details.phone, details.address, details.note, JSON.stringify(items)]
  );
}

async function main() {
  const a = client(), b = client();
  await Promise.all([a.connect(), b.connect()]);
  const scopeA = randomUUID(), scopeB = randomUUID(), scopeExpired = randomUUID(), scopeRevoked = randomUUID();
  const rawA = issueToken(), rawB = issueToken(), rawExpired = issueToken(), rawRevoked = issueToken();
  const tokenA = digest(rawA), tokenB = digest(rawB), tokenExpired = digest(rawExpired), tokenRevoked = digest(rawRevoked);
  const manual = randomUUID(), short = randomUUID(), auto = randomUUID();
  const key = randomUUID(), shortKey = randomUUID(), autoKey = randomUUID(), missingKey = randomUUID();
  const createdIds = [];
  const items = [{ productId: manual, quantity: 2 }];
  try {
    await a.query(
      "INSERT INTO mahgold_private.guest_scopes(id,token_digest,key_version,expires_at) VALUES " +
      "($1,$2,1,now()+interval '1 day'),($3,$4,1,now()+interval '1 day')",
      [scopeA, tokenA, scopeB, tokenB]
    );
    await a.query(
      "INSERT INTO mahgold_private.guest_scopes(id,token_digest,key_version,created_at,expires_at) VALUES " +
      "($1,$2,1,now()-interval '2 hours',now()-interval '1 hour')",
      [scopeExpired, tokenExpired]
    );
    await a.query(
      "INSERT INTO mahgold_private.guest_scopes(id,token_digest,key_version,expires_at,revoked_at) VALUES " +
      "($1,$2,1,now()+interval '1 day',now())",
      [scopeRevoked, tokenRevoked]
    );
    await a.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman,pricing_mode) VALUES " +
      "($1,'Guest Manual Ring','انگشتر',5,1250,'manual')," +
      "($2,'Guest Low Stock Ring','انگشتر',1,2000,'manual')," +
      "($3,'Guest Auto Ring','انگشتر',5,3000,'auto')",
      [manual, short, auto]
    );

    // Run the real guest checkout under the least-privilege API role on two sessions.
    await Promise.all([a.query('SET ROLE mahgoldi_mahgold_api'), b.query('SET ROLE mahgoldi_mahgold_api')]);
    const [first, concurrentReplay] = await Promise.all([
      checkout(a, tokenA, key, items),
      checkout(b, tokenA, key, items)
    ]);
    await Promise.all([a.query('RESET ROLE'), b.query('RESET ROLE')]);
    const pair = [first.rows[0].data, concurrentReplay.rows[0].data];
    if (pair.filter(value => value.replayed === false).length !== 1 ||
        pair.filter(value => value.replayed === true).length !== 1 ||
        pair[0].order_id !== pair[1].order_id) {
      throw new Error('same-scope concurrent guest checkout must create once and replay once: ' + JSON.stringify(pair));
    }
    const response = pair.find(value => value.replayed === false);
    if (!response || response.status !== 'pending' || response.subtotal_toman !== 2500 ||
        response.total_toman !== 2500 || response.shipping_toman !== 0) {
      throw new Error('guest checkout response totals/status mismatch');
    }
    const orderId = response.order_id;
    createdIds.push(orderId);

    let q = await a.query('SELECT customer_id,guest_scope_id,status FROM public.orders WHERE id=$1', [orderId]);
    if (q.rowCount !== 1 || q.rows[0].customer_id !== null ||
        q.rows[0].guest_scope_id !== scopeA || q.rows[0].status !== 'pending') {
      throw new Error('guest order ownership must be guest-only');
    }
    q = await a.query('SELECT stock FROM public.products WHERE id=$1', [manual]);
    if (q.rows[0].stock !== 3) throw new Error('guest checkout did not reserve stock exactly once');
    q = await a.query('SELECT product_name,quantity,unit_price_toman,line_total_toman FROM public.order_items WHERE order_id=$1', [orderId]);
    if (q.rowCount !== 1 || q.rows[0].product_name !== 'Guest Manual Ring' ||
        q.rows[0].quantity !== 2 || Number(q.rows[0].unit_price_toman) !== 1250 ||
        Number(q.rows[0].line_total_toman) !== 2500) {
      throw new Error('guest order item snapshot mismatch');
    }
    q = await a.query('SELECT status,quantity FROM public.inventory_reservations WHERE order_id=$1', [orderId]);
    if (q.rowCount !== 1 || q.rows[0].status !== 'reserved' || q.rows[0].quantity !== 2) {
      throw new Error('guest inventory reservation missing');
    }
    q = await a.query("SELECT status FROM public.order_status_events WHERE order_id=$1", [orderId]);
    if (q.rowCount !== 1 || q.rows[0].status !== 'pending') throw new Error('guest initial status event missing');

    // Another guest cannot replay the same globally unique key or read its response.
    let conflict = false;
    try { await checkout(a, tokenB, key, items); }
    catch (error) { conflict = error.code === 'P0001'; if (!conflict) throw error; }
    if (!conflict) throw new Error('different guest scope reused another scope idempotency key');
    conflict = false;
    try { await checkout(a, tokenA, key, items, { ...contact, note: 'Changed request' }); }
    catch (error) { conflict = error.code === 'P0001'; if (!conflict) throw error; }
    if (!conflict) throw new Error('changed guest checkout intent did not conflict');

    // Expired, revoked, and random invalid digests cannot create or replay.
    const invalidScopeAttempts = [
      [tokenExpired, key],
      [tokenRevoked, key],
      [digest(issueToken()), randomUUID()]
    ];
    for (const [token, retryKey] of invalidScopeAttempts) {
      let rejected = false;
      try { await checkout(a, token, retryKey, items); }
      catch (error) { rejected = error.code === '28000'; if (!rejected) throw error; }
      if (!rejected) throw new Error('invalid/expired/revoked guest scope was accepted for create or replay');
    }

    // Auto-price requests fail closed without a fresh, audited quote; insufficient-stock requests fail before writes.
    let rejected = false;
    try { await checkout(a, tokenA, autoKey, [{ productId: auto, quantity: 1 }]); }
    catch (error) { rejected = error.code === '22023'; if (!rejected) throw error; }
    if (!rejected) throw new Error('guest auto-priced product without a fresh audited quote must fail closed');
    rejected = false;
    try { await checkout(a, tokenA, shortKey, [{ productId: short, quantity: 2 }]); }
    catch (error) { rejected = error.code === 'P0003'; if (!rejected) throw error; }
    if (!rejected) throw new Error('guest insufficient stock was not rejected');
    q = await a.query('SELECT stock FROM public.products WHERE id=$1', [short]);
    if (q.rows[0].stock !== 1) throw new Error('guest insufficient stock changed product stock');
    q = await a.query('SELECT count(*)::int AS n FROM public.orders WHERE idempotency_key=$1', [shortKey]);
    if (q.rows[0].n !== 0) throw new Error('failed guest checkout retained idempotency claim');

    // A non-existent product must not silently disappear from the order.
    rejected = false;
    try { await checkout(a, tokenA, missingKey, [{ productId: randomUUID(), quantity: 1 }]); }
    catch (error) { rejected = error.code === 'P0002'; if (!rejected) throw error; }
    if (!rejected) throw new Error('missing guest product was not rejected');

    // API role cannot directly write orders or delete guest scopes.
    await a.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied = false;
    try { await a.query("INSERT INTO public.orders(customer_name,customer_phone,subtotal_toman,total_toman) VALUES('x','+989121234567',1,1)"); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct order INSERT');
    directDenied = false;
    try { await a.query('DELETE FROM mahgold_private.guest_scopes WHERE id=$1', [scopeA]); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct guest scope DELETE');
    await a.query('RESET ROLE');

    // Only the HMAC digest is stored; raw token bytes are not equal to the stored digest.
    q = await a.query('SELECT token_digest FROM mahgold_private.guest_scopes WHERE id=$1', [scopeA]);
    if (!Buffer.isBuffer(q.rows[0].token_digest) || q.rows[0].token_digest.equals(rawA)) {
      throw new Error('raw guest bearer token was persisted');
    }

    console.log('PASS: guest scope-bound checkout under mahgoldi_mahgold_api; concurrent replay; guest A/B isolation; fingerprint conflict; expiry/revocation/invalid-token rejection; manual-only pricing; stock rollback; missing-product rejection; direct DML denied');
  } finally {
    await Promise.all([a.query('RESET ROLE').catch(() => {}), b.query('RESET ROLE').catch(() => {})]);
    await a.query('DELETE FROM public.orders WHERE idempotency_key=ANY($1::uuid[])', [[key, shortKey, autoKey, missingKey]]).catch(() => {});
    await a.query('DELETE FROM public.customer_cart_items WHERE product_id=ANY($1::uuid[])', [[manual, short, auto]]).catch(() => {});
    await a.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])', [[manual, short, auto]]).catch(() => {});
    await a.query('DELETE FROM mahgold_private.guest_scopes WHERE id=ANY($1::uuid[])', [[scopeA, scopeB, scopeExpired, scopeRevoked]]).catch(() => {});
    await Promise.all([a.end(), b.end()]);
    keyMaterial.fill(0);
    [rawA, rawB, rawExpired, rawRevoked, tokenA, tokenB, tokenExpired, tokenRevoked].forEach(value => value.fill(0));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
