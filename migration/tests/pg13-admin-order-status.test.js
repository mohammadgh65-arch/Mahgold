'use strict';

// Stage 36 real PostgreSQL 13 integration test. Disposable GitHub Actions DB only.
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

async function changeStatus(client, sessionDigest, proofDigest, orderId, status, note = '') {
  return client.query(
    'SELECT mahgold_private.admin_update_order_status($1,$2,$3::uuid,$4,$5) AS data',
    [sessionDigest, proofDigest, orderId, status, note]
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
  const orderOk = randomUUID(), orderInvalid = randomUUID(), orderWrongScope = randomUUID();
  const orderExpired = randomUUID(), orderMissingProof = randomUUID();
  const orderPaymentFailed = randomUUID();
  const productCancel = randomUUID(), productPaymentFailed = randomUUID();
  const rawSession = token(), rawCustomerSession = token();
  const sessionDigest = sha(rawSession), customerSessionDigest = sha(rawCustomerSession);
  const proofOk = token(), proofWrongScope = token(), proofExpired = token(), proofInvalidTransition = token();
  const proofPaymentFailed = token();
  const proofOkDigest = sha(proofOk), proofWrongScopeDigest = sha(proofWrongScope);
  const proofExpiredDigest = sha(proofExpired), proofInvalidTransitionDigest = sha(proofInvalidTransition);
  const proofPaymentFailedDigest = sha(proofPaymentFailed);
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
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,verified_at,expires_at) VALUES " +
      "($1,$2,'orders.status',now(),now()+interval '2 minutes')," +
      "($1,$3,'product.pricing',now(),now()+interval '2 minutes')," +
      "($1,$4,'orders.status',now()-interval '2 minutes',now()-interval '1 minute')," +
      "($1,$5,'orders.status',now(),now()+interval '2 minutes')," +
      "($1,$6,'orders.status',now(),now()+interval '2 minutes')",
      [adminId, proofOkDigest, proofWrongScopeDigest, proofExpiredDigest, proofInvalidTransitionDigest, proofPaymentFailedDigest]
    );
    await c.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES " +
      "($1,'Status CI','+989121234567',1000,1000,'pending')," +
      "($2,'Invalid CI','+989121234568',1000,1000,'pending')," +
      "($3,'Wrong Scope CI','+989121234569',1000,1000,'pending')," +
      "($4,'Expired CI','+989121234570',1000,1000,'pending')," +
      "($5,'Replay Proof CI','+989121234571',1000,1000,'pending')",
      [orderOk, orderInvalid, orderWrongScope, orderExpired, orderMissingProof]
    );

    // Fixtures with reserved stock prove that admin terminal transitions restore
    // inventory inside the same transaction, without waiting for the cron worker.
    await c.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES " +
      "($1,'Admin cancel fixture','انگشتر',7,1000),($2,'Admin payment-failed fixture','انگشتر',8,1000)",
      [productCancel, productPaymentFailed]
    );
    await c.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES " +
      "($1,'Payment failed CI','+989121234572',1000,1000,'pending')",
      [orderPaymentFailed]
    );
    await c.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,expires_at,created_at) VALUES " +
      "($1,$2,3,'reserved',now()+interval '10 minutes',now())," +
      "($3,$4,4,'reserved',now()+interval '10 minutes',now())",
      [orderOk, productCancel, orderPaymentFailed, productPaymentFailed]
    );
    await c.query('UPDATE public.products SET stock=stock-3 WHERE id=$1', [productCancel]);
    await c.query('UPDATE public.products SET stock=stock-4 WHERE id=$1', [productPaymentFailed]);

    // Execute the scoped function using the actual restricted runtime role.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const changed = await changeStatus(c, sessionDigest, proofOkDigest, orderOk, 'cancelled', 'Customer requested cancellation');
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
    q = await c.query('SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=$1', [proofOkDigest]);
    if (!q.rows[0].consumed_at) throw new Error('successful status update did not consume MFA proof');
    if (response.released_reservations !== 1 || response.restored_units !== 3) {
      throw new Error('admin cancellation response did not report the released reservation');
    }
    q = await c.query('SELECT stock FROM public.products WHERE id=$1', [productCancel]);
    if (q.rows[0].stock !== 7) throw new Error('admin cancellation did not restore reserved stock immediately');
    q = await c.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1', [orderOk]);
    if (q.rows[0].status !== 'released') throw new Error('admin cancellation did not terminally release reservation');

    // Payment failure is also terminal for stock and releases before the HTTP
    // request completes, with the same one-use MFA proof contract.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const paymentFailed = await changeStatus(c, sessionDigest, proofPaymentFailedDigest, orderPaymentFailed, 'payment_failed', 'Payment was not completed');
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
      changeStatus(c, sessionDigest, proofOkDigest, orderMissingProof, 'cancelled'),
      '42501', 'replay of consumed MFA proof'
    );
    await expectCode(
      changeStatus(c, customerSessionDigest, proofWrongScopeDigest, orderWrongScope, 'cancelled'),
      '28000', 'non-admin customer session'
    );
    await expectCode(
      changeStatus(c, sessionDigest, proofWrongScopeDigest, orderWrongScope, 'cancelled'),
      '42501', 'MFA proof for wrong action scope'
    );
    await expectCode(
      changeStatus(c, sessionDigest, proofExpiredDigest, orderExpired, 'cancelled'),
      '42501', 'expired MFA proof'
    );
    await expectCode(
      changeStatus(c, sessionDigest, proofInvalidTransitionDigest, orderInvalid, 'completed'),
      '23514', 'invalid pending-to-completed transition'
    );
    q = await c.query('SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=$1', [proofInvalidTransitionDigest]);
    if (q.rows[0].consumed_at !== null) throw new Error('invalid transition consumed MFA proof before validation');

    await expectCode(
      changeStatus(c, sessionDigest, sha(token()), randomUUID(), 'cancelled'),
      'P0002', 'missing order'
    );

    // Payment remains disabled at the database trigger boundary.
    const paidProof = token(), paidProofDigest = sha(paidProof);
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) " +
      "VALUES($1,$2,'orders.status',now()+interval '2 minutes')",
      [adminId, paidProofDigest]
    );
    await expectCode(
      changeStatus(c, sessionDigest, paidProofDigest, orderInvalid, 'paid'),
      '22023', 'paid status request while payments are disabled'
    );

    // Direct runtime order DML stays denied.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied = false;
    try { await c.query("UPDATE public.orders SET status='cancelled' WHERE id=$1", [orderInvalid]); }
    catch (error) { directDenied = error.code === '42501'; }
    if (!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct order UPDATE');
    await c.query('RESET ROLE');

    console.log('PASS: PostgreSQL MFA-gated admin status update under mahgoldi_mahgold_api; atomic one-use proof; scope/session/expiry checks; transition guard; note/status event; direct order DML denied');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await c.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])', [[orderOk, orderInvalid, orderWrongScope, orderExpired, orderMissingProof, orderPaymentFailed]]);
    await c.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])', [[productCancel, productPaymentFailed]]);
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=ANY($1::text[])', [[sessionDigest, customerSessionDigest]]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])', [[adminId, customerId]]).catch(() => {});
    await c.end();
    [rawSession, rawCustomerSession, proofOk, proofWrongScope, proofExpired, proofInvalidTransition].forEach(value => {
      // Strings are immutable; references are dropped after the disposable test.
      void value;
    });
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
