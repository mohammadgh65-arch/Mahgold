'use strict';

// Disposable PostgreSQL 13 two-session reservation lifecycle contract tests.
// These exercise transaction patterns only; no lifecycle API/function is implemented.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID } = require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const client=()=>new Client({...cfg,ssl:false});

async function release(c,id,expiredOnly=false){
 await c.query('BEGIN');
 try{
  const q=await c.query(`UPDATE public.inventory_reservations SET status='released'
    WHERE id=$1 AND status='reserved' ${expiredOnly?'AND expires_at<=now()':''} RETURNING product_id,quantity`,[id]);
  if(q.rowCount===1){
   await c.query('UPDATE public.products SET stock=stock+$2 WHERE id=$1',[q.rows[0].product_id,q.rows[0].quantity]);
   await c.query('COMMIT');return true;
  }
  await c.query('COMMIT');return false;
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
}
async function consume(c,id){
 const q=await c.query("UPDATE public.inventory_reservations SET status='consumed' WHERE id=$1 AND status='reserved' RETURNING id",[id]);
 return q.rowCount===1;
}
async function gatePair(fn1,fn2){
 let n=0,open;const gate=new Promise(r=>open=r);
 const wrap=async fn=>{if(++n===2)open();await gate;return fn();};
 return Promise.all([wrap(fn1),wrap(fn2)]);
}
async function main(){
 const a=client(),b=client();await Promise.all([a.connect(),b.connect()]);
 const product=randomUUID(),order=randomUUID(),order2=randomUUID(),res1=randomUUID(),res2=randomUUID();
 try{
  await a.query('BEGIN');
  await a.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Lifecycle fixture','انگشتر',8,1000)",[product]);
  await a.query("INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,total_toman) VALUES($1,'CI lifecycle','+10000000000',1000,1000)",[order]);
  // Reservation already reduced available stock, as the schema's current accounting model assumes.
  await a.query('UPDATE products SET stock=stock-3 WHERE id=$1',[product]);
  await a.query("INSERT INTO inventory_reservations(id,order_id,product_id,quantity,status,expires_at) VALUES($1,$2,$3,3,'reserved',now()+interval '10 minutes')",[res1,order,product]);
  // The schema requires expires_at > created_at on INSERT; age it after creation for the expiry-worker fixture.
  await a.query("UPDATE inventory_reservations SET created_at=now()-interval '2 minutes', expires_at=now()-interval '1 minute' WHERE id=$1",[res1]);
  await a.query('COMMIT');

  const released=await gatePair(()=>release(a,res1,true),()=>release(b,res1,true));
  if(released.filter(Boolean).length!==1)throw new Error('duplicate expiry release must restore stock exactly once');
  let s=await a.query('SELECT stock FROM products WHERE id=$1',[product]);
  if(s.rows[0].stock!==8)throw new Error('expired release did not restore expected stock=8');

  // Use a distinct order for the second reservation: schema uniqueness is one reservation per order/product.
  // Reserve 2 units, then race release against consume. Exactly one state transition may win.
  await a.query('BEGIN');
  await a.query("INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,total_toman) VALUES($1,'CI lifecycle race','+10000000001',2000,2000)",[order2]);
  await a.query('UPDATE products SET stock=stock-2 WHERE id=$1',[product]);
  await a.query("INSERT INTO inventory_reservations(id,order_id,product_id,quantity,status,expires_at) VALUES($1,$2,$3,2,'reserved',now()+interval '10 minutes')",[res2,order2,product]);
  await a.query('COMMIT');
  const race=await gatePair(()=>release(a,res2,false),()=>consume(b,res2));
  if(race.filter(Boolean).length!==1)throw new Error('release-vs-consume must have exactly one winner');
  const row=await a.query('SELECT status FROM inventory_reservations WHERE id=$1',[res2]);
  s=await a.query('SELECT stock FROM products WHERE id=$1',[product]);
  if(row.rows[0].status==='released'&&s.rows[0].stock!==8)throw new Error('release winner must restore stock');
  if(row.rows[0].status==='consumed'&&s.rows[0].stock!==6)throw new Error('consume winner must not restore stock');
  if(!['released','consumed'].includes(row.rows[0].status))throw new Error('invalid terminal reservation state');
  console.log('PASS: expiry release exactly once; release/consume race has one terminal winner and correct stock accounting');
 }finally{
  await a.query('DELETE FROM inventory_reservations WHERE product_id=$1',[product]).catch(()=>{});
  await a.query('DELETE FROM orders WHERE id=ANY($1::uuid[])',[[order,order2]]).catch(()=>{});
  await a.query('DELETE FROM products WHERE id=$1',[product]).catch(()=>{});
  await Promise.all([a.end(),b.end()]);
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
