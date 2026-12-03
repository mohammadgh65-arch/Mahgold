'use strict';
// Stage 45C PostgreSQL 13 integration: private media audit and least privilege.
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
  const adminId=randomUUID(),sessionDigest=sha(token()),objectKey=randomUUID()+'.webp';
  try{
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[adminId,sessionDigest,'c'.repeat(64)]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const saved=await c.query(
      'SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6) AS data',
      [sessionDigest,objectKey,'image/webp',320,240,12345]
    );
    if(saved.rows[0].data.key!==objectKey||saved.rows[0].data.bytes!==12345)throw new Error('media audit result mismatch');
    await expectCode(c.query(
      'SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)',
      [sha(token()),randomUUID()+'.png','image/png',10,10,100]
    ),'28000','invalid session');
    await expectCode(c.query(
      'SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6)',
      [sessionDigest,randomUUID()+'.svg','image/svg+xml',10,10,100]
    ),'22023','unsupported media type');
    let directDenied=false;
    try{await c.query("INSERT INTO mahgold_private.media_upload_audit(admin_user_id,object_key,mime_type,width,height,byte_size) VALUES($1,$2,'image/png',10,10,100)",[adminId,randomUUID()+'.png']);}
    catch(error){directDenied=error.code==='42501';}
    if(!directDenied)throw new Error('mahgoldi_mahgold_api unexpectedly has direct media audit INSERT');
    await c.query('RESET ROLE');
    const audit=await c.query('SELECT count(*)::int AS n FROM mahgold_private.media_upload_audit WHERE admin_user_id=$1',[adminId]);
    if(audit.rows[0].n!==1)throw new Error('media audit row missing or unexpected');
    console.log('PASS: Stage 45C media upload audit, session validation, metadata constraints and direct DML denial');
  }finally{
    await c.query('RESET ROLE').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.media_upload_audit WHERE admin_user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
