'use strict';

// Disposable PostgreSQL 13 two-session test: canonical product lock ordering.
const {Client}=require('../api-v2/node_modules/pg');
const {randomUUID}=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const client=()=>new Client({...cfg,ssl:false});
async function reserveBasket(c,orderId,productIds){
 await c.query('BEGIN');
 try{
  // Regardless of cart/input order, every transaction locks products by UUID ascending.
  const ids=[...productIds].sort((a,b)=>a.localeCompare(b));
  for(const id of ids){
   const u=await c.query('UPDATE public.products SET stock=stock-1 WHERE id=$1 AND is_active=true AND stock>=1 RETURNING id',[id]);
   if(u.rowCount!==1)throw new Error('insufficient stock for '+id);
   await c.query("INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status) VALUES($1,$2,1,'reserved')",[orderId,id]);
  }
  await c.query('COMMIT');return true;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
}
async function main(){
 const a=client(),b=client();await Promise.all([a.connect(),b.connect()]);
 const p1=randomUUID(),p2=randomUUID(),o1=randomUUID(),o2=randomUUID();
 try{
  await a.query('BEGIN');
  await a.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Basket A','انگشتر',2,1000),($2,'Basket B','انگشتر',2,1000)",[p1,p2]);
  await a.query("INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,total_toman) VALUES($1,'CI basket A','+10000000000',2000,2000),($2,'CI basket B','+10000000001',2000,2000)",[o1,o2]);
  await a.query('COMMIT');
  let ready=0,open;const gate=new Promise(r=>open=r);
  const launch=async(c,order,ids)=>{if(++ready===2)open();await gate;return reserveBasket(c,order,ids);};
  // Inputs are deliberately opposite; implementation must normalize lock order.
  const results=await Promise.all([launch(a,o1,[p1,p2]),launch(b,o2,[p2,p1])]);
  if(results.some(x=>x!==true))throw new Error('both basket transactions should complete');
  const state=await a.query('SELECT id,stock FROM products WHERE id=ANY($1::uuid[]) ORDER BY id',[ [p1,p2] ]);
  if(state.rows.length!==2||state.rows.some(x=>x.stock!==0))throw new Error('unexpected product stock after basket races: '+JSON.stringify(state.rows));
  const counts=await a.query('SELECT product_id,count(*)::int AS n,sum(quantity)::int AS qty FROM inventory_reservations WHERE product_id=ANY($1::uuid[]) AND status=\'reserved\' GROUP BY product_id',[ [p1,p2] ]);
  if(counts.rows.length!==2||counts.rows.some(x=>x.n!==2||x.qty!==2))throw new Error('reservation accounting mismatch: '+JSON.stringify(counts.rows));
  console.log('PASS: opposite-input two-session basket transactions use deterministic UUID lock order without deadlock');
 }finally{
  await a.query('DELETE FROM inventory_reservations WHERE product_id=ANY($1::uuid[])',[[p1,p2]]).catch(()=>{});
  await a.query('DELETE FROM orders WHERE id=ANY($1::uuid[])',[[o1,o2]]).catch(()=>{});
  await a.query('DELETE FROM products WHERE id=ANY($1::uuid[])',[[p1,p2]]).catch(()=>{});
  await Promise.all([a.end(),b.end()]);
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
