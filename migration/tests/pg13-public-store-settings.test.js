'use strict';
// Stage 46C PostgreSQL 13 integration: public store name MFA, audit and least privilege.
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
  const adminId=randomUUID(),sessionDigest=sha(token()),proof=sha(token()),wrongScope=sha(token());
  let oldStoreName=null;
  try{
    const prior=await c.query('SELECT store_name FROM public.store_settings WHERE id=1');
    oldStoreName=prior.rowCount?prior.rows[0].store_name:null;
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[adminId,sessionDigest,'d'.repeat(64)]);
    await c.query("INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,'store_settings.public',now()+interval '1 hour'),($1,$3,'store_content.write',now()+interval '1 hour')",[adminId,proof,wrongScope]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const result=await c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,proof,'مه گلد تست']);
    if(result.rows[0].data.store_name!=='مه گلد تست')throw new Error('store name update mismatch');
    await expectCode(c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,proof,'مه گلد تکراری']),'42501','MFA proof replay');
    await expectCode(c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,wrongScope,'مه گلد دیگر']),'42501','wrong MFA scope');
    await expectCode(c.query('SELECT mahgold_private.admin_save_public_store_name($1,$2,$3) AS data',[sessionDigest,sha(token()),'<script>x</script>']),'22023','unsafe store name');
    let directDenied=false;
    try{await c.query("UPDATE public.store_settings SET store_name='forged' WHERE id=1");}
    catch(error){directDenied=error.code==='42501';}
    if(!directDenied)throw new Error('mahgoldi_mahgold_api unexpectedly has direct store_settings UPDATE');
    await c.query('RESET ROLE');
    const audit=await c.query('SELECT count(*)::int AS n FROM mahgold_private.store_settings_admin_audit WHERE admin_user_id=$1',[adminId]);
    if(audit.rows[0].n!==1)throw new Error('public store settings audit missing or unexpected');
    console.log('PASS: Stage 46C public store name update, scoped MFA/replay, unsafe input rejection, audit and direct DML denial');
  }finally{
    await c.query('RESET ROLE').catch(()=>{});
    if(oldStoreName===null) await c.query('DELETE FROM public.store_settings WHERE id=1').catch(()=>{});
    else await c.query('UPDATE public.store_settings SET store_name=$1 WHERE id=1',[oldStoreName]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.store_settings_admin_audit WHERE admin_user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
