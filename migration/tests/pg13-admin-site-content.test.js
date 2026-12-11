'use strict';
// Stage 46A PostgreSQL 13 integration: session-authenticated site content, audit and least privilege.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID,randomBytes,createHash }=require('node:crypto');
const cs=process.env.PG_TEST_URL||process.env.DATABASE_URL;
const cfg=cs?{connectionString:cs}:{host:process.env.PGHOST,port:Number(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE};
if(!cfg.host&&!cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db=()=>new Client({...cfg,ssl:false});
const sha=value=>createHash('sha256').update(value).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
async function expectCode(promise,code,label){
  let caught=false; try{await promise;}catch(error){caught=error.code===code;if(!caught)throw error;}
  if(!caught)throw new Error(label+' did not fail with '+code);
}
async function save(c,sessionDigest,proofDigest,content){
  return c.query('SELECT mahgold_private.admin_save_site_content($1,$2,$3::jsonb) AS data',[sessionDigest,proofDigest,JSON.stringify(content)]);
}
async function main(){
  const c=db(); await c.connect();
  const adminId=randomUUID(),sessionDigest=sha(token());
  const proof=sha(token()),replayProof=sha(token()),wrongScopeProof=sha(token());
  const content={hero:{title:'مه گلد',subtitle:'زیورآلات'},slides:[{image:'/media/hero.webp',alt:'gold'}]};
  try{
    await c.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",[adminId,adminId+'@example.test']);
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)',[adminId]);
    await c.query("INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",[adminId,sessionDigest,'b'.repeat(64)]);
    await c.query("INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) VALUES($1,$2,'store_content.write',now()+interval '1 hour'),($1,$3,'store_content.write',now()+interval '1 hour'),($1,$4,'category.catalog',now()+interval '1 hour')",[adminId,proof,replayProof,wrongScopeProof]);

    const proofCheck=await c.query("SELECT count(*)::int AS n FROM mahgold_private.admin_step_up WHERE user_id=$1 AND proof_digest=$2 AND action_scope='store_content.write' AND consumed_at IS NULL AND expires_at>now()",[adminId,proof]);
    if(proofCheck.rows[0].n!==1) throw new Error('test fixture MFA proof was not inserted correctly');
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const result=await save(c,sessionDigest,proof,content);
    await c.query('RESET ROLE');
    if(result.rows[0].data.updated!==true) throw new Error('content save result mismatch');
    const sessionOnlyContent={...content,hero:{...content.hero,subtitle:'ویرایش در نشست معتبر'}};
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const sessionOnly=await save(c,sessionDigest,null,sessionOnlyContent);
    await c.query('RESET ROLE');
    if(sessionOnly.rows[0].data.updated!==true) throw new Error('session-only site content save failed');
    await expectCode(save(c,sessionDigest,proof,content),'42501','MFA proof replay');
    await expectCode(save(c,sha(token()),sha(token()),content),'28000','invalid session');
    await expectCode(save(c,sessionDigest,replayProof,{x:'<script>alert(1)</script>'}),'22023','HTML payload');
    await expectCode(save(c,sessionDigest,replayProof,{x:'javascript:alert(1)'}),'22023','javascript URL');

    const stored=await c.query('SELECT content,updated_by FROM public.site_content WHERE id=1');
    if(stored.rowCount!==1||stored.rows[0].content.hero?.subtitle!==sessionOnlyContent.hero.subtitle||stored.rows[0].content.slides?.[0]?.image!==content.slides[0].image||stored.rows[0].updated_by!==adminId) throw new Error('site content persistence mismatch');
    const audit=await c.query('SELECT count(*)::int AS n FROM mahgold_private.site_content_admin_audit WHERE admin_user_id=$1',[adminId]);
    if(audit.rows[0].n!==2) throw new Error('site content audit missing session-only write');
    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directDenied=false; try{await c.query("UPDATE public.site_content SET content='{}'::jsonb WHERE id=1");}catch(error){directDenied=error.code==='42501';}
    if(!directDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct site_content UPDATE');
    await c.query('RESET ROLE');
    console.log('PASS: Stage 46A public content storage, session-only write, optional legacy proof replay, session validation, unsafe HTML/script rejection, audit and direct DML denial');
  }finally{
    await c.query('RESET ROLE').catch(()=>{});
    await c.query('DELETE FROM mahgold_private.site_content_admin_audit WHERE admin_user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.site_content WHERE id=1 AND updated_by=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1',[sessionDigest]).catch(()=>{});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1',[adminId]).catch(()=>{});
    await c.query('DELETE FROM public.app_users WHERE id=$1',[adminId]).catch(()=>{});
    await c.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
