'use strict';
// Stage 46CR PostgreSQL 13 integration: session-only public store name, audit and least privilege.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID,randomBytes,createHash }=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db=()=>new Client({...cfg,ssl:false});
const sha=value=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
async function expectCode(promise,code,label){
  let caught=false;try{await promise;}catch(error){caught=error.code===code;if(!caught)throw error;}
  if(!caught)throw new Error(label+' did not fail with '+code);
}
async function main(){
  const c=db();await c.connect();
  const adminId=randomUUID(),sessionDigest=sha(token());
  let oldStoreName=null;
  try{
    const prior=await c.query('SELECT store_name FROM public.store_settings WHERE id=1');
    oldStoreName=prior.rowCount?prior.rows[0].store_name:null;
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[adminId,sessionDigest,'d'.repeat(64)]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const result=await c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,null,'مه گلد تست']);
    if(result.rows[0].data.store_name!=='مه گلد تست')throw new Error('store name update mismatch');
    const second=await c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,null,'مه گلد تغییر دوم']);
    if(second.rows[0].data.store_name!=='مه گلد تغییر دوم')throw new Error('second session-only update failed');
    await expectCode(c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,null,'<script>x</script>']),'22023','unsafe store name');
    let directDenied=false;
    try{await c.query("UPDATE public.store_settings SET store_name='forged' WHERE id=1");}
    catch(error){directDenied=error.code==='42501';}
    if(!directDenied)throw new Error('mahgoldi_mahgold_api unexpectedly has direct store_settings UPDATE');
    await c.query('RESET ROLE');
    const audit=await c.query('SELECT count(*)::int AS n, count(session_id)::int AS sessions FROM mahgold_private.store_settings_admin_audit WHERE admin_user_id=$1',[adminId]);
    if(audit.rows[0].n!==2||audit.rows[0].sessions!==2)throw new Error('public store settings session audit missing or unexpected');
    console.log('PASS: Stage 46CR repeated session-only public store name updates, unsafe input rejection, session-linked audit and direct DML denial');
  }finally{
    await c.query('RESET ROLE').catch(()=>{});
    if(oldStoreName===null) await c.query('DELETE FROM public.store_settings WHERE id=1').catch(()=>{});
    else await c.query('UPDATE public.store_settings SET store_name=$1 WHERE id=1',[oldStoreName]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.store_settings_admin_audit WHERE admin_user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
