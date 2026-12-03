'use strict';
const {Client}=require('../api-v2/node_modules/pg');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString)throw new Error('PostgreSQL connection variables required');
const db=()=>new Client({...cfg,ssl:false}),sha=v=>createHash('sha256').update(v).digest('hex'),token=()=>randomBytes(32).toString('base64url');
async function expectCode(p,code){let ok=false;try{await p;}catch(e){ok=e.code===code;if(!ok)throw e;}if(!ok)throw new Error('expected SQLSTATE '+code);}
async function main(){const c=db();await c.connect();const admin=randomUUID(),customer=randomUUID(),a=randomUUID(),b=randomUUID(),arch=randomUUID(),session=sha(token());
try{
await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin'),($3,$4,'customer')",[admin,admin+'@example.test',customer,customer+'@example.test']);
await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[admin]);
await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[admin,session,'a'.repeat(64)]);
await c.query("INSERT INTO public.orders(id,customer_name,customer_phone,shipping_address,customer_note,status,subtotal_toman,total_toman,created_at) VALUES($1,'Queue A','+989111111111','Address A','Note A','pending',1000,1000,now()-interval '1 minute'),($2,'Queue B','+989122222222','Address B','','pending',2000,2000,now()-interval '2 minutes'),($3,'Archived','+989133333333','Hidden','','pending',3000,3000,now()-interval '3 minutes')",[a,b,arch]);
await c.query('UPDATE public.orders SET archived_at=now() WHERE id=$1',[arch]);
await c.query("UPDATE public.orders SET status='awaiting_payment' WHERE id=$1",[b]);
await c.query("INSERT INTO public.order_items(order_id,product_name,category,weight_grams,karat,quantity,unit_price_toman,line_total_toman) VALUES($1,'Ring','انگشتر',1.25,18,2,500,1000)",[a]);
await c.query('SET ROLE mahgoldi_mahgold_api');
const p1=await c.query('SELECT mahgold_private.admin_list_orders($1,1,NULL,NULL,NULL) AS result_data',[session]);
const page=p1.rows[0].result_data;if(page.items.length!==1||page.items[0].id!==a||!page.has_more||page.items[0].items.length!==1)throw Error('page, archive exclusion, or line-item projection failed');
const p2=await c.query('SELECT mahgold_private.admin_list_orders($1,1,NULL,$2::timestamptz,$3::uuid) AS result_data',[session,page.items[0].created_at,a]);
if(p2.rows[0].result_data.items.length!==1||p2.rows[0].result_data.items[0].id!==b||p2.rows[0].result_data.has_more)throw Error('stable cursor pagination failed');
const filtered=await c.query("SELECT mahgold_private.admin_list_orders($1,10,'awaiting_payment',NULL,NULL) AS result_data",[session]);
await expectCode(c.query("SELECT mahgold_private.admin_list_orders($1,10,'bad',NULL,NULL)",[session]),'22023');
await expectCode(c.query('SELECT mahgold_private.admin_list_orders($1,10,NULL,NULL,NULL)',[sha(token())]),'28000');
let denied=false;try{await c.query('SELECT * FROM public.orders LIMIT 1');}catch(e){denied=e.code==='42501';}
await c.query('RESET ROLE');
if(filtered.rows[0].result_data.items.length!==1||filtered.rows[0].result_data.items[0].id!==b||!denied)throw Error('status filter or direct table denial failed');
console.log('PASS: Stage 47 admin order queue; session validation, least-privilege projection, nested items, archive exclusion, filter and cursor pagination');
}finally{await c.query('RESET ROLE').catch(()=>{});await c.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])',[[a,b,arch]]);await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[session]);await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[admin]);await c.query('DELETE FROM public.app_users WHERE id=ANY($1::uuid[])',[[admin,customer]]);await c.end();}}
main().catch(e=>{console.error(e);process.exitCode=1;});
