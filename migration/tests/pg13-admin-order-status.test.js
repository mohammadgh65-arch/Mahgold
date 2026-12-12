'use strict';

// Stage 36R: session-only PostgreSQL 13 admin order status integration test.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });
const sha = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

async function changeStatus(client, sessionDigest, orderId, status, note = '') {
  return client.query(
    'SELECT mahgold_private.admin_update_order_status($1,NULL,$2::uuid,$3,$4) AS data',
    [sessionDigest, orderId, status, note]
  );
}
async function expectCode(promise, code, label) {
  let caught = false;
  try { await promise; }
  catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}

async function main() {
  const c = db();
  await c.connect();
  const adminId = randomUUID(), customerId = randomUUID();
  const orderOk = randomUUID(), orderInvalid = randomUUID(), orderPaymentFailed = randomUUID();
  const productCancel = randomUUID(), productPaymentFailed = randomUUID();
  const sessionDigest = sha(token()), customerSessionDigest = sha(token());
  try {
    await c.query(
      "INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin'),($3,$4,'customer')",
      [adminId, adminId + '@example.test', customerId, customerId + '@example.test']
    );
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES " +
      "($1,$2,$3,now()+interval '1 hour'),($4,$5,$6,now()+interval '1 hour')",
      [adminId, sessionDigest, 'a'.repeat(64), customerId, customerSessionDigest, 'b'.repeat(64)]
    );
    await c.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES " +
      "($1,'Status CI','+989121234567',1000,1000,'pending')," +
      "($2,'Invalid CI','+989121234568',1000,1000,'pending')," +
      "($3,'Payment failed CI','+989121234572',1000,1000,'pending')",
      [orderOk, orderInvalid, orderPaymentFailed]
    );

    await c.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES " +
      "($1,'Admin cancel fixture','انگشتر',7,1000),($2,'Admin payment-failed fixture','انگشتر',8,1000)",
      [productCancel, productPaymentFailed]
    );
    await c.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,expires_at,created_at) VALUES " +
      "($1,$2,3,'reserved',now()+interval '10 minutes',now())," +
      "($3,$4,4,'reserved',now()+interval '10 minutes',now())",
      [orderOk, productCancel, orderPaymentFailed, productPaymentFailed]
    );
    await c.query('UPDATE public.products SET stock=stock-3 WHERE id=$1', [productCancel]);
    await c.query('UPDATE public.products SET stock=stock-4 WHERE id=$1', [productPaymentFailed]);

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const changed = await changeStatus(c, sessionDigest, orderOk, 'cancelled', 'Customer requested cancellation');
    await c.query('RESET ROLE');
    const response = changed.rows[0].data;
    if (response.status !== 'cancelled' || response.previous_status !== 'pending') {
      throw new Error('admin status response did not reflect the valid transition');
    }
    let q = await c.query('SELECT status FROM public.orders WHERE id=$1', [orderOk]);
    if (q.rows[0].status !== 'cancelled') throw new Error('order status was not updated');
    q = await c.query('SELECT status,note FROM public.order_status_events WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1', [orderOk]);
    if (q.rows[0].status !== 'cancelled' || q.rows[0].note !== 'Customer requested cancellation') {
      throw new Error('status event or administrator note was not persisted');
    }
    if (response.released_reservations !== 1 || response.restored_units !== 3) {
      throw new Error('admin cancellation response did not report the released reservation');
    }
    q = await c.query('SELECT stock FROM public.products WHERE id=$1', [productCancel]);
    if (q.rows[0].stock !== 7) throw new Error('admin cancellation did not restore reserved stock immediately');
    q = await c.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1', [orderOk]);
    if (q.rows[0].status !== 'released') throw new Error('admin cancellation did not terminally release reservation');

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const paymentFailed = await changeStatus(c, sessionDigest, orderPaymentFailed, 'payment_failed', 'Payment was not completed');
    await c.query('RESET ROLE');
    if (paymentFailed.rows[0].data.released_reservations !== 1 ||
        paymentFailed.rows[0].data.restored_units !== 4) {
      throw new Error('payment_failed did not report the released reservation');
    }
    q = await c.query('SELECT stock FROM public.products WHERE id=$1', [productPaymentFailed]);
    if (q.rows[0].stock !== 8) throw new Error('payment_failed did not restore reserved stock immediately');
    q = await c.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1', [orderPaymentFailed]);
    if (q.rows[0].status !== 'released') throw new Error('payment_failed did not terminally release reservation');

    await expectCode(
      changeStatus(c, customerSessionDigest, orderInvalid, 'cancelled'),
      '28000', 'non-admin customer session'
    );
    await expectCode(
      changeStatus(c, sessionDigest, orderInvalid, 'completed'),
      '23514', 'invalid pending-to-completed transition'
    );
    await expectCode(
      changeStatus(c, sessionDigest, randomUUID(), 'cancelled'),
      'P0002', 'missing order'
    );
    await expectCode(
      changeStatus(c, sessionDigest, orderInvalid, 'paid'),
      '22023', 'paid status request while payments are disabled'
    );

    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied = false;
    try { await c.query("UPDATE public.orders SET status='cancelled' WHERE id=$1", [orderInvalid]); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct order UPDATE');
    await c.query('RESET ROLE');

    console.log('PASS: session-only admin status updates; atomic reservation release; transition guard; payment remains disabled; direct order DML denied');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await c.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])', [[orderOk, orderInvalid, orderPaymentFailed]]);
    await c.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])', [[productCancel, productPaymentFailed]]);
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=ANY($1::text[])', [[sessionDigest, customerSessionDigest]]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[adminId, customerId]]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
