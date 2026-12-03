'use strict';

// Real PostgreSQL 13 integration test for Stage 32-33 SECURITY DEFINER functions.
// Runs only against the disposable GitHub Actions database.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...cfg, ssl: false });
const digest = value => createHash('sha256').update(value).digest('hex');

async function main() {
  const db = client();
  await db.connect();
  const userA = randomUUID(), userB = randomUUID();
  const product = randomUUID(), orderA = randomUUID(), orderB = randomUUID();
  const rawA = 'ci-session-a-' + randomUUID(), rawB = 'ci-session-b-' + randomUUID();
  const tokenA = digest(rawA), tokenB = digest(rawB);
  try {
    await db.query(
      "INSERT INTO public.app_users(id,email) VALUES($1,$2),($3,$4)",
      [userA, userA + '@example.test', userB, userB + '@example.test']
    );
    await db.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) " +
      "VALUES($1,$2,$3,now()+interval '1 hour'),($4,$5,$6,now()+interval '1 hour')",
      [userA, tokenA, 'a'.repeat(64), userB, tokenB, 'b'.repeat(64)]
    );
    await db.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES($1,'CI Cart Ring','انگشتر',8,2500)",
      [product]
    );

    let r = await db.query(
      'SELECT mahgold_private.customer_cart_set($1,$2,2) AS data', [tokenA, product]
    );
    if (r.rows[0].data.length !== 1 || r.rows[0].data[0].quantity !== 2) {
      throw new Error('customer A cart set/snapshot failed');
    }
    r = await db.query('SELECT mahgold_private.customer_cart_snapshot($1) AS data', [tokenB]);
    if (r.rows[0].data.length !== 0) throw new Error('customer B observed customer A cart');

    await db.query(
      "INSERT INTO public.orders(id,customer_id,customer_name,customer_phone,subtotal_toman,total_toman,status) " +
      "VALUES($1,$2,'A','+10000000001',5000,5000,'pending'),($3,$4,'B','+10000000002',6000,6000,'pending')",
      [orderA, userA, orderB, userB]
    );
    r = await db.query('SELECT mahgold_private.customer_orders_snapshot($1) AS data', [tokenA]);
    if (r.rows[0].data.length !== 1 || r.rows[0].data[0].id !== orderA) {
      throw new Error('customer A order history did not isolate ownership');
    }
    r = await db.query('SELECT mahgold_private.customer_orders_snapshot($1) AS data', [tokenB]);
    if (r.rows[0].data.length !== 1 || r.rows[0].data[0].id !== orderB) {
      throw new Error('customer B order history did not isolate ownership');
    }

    // Exercise the same callable surface as the least-privilege API role.
    await db.query('SET ROLE mahgoldi_mahgold_api');
    r = await db.query('SELECT mahgold_private.customer_cart_snapshot($1) AS data', [tokenA]);
    if (r.rows[0].data.length !== 1) throw new Error('mahgoldi_mahgold_api cannot execute scoped cart function');
    r = await db.query('SELECT mahgold_private.customer_cart_set($1,$2,3) AS data', [tokenA, product]);
    if (r.rows[0].data[0].quantity !== 3) throw new Error('mahgoldi_mahgold_api cannot execute scoped cart mutation');
    r = await db.query('SELECT mahgold_private.customer_orders_snapshot($1) AS data', [tokenA]);
    if (r.rows[0].data.length !== 1 || r.rows[0].data[0].id !== orderA) {
      throw new Error('mahgoldi_mahgold_api cannot execute scoped order history function');
    }
    r = await db.query('SELECT mahgold_private.customer_cart_remove($1,$2) AS data', [tokenA, product]);
    if (r.rows[0].data.length !== 0) throw new Error('mahgoldi_mahgold_api cannot execute scoped cart removal');
    let directDenied = false;
    try { await db.query('SELECT * FROM public.customer_cart_items'); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct cart table SELECT');
    await db.query('RESET ROLE');

    // Revoked/expired identity must not resolve even with a correct old digest.
    await db.query("UPDATE mahgold_private.auth_sessions SET revoked_at=now() WHERE token_digest=$1", [tokenA]);
    let rejected = false;
    try { await db.query('SELECT mahgold_private.customer_cart_snapshot($1)', [tokenA]); }
    catch (error) { rejected = error.code === '28000'; }
    if (!rejected) throw new Error('revoked customer session was accepted');

    console.log('PASS: PostgreSQL customer cart isolation, order history ownership, API-role function execution, direct table denial, revoked-session rejection');
  } finally {
    await db.query('RESET ROLE').catch(() => {});
    await db.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])', [[orderA, orderB]]).catch(() => {});
    await db.query('DELETE FROM public.customer_cart_items WHERE user_id=ANY($1::uuid[])', [[userA, userB]]).catch(() => {});
    await db.query('DELETE FROM public.products WHERE id=$1', [product]).catch(() => {});
    await db.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=ANY($1::text[])', [[tokenA, tokenB]]).catch(() => {});
    await db.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[userA, userB]]).catch(() => {});
    await db.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
