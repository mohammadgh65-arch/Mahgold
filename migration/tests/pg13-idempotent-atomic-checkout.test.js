'use strict';

// Stage 19: disposable PostgreSQL integration contract for idempotency + atomic order writes.
// This is a SQL contract test, not an HTTP/API implementation.
const {Client}=require('../api-v2/node_modules/pg');
const {randomUUID}=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const client=()=>new Client({...cfg,ssl:false});

async function checkout(c,{key,fingerprint,productId,quantity=2,forceFailure=false}){
 await c.query('BEGIN');
 try{
  const id=randomUUID();
  const claim=await c.query(`INSERT INTO public.orders
   (id,customer_name,customer_phone,subtotal_toman,total_toman,status,idempotency_key,idempotency_fingerprint)
   VALUES($1,'CI integrated idempotency','+10000000000',2000,2000,'pending',$2,$3)
   ON CONFLICT(idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING RETURNING id`,
   [id,key,fingerprint]);
  if(claim.rowCount===0){
   const prior=await c.query('SELECT id,idempotency_fingerprint,idempotency_response FROM public.orders WHERE idempotency_key=$1',[key]);
   if(prior.rowCount!==1)throw new Error('idempotency conflict row missing');
   await c.query('ROLLBACK');
   if(prior.rows[0].idempotency_fingerprint!==fingerprint)return {kind:'conflict'};
   return {kind:'replay',id:prior.rows[0].id,response:prior.rows[0].idempotency_response};
  }
  const p=await c.query('SELECT id,name,category,weight_grams,karat,price_toman,pricing_mode FROM public.products WHERE id=$1 AND is_active=true FOR UPDATE',[productId]);
  if(p.rowCount!==1)throw new Error('product unavailable');
  const unit=Number(p.rows[0].price_toman),line=unit*quantity;
  if(!Number.isSafeInteger(unit)||!Number.isSafeInteger(line))throw new Error('unsafe money value');
  const stock=await c.query('UPDATE public.products SET stock=stock-$2 WHERE id=$1 AND stock >= $2 RETURNING id',[productId,quantity]);
  if(stock.rowCount!==1)throw new Error('insufficient stock');
  await c.query(`INSERT INTO public.order_items(order_id,product_id,product_name,category,weight_grams,karat,quantity,unit_price_toman,line_total_toman,pricing_mode)
   VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
   [id,productId,p.rows[0].name,p.rows[0].category,p.rows[0].weight_grams,p.rows[0].karat,quantity,unit,forceFailure?line+1:line,p.rows[0].pricing_mode]);
  await c.query(`INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,expires_at)
   VALUES($1,$2,$3,'reserved',now()+interval '15 minutes')`,[id,productId,quantity]);
  const response={order_id:id,status:'pending'};
  await c.query('UPDATE public.orders SET idempotency_response=$2::jsonb WHERE id=$1',[id,JSON.stringify(response)]);
  await c.query('COMMIT');
  return {kind:'created',id,response};
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
}

async function main(){
 const a=client(),b=client();await Promise.all([a.connect(),b.connect()]);
 const productId=randomUUID(),key=randomUUID(),badKey=randomUUID(),fingerprint='sha256:canonical-checkout-v1';
 try{
  await a.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Integrated fixture','انگشتر',5,1000)",[productId]);
  let ready=0,open;const gate=new Promise(r=>open=r);
  const launch=c=>{if(++ready===2)open();return gate.then(()=>checkout(c,{key,fingerprint,productId}));};
  const [x,y]=await Promise.all([launch(a),launch(b)]);
  if(!([x.kind,y.kind].includes('created')&&[x.kind,y.kind].includes('replay')))throw new Error('same-key concurrent checkout must create once and replay once: '+JSON.stringify([x,y]));
  const created=x.kind==='created'?x:y, replay=x.kind==='replay'?x:y;
  if(created.id!==replay.id||replay.response?.order_id!==created.id)throw new Error('replay did not return durable order result');
  let q=await a.query('SELECT stock FROM products WHERE id=$1',[productId]);
  if(q.rows[0].stock!==3)throw new Error('concurrent replay reserved inventory more than once');
  for(const table of ['orders','order_items','inventory_reservations','order_status_events']){
   const keyColumn=table==='orders'?'id':'order_id';
   const n=await a.query(`SELECT count(*)::int AS n FROM public.${table} WHERE ${keyColumn}=$1`,[created.id]);
   if(n.rows[0].n!==(table==='orders'||table==='order_items'||table==='inventory_reservations'||table==='order_status_events'?1:0))throw new Error('unexpected integrated row count in '+table+': '+n.rows[0].n);
  }
  const conflict=await checkout(b,{key,fingerprint:'sha256:different-intent',productId});
  if(conflict.kind!=='conflict')throw new Error('changed payload must conflict');
  // A failure after stock decrement and order claim must roll back key, order, item and stock.
  let failed=false;
  try{await checkout(a,{key:badKey,fingerprint,productId,forceFailure:true});}catch(e){failed=e.code==='23514';if(!failed)throw e;}
  if(!failed)throw new Error('forced item constraint failure did not occur');
  q=await a.query('SELECT stock FROM products WHERE id=$1',[productId]);
  if(q.rows[0].stock!==3)throw new Error('failed integrated checkout did not roll back stock');
  const absent=await a.query('SELECT count(*)::int AS n FROM orders WHERE idempotency_key=$1',[badKey]);
  if(absent.rows[0].n!==0)throw new Error('failed transaction retained idempotency claim');
  console.log('PASS: atomic idempotent checkout, concurrent replay, payload conflict, exactly-once reservation, rollback');
 }finally{
  await a.query('DELETE FROM inventory_reservations WHERE product_id=$1',[productId]).catch(()=>{});
  await a.query('DELETE FROM orders WHERE idempotency_key=ANY($1::uuid[])',[[key,badKey]]).catch(()=>{});
  await a.query('DELETE FROM products WHERE id=$1',[productId]).catch(()=>{});
  await Promise.all([a.end(),b.end()]);
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
