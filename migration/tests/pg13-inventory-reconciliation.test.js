'use strict';

// Stage 40: isolated PostgreSQL 13 reconciliation report and MFA-gated repair.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, createHash } = require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const client=()=>new Client({...cfg,ssl:false});
const digest=s=>createHash('sha256').update(s).digest('hex');

async function main(){
 const c=client(); await c.connect();
 const product=randomUUID(), terminalOrder=randomUUID(), expiredOrder=randomUUID();
 const admin=randomUUID(), sessionId=randomUUID(), proofId=randomUUID();
 const sessionToken='stage40-session-token', proofToken='stage40-step-up-token';
 const sd=digest(sessionToken), pd=digest(proofToken);
 try{
  await c.query('BEGIN');
  await c.query("INSERT INTO public.products(id,name,category,stock,price_toman) VALUES($1,'Stage40 reconciliation','انگشتر',6,1000)",[product]);
  await c.query("INSERT INTO public.orders(id,customer_name,customer_phone,status,subtotal_toman,total_toman) VALUES($1,'Stage40 terminal','+10000000001','pending',3000,3000),($2,'Stage40 expired','+10000000002','pending',2000,2000)",[terminalOrder,expiredOrder]);
  await c.query("UPDATE public.orders SET status='cancelled' WHERE id=$1",[terminalOrder]);
  await c.query('UPDATE public.products SET stock=stock-3 WHERE id=$1',[product]);
  await c.query("INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,created_at,expires_at) VALUES($1,$2,1,'reserved',now(),now()+interval '10 minutes'),($3,$2,2,'reserved',now()-interval '2 minutes',now()-interval '1 minute')",[terminalOrder,product,expiredOrder]);

  await c.query("INSERT INTO public.app_users(id,email,role,is_active) VALUES($1,'stage40-admin@example.invalid','admin',true)",[admin]);
  await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[admin]);
  await c.query("INSERT INTO mahgold_private.auth_sessions(id,user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,$4,now()+interval '1 hour')",[sessionId,admin,sd,digest('csrf')]);
  await c.query("INSERT INTO mahgold_private.admin_step_up(id,user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,$3,'inventory.reconcile',now()+interval '2 minutes')",[proofId,admin,pd]);
  await c.query('COMMIT');

  let q=await c.query("SELECT issue_code,recommended_action,count(*)::int AS n FROM mahgold_private.inventory_reconciliation_report GROUP BY issue_code,recommended_action ORDER BY issue_code");
  const codes=q.rows.map(x=>x.issue_code);
  if(!codes.includes('reserved_on_terminal_order')||!codes.includes('overdue_reservation')) throw new Error('report failed to identify terminal and overdue reservations');

  await c.query('SET ROLE mahgoldi_mahgold_api');
  q=await c.query('SELECT mahgold_private.admin_reconcile_inventory($1,NULL,false,50) AS result',[sd]);
  if(q.rows[0].result.applied!==false)throw new Error('dry-run unexpectedly applied changes');

  q=await c.query('SELECT mahgold_private.admin_reconcile_inventory($1,$2,true,50) AS result',[sd,pd]);
  if(q.rows[0].result.applied!==true)throw new Error('MFA-gated reconciliation did not apply');
  await c.query('RESET ROLE');

  q=await c.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[terminalOrder]);
  if(q.rows[0].status!=='released')throw new Error('terminal reservation was not released');
  q=await c.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[expiredOrder]);
  if(q.rows[0].status!=='expired')throw new Error('overdue reservation was not marked expired');
  q=await c.query('SELECT stock FROM public.products WHERE id=$1',[product]);
  if(q.rows[0].stock!==6)throw new Error('reconciliation did not restore exactly three reserved units');
  q=await c.query('SELECT count(*)::int AS n FROM mahgold_private.inventory_reconciliation_audit WHERE admin_user_id=$1 AND applied',[admin]);
  if(q.rows[0].n!==1)throw new Error('applied reconciliation was not audited');
  q=await c.query('SELECT count(*)::int AS n FROM mahgold_private.admin_step_up WHERE id=$1 AND consumed_at IS NOT NULL',[proofId]);
  if(q.rows[0].n!==1)throw new Error('step-up proof was not consumed exactly once');

  console.log('PASS: Stage40 report flags terminal/overdue reservations; dry-run is non-mutating; MFA-gated repair releases only worker-eligible reservations, restores stock once, consumes proof and writes audit');
 }finally{
  await c.query('RESET ROLE').catch(()=>{});
  await c.query('DELETE FROM mahgold_private.inventory_reconciliation_audit WHERE admin_user_id=$1',[admin]).catch(()=>{});
  await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[admin]).catch(()=>{});
  await c.query('DELETE FROM mahgold_private.auth_sessions WHERE user_id=$1',[admin]).catch(()=>{});
  await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[admin]).catch(()=>{});
  await c.query('DELETE FROM public.app_users WHERE id=$1',[admin]).catch(()=>{});
  await c.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])',[[terminalOrder,expiredOrder]]).catch(()=>{});
  await c.query('DELETE FROM public.products WHERE id=$1',[product]).catch(()=>{});
  await c.end();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
