'use strict';

// Stage 20: customer ownership isolation for durable idempotency responses.
// Disposable PostgreSQL contract only; no HTTP/API implementation is implied.
const {Client}=require('../api-v2/node_modules/pg');
const {randomUUID}=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const client=()=>new Client({...cfg,ssl:false});

async function ownedReplay(c,customerId,key){
  // The caller must be authenticated and customerId must come from the verified session,
  // never from a request-body field.
  const r=await c.query(
    'SELECT id,idempotency_fingerprint,idempotency_response FROM public.orders WHERE idempotency_key=$1 AND customer_id=$2',
    [key,customerId]
  );
  return r.rowCount===1?{kind:'replay',id:r.rows[0].id,response:r.rows[0].idempotency_response,fingerprint:r.rows[0].idempotency_fingerprint}:{kind:'not_found'};
}

async function main(){
 const a=client(),b=client();await Promise.all([a.connect(),b.connect()]);
 const customerA=randomUUID(),customerB=randomUUID(),key=randomUUID(),guestKey=randomUUID();
 const orderB=randomUUID(),guestOrder=randomUUID();
 try{
  await a.query("INSERT INTO public.app_users(id,phone,full_name) VALUES($1,$2,'Customer A'),($3,$4,'Customer B')",
    [customerA,'+491700000001',customerB,'+491700000002']);
  const privateResponse={order_id:orderB,status:'pending',private_marker:'CUSTOMER_B_SECRET'};
  await b.query(`INSERT INTO public.orders
    (id,customer_id,customer_name,customer_phone,subtotal_toman,total_toman,status,idempotency_key,idempotency_fingerprint,idempotency_response)
    VALUES($1,$2,'Customer B','+491700000002',1000,1000,'pending',$3,'sha256:customer-b',$4::jsonb)`,
    [orderB,customerB,key,JSON.stringify(privateResponse)]);
  const own=await ownedReplay(b,customerB,key);
  if(own.kind!=='replay'||own.id!==orderB||own.response?.private_marker!=='CUSTOMER_B_SECRET')
    throw new Error('owner must be able to replay their own durable response');
  const cross=await ownedReplay(a,customerA,key);
  if(cross.kind!=='not_found'||cross.id||cross.response)
    throw new Error('Customer A received Customer B order data through idempotency replay');

  // A colliding key claim by another authenticated customer must fail closed and
  // the follow-up owner-scoped lookup must not disclose whether/whose order exists.
  await a.query('BEGIN');
  const claim=await a.query(`INSERT INTO public.orders
    (id,customer_id,customer_name,customer_phone,subtotal_toman,total_toman,status,idempotency_key,idempotency_fingerprint)
    VALUES($1,$2,'Customer A','+491700000001',1000,1000,'pending',$3,'sha256:customer-a')
    ON CONFLICT(idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id`,[randomUUID(),customerA,key]);
  if(claim.rowCount!==0)throw new Error('global idempotency key collision unexpectedly created a second order');
  const scoped=await a.query('SELECT id,idempotency_response FROM public.orders WHERE idempotency_key=$1 AND customer_id=$2',[key,customerA]);
  await a.query('ROLLBACK');
  if(scoped.rowCount!==0)throw new Error('collision lookup leaked another customer record');

  // A guest order (NULL customer_id) is not visible to an authenticated customer's lookup.
  await b.query(`INSERT INTO public.orders
    (id,customer_name,customer_phone,subtotal_toman,total_toman,status,idempotency_key,idempotency_fingerprint,idempotency_response)
    VALUES($1,'Guest','+491700000099',1000,1000,'pending',$2,'sha256:guest',$3::jsonb)`,
    [guestOrder,guestKey,JSON.stringify({order_id:guestOrder,status:'pending'})]);
  const guestLeak=await a.query('SELECT id,idempotency_response FROM public.orders WHERE idempotency_key=$1 AND customer_id=$2',[guestKey,customerA]);
  if(guestLeak.rowCount!==0)throw new Error('authenticated customer lookup exposed guest order');

  console.log('PASS: owner-only replay, cross-customer isolation, collision fail-closed, authenticated-vs-guest separation');
 }finally{
  await a.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])',[[orderB,guestOrder]]).catch(()=>{});
  await a.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])',[[customerA,customerB]]).catch(()=>{});
  await Promise.all([a.end(),b.end()]);
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
