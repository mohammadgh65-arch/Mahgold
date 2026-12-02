'use strict';

// Disposable PostgreSQL 13 integration contract: atomic order + immutable item snapshot.
const {Client}=require('../api-v2/node_modules/pg');
const {randomUUID}=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const c=new Client({...cfg,ssl:false});
async function createOrder({productId,orderId,failAfterReservation=false}){
 await c.query('BEGIN');
 try{
  const p=await c.query('SELECT id,name,category,weight_grams,karat,price_toman,pricing_mode FROM products WHERE id=$1 AND is_active=true FOR UPDATE',[productId]);
  if(p.rowCount!==1)throw new Error('product unavailable');
  const product=p.rows[0],qty=2,unit=Number(product.price_toman),line=unit*qty;
  if(!Number.isSafeInteger(unit)||!Number.isSafeInteger(line))throw new Error('unsafe integer fixture');
  const stock=await c.query('UPDATE products SET stock=stock-$2 WHERE id=$1 AND stock >= $2 RETURNING stock',[productId,qty]);
  if(stock.rowCount!==1)throw new Error('insufficient stock');
  await c.query(`INSERT INTO orders(id,customer_name,customer_phone,subtotal_toman,shipping_toman,total_toman,status)
    VALUES($1,'Atomic CI','+10000000000',$2,0,$2,'pending')`,[orderId,line]);
  await c.query(`INSERT INTO order_items(order_id,product_id,product_name,category,weight_grams,karat,quantity,unit_price_toman,line_total_toman,pricing_mode)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [orderId,productId,product.name,product.category,product.weight_grams,product.karat,qty,unit,failAfterReservation?line+1:line,product.pricing_mode]);
  await c.query(`INSERT INTO inventory_reservations(order_id,product_id,quantity,status,expires_at)
    VALUES($1,$2,$3,'reserved',now()+interval '15 minutes')`,[orderId,productId,qty]);
  await c.query('COMMIT');
 }catch(e){await c.query('ROLLBACK').catch(()=>{});throw e;}
}
async function main(){
 await c.connect();const productId=randomUUID(),goodOrder=randomUUID(),badOrder=randomUUID();
 try{
  await c.query("INSERT INTO products(id,name,category,stock,price_toman) VALUES($1,'Snapshot Original','انگشتر',5,1250)",[productId]);
  // Successful atomic path.
  await createOrder({productId,orderId:goodOrder});
  let q=await c.query('SELECT stock,name,price_toman FROM products WHERE id=$1',[productId]);
  if(q.rows[0].stock!==3)throw new Error('successful order did not reserve stock');
  q=await c.query('SELECT product_name,unit_price_toman,line_total_toman,quantity FROM order_items WHERE order_id=$1',[goodOrder]);
  if(q.rowCount!==1||q.rows[0].product_name!=='Snapshot Original'||Number(q.rows[0].unit_price_toman)!==1250||Number(q.rows[0].line_total_toman)!==2500)throw new Error('order item snapshot incorrect');
  const events=await c.query("SELECT status FROM order_status_events WHERE order_id=$1 ORDER BY created_at",[goodOrder]);
  if(events.rowCount!==1||events.rows[0].status!=='pending')throw new Error('initial status event missing');
  // Mutating catalog later must not rewrite historical snapshot.
  await c.query("UPDATE products SET name='Catalog Renamed',price_toman=9900 WHERE id=$1",[productId]);
  q=await c.query('SELECT product_name,unit_price_toman FROM order_items WHERE order_id=$1',[goodOrder]);
  if(q.rows[0].product_name!=='Snapshot Original'||Number(q.rows[0].unit_price_toman)!==1250)throw new Error('historical item snapshot changed after catalog edit');

  // Force a constraint failure after order + stock decrement, then verify all writes roll back.
  let failed=false;
  try{await createOrder({productId,orderId:badOrder,failAfterReservation:true});}catch(e){failed=true;if(e.code!=='23514')throw e;}
  if(!failed)throw new Error('invalid item line math did not fail');
  q=await c.query('SELECT stock FROM products WHERE id=$1',[productId]);
  if(q.rows[0].stock!==3)throw new Error('failed order transaction did not restore stock');
  for(const table of ['orders','order_items','inventory_reservations','order_status_events']){
   const key=table==='orders'?'id':'order_id';
   const n=await c.query(`SELECT count(*)::int AS n FROM public.${table} WHERE ${key}=$1`,[badOrder]);
   if(n.rows[0].n!==0)throw new Error('failed transaction left rows in '+table);
  }
  console.log('PASS: atomic order+item+reservation+status event; rollback on line constraint; immutable item snapshot');
 }finally{
  await c.query('DELETE FROM inventory_reservations WHERE order_id=ANY($1::uuid[])',[[goodOrder,badOrder]]).catch(()=>{});
  await c.query('DELETE FROM orders WHERE id=ANY($1::uuid[])',[[goodOrder,badOrder]]).catch(()=>{});
  await c.query('DELETE FROM products WHERE id=$1',[productId]).catch(()=>{});
  await c.end();
 }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
