'use strict';

// Stage 37: real PostgreSQL 13 worker tests, including duplicate runs and admin-cancel race.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const client = () => new Client({ ...cfg, ssl: false });
const sha = value => createHash('sha256').update(value).digest('hex');
const worker = c => c.query('SELECT mahgold_private.release_expired_reservations(10) AS data');

async function main() {
  const a = client(), b = client();
  await Promise.all([a.connect(), b.connect()]);
  const product = randomUUID(), order = randomUUID();
  const productRace = randomUUID(), orderRace = randomUUID();
  const adminId = randomUUID();
  const rawSession = randomBytes(32).toString('base64url');
  const sessionDigest = sha(rawSession);
  const proofDigest = sha(randomBytes(32).toString('base64url'));
  try {
    await a.query('BEGIN');
    await a.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Worker expiry fixture','انگشتر',10,1000)", [product]);
    await a.query("INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES($1,'Worker expiry','+10000000010',3000,3000,'pending')", [order]);
    await a.query('UPDATE products SET stock=stock-3 WHERE id=$1', [product]);
    await a.query("INSERT INTO inventory_reservations(order_id,product_id,quantity,status,expires_at,created_at) VALUES($1,$2,3,'reserved',now()-interval '1 minute',now()-interval '2 minutes')", [order, product]);
    await a.query('COMMIT');

    await Promise.all([a.query('SET ROLE mahgoldi_mahgold_api'), b.query('SET ROLE mahgoldi_mahgold_api')]);
    const duplicate = await Promise.all([worker(a), worker(b)]);
    await Promise.all([a.query('RESET ROLE'), b.query('RESET ROLE')]);
    const released = duplicate.reduce((sum, r) => sum + r.rows[0].data.released_reservations, 0);
    const restored = duplicate.reduce((sum, r) => sum + r.rows[0].data.restored_units, 0);
    if (released !== 1 || restored !== 3) throw new Error('duplicate worker invocations did not release exactly once');
    let q = await a.query('SELECT stock FROM products WHERE id=$1', [product]);
    if (q.rows[0].stock !== 10) throw new Error('expired reservation stock was not restored exactly once');
    q = await a.query('SELECT status FROM orders WHERE id=$1', [order]);
    if (q.rows[0].status !== 'cancelled') throw new Error('expired pending order was not cancelled');
    q = await a.query("SELECT count(*)::int AS n FROM order_status_events WHERE order_id=$1 AND status='cancelled'", [order]);
    if (q.rows[0].n !== 1) throw new Error('expiry cancellation must create exactly one status event');

    // Race a real MFA-gated admin cancellation against an already-expired worker claim.
    await a.query('BEGIN');
    await a.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Worker race fixture','انگشتر',10,1000)", [productRace]);
    await a.query("INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES($1,'Worker race','+10000000011',2000,2000,'pending')", [orderRace]);
    await a.query('UPDATE products SET stock=stock-2 WHERE id=$1', [productRace]);
    await a.query("INSERT INTO inventory_reservations(order_id,product_id,quantity,status,expires_at,created_at) VALUES($1,$2,2,'reserved',now()-interval '1 minute',now()-interval '2 minutes')", [orderRace, productRace]);
    await a.query("INSERT INTO app_users(id,email,role,is_active) VALUES($1,'stage37-admin@example.invalid','admin',true)", [adminId]);
    await a.query('INSERT INTO store_admins(user_id) VALUES($1)', [adminId]);
    await a.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')", [adminId, sessionDigest, sha('csrf-test')]);
    await a.query("INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,'orders.status',now()+interval '2 minutes')", [adminId, proofDigest]);
    await a.query('COMMIT');

    const adminCancel = a.query(
      'SELECT mahgold_private.admin_update_order_status($1,$2,$3::uuid,$4,$5) AS data',
      [sessionDigest, proofDigest, orderRace, 'cancelled', 'CI cancellation race']
    );
    await b.query('SET ROLE mahgoldi_mahgold_api');
    const expiryWorker = worker(b);
    const [adminResult, workerResult] = await Promise.allSettled([adminCancel, expiryWorker]);
    await b.query('RESET ROLE');
    if (adminResult.status === 'rejected' && adminResult.reason.code !== '23514') throw adminResult.reason;
    if (workerResult.status !== 'fulfilled') throw workerResult.reason;

    // If the admin transaction held the order lock, SKIP LOCKED correctly left
    // it for the next cron tick. Run one follow-up batch to release the now-
    // cancelled order immediately without waiting for its original expiry.
    await b.query('SET ROLE mahgoldi_mahgold_api');
    await worker(b);
    await b.query('RESET ROLE');

    q = await a.query('SELECT stock FROM products WHERE id=$1', [productRace]);
    if (q.rows[0].stock !== 10) throw new Error('admin-cancel/worker race double-restored or lost stock');
    q = await a.query('SELECT status FROM inventory_reservations WHERE order_id=$1', [orderRace]);
    if (!['released','expired'].includes(q.rows[0].status)) throw new Error('admin-cancel/worker race did not reach one terminal reservation state');
    q = await a.query('SELECT status FROM orders WHERE id=$1', [orderRace]);
    if (q.rows[0].status !== 'cancelled') throw new Error('admin-cancel/worker race did not leave order cancelled');
    q = await a.query("SELECT count(*)::int AS n FROM order_status_events WHERE order_id=$1 AND status='cancelled'", [orderRace]);
    if (q.rows[0].n !== 1) throw new Error('admin-cancel/worker race created duplicate cancellation events');

    // Runtime role may execute only the scoped worker function, not mutate inventory directly.
    await a.query('SET ROLE mahgoldi_mahgold_api');
    let denied = false;
    try { await a.query('UPDATE public.products SET stock=stock+1 WHERE id=$1', [product]); }
    catch (error) { denied = error.code === '42501'; }
    await a.query('RESET ROLE');
    if (!denied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct product stock update');

    console.log('PASS: PostgreSQL 13 reservation expiry worker; concurrent duplicate execution; atomic stock restoration; pending-order cancellation/event; MFA admin-cancel race; runtime direct-DML denial');
  } finally {
    await Promise.all([a.query('RESET ROLE').catch(()=>{}), b.query('RESET ROLE').catch(()=>{})]);
    await a.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])', [[order, orderRace]]).catch(()=>{});
    await a.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])', [[product, productRace]]).catch(()=>{});
    await a.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(()=>{});
    await a.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(()=>{});
    await a.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(()=>{});
    await Promise.all([a.end(), b.end()]);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
