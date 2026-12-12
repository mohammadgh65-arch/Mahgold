'use strict';
// Stage 52: atomic shipment registration regression. Disposable PostgreSQL 13 only.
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
async function expectCode(promise, code, label) {
  try { await promise; } catch (e) { if (e.code === code) return; throw e; }
  throw new Error(label + ' did not fail with ' + code);
}
async function main() {
  const c = db(); await c.connect();
  const adminId=randomUUID(), orderId=randomUUID(), legacyOrderId=randomUUID();
  const rawSession=token(), sessionDigest=sha(rawSession), legacyStatusProof=sha(token());
  let sessionId;
  try {
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@shipment.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,verified_at,expires_at) VALUES($1,$2,'orders.status',now(),now()+interval '2 minutes')",
      [adminId,legacyStatusProof]
    );
    const session=await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour') RETURNING id",[adminId,sessionDigest,'c'.repeat(64)]); sessionId=session.rows[0].id;
    await c.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES " +
      "($1,'Shipment CI','+989121234581',1000,1000,'pending'),($2,'Legacy shipment CI','+989121234582',1000,1000,'pending')",
      [orderId,legacyOrderId]
    );
    // The production payment-disabled trigger intentionally blocks an
    // unpaid pending -> processing transition. These disposable fixtures
    // need the pre-shipment state, so bypass only that guard for this seed
    // statement and immediately restore it before exercising application APIs.
    await c.query('ALTER TABLE public.orders DISABLE TRIGGER mahgold_orders_payment_and_transition_guard');
    try {
      await c.query("UPDATE public.orders SET status='processing' WHERE id=ANY($1::uuid[])",[[orderId,legacyOrderId]]);
    } finally {
      await c.query('ALTER TABLE public.orders ENABLE TRIGGER mahgold_orders_payment_and_transition_guard');
    }
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const result=await c.query(
      'SELECT mahgold_private.admin_create_order_shipment($1,$2,$3::uuid,$4,$5,$6) AS data',
      [sessionDigest,null,orderId,'پست پیشتاز','TRK-TEST-2026','تست ارسال']
    );
    await c.query('RESET ROLE');
    const data=result.rows[0].data;
    if(data.status!=='shipped'||data.carrier!=='پست پیشتاز'||data.tracking_code!=='TRK-TEST-2026') throw new Error('shipment response fields mismatch');
    let q=await c.query('SELECT status FROM public.orders WHERE id=$1',[orderId]);
    if(q.rows[0].status!=='shipped') throw new Error('shipment did not atomically update order status');
    q=await c.query('SELECT carrier,tracking_code,note,created_by,session_id FROM mahgold_private.order_shipments WHERE order_id=$1',[orderId]);
    if(q.rowCount!==1||q.rows[0].tracking_code!=='TRK-TEST-2026'||q.rows[0].created_by!==adminId||q.rows[0].session_id!==sessionId) throw new Error('shipment record was not persisted correctly');
    await expectCode(c.query(
      'SELECT mahgold_private.admin_create_order_shipment($1,NULL,$2::uuid,$3,$4,$5)',
      [sessionDigest,orderId,'پست','TRK-SECOND','']
    ),'23514','shipment retry after order already shipped');
    // Direct processing-to-shipped status change remains blocked without a shipment.
    await expectCode(c.query(
      "SELECT mahgold_private.admin_update_order_status($1,$2,$3::uuid,'shipped','')",
      [sessionDigest,legacyStatusProof,legacyOrderId]
    ),'23514','legacy processing-to-shipped transition');
    // Runtime role receives function execution only, never direct shipment-table access.
    await c.query('SET ROLE mahgoldi_mahgold_api');
    let denied=false; try { await c.query('SELECT * FROM mahgold_private.order_shipments'); } catch(e) { denied=e.code==='42501'; }
    if(!denied) throw new Error('runtime role unexpectedly has direct shipment-table access');
    await c.query('RESET ROLE');
    console.log('PASS: atomic shipment record + order status; session-bound authorization; legacy bypass blocked; runtime table access denied');
  } finally {
    await c.query('RESET ROLE').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.order_shipments WHERE order_id=ANY($1::uuid[])',[[orderId,legacyOrderId]]).catch(()=>{});
    await c.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])',[[orderId,legacyOrderId]]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.end();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
