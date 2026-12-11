'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAdminBusinessRouter, validateSiteContent, digest } = require('./admin-business');
const { createCatalogRouter } = require('./catalog');

const SECRET='site-content-csrf-secret-for-ci-only-123456';
const RAW='opaque-site-content-admin-session';
const PROOF=crypto.randomBytes(32).toString('base64url');
const CSRF='site-content-csrf';
const csrfDigest=crypto.createHmac('sha256',SECRET).update('csrf:'+CSRF).digest('hex');
async function serve(pool,t) {
  const app=express(); app.use(express.json());
  app.use('/api',createAdminBusinessRouter({pool,rateHmacSecret:SECRET}));
  app.use('/api',createCatalogRouter({pool}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
}
function session() { return {rowCount:1,rows:[{session_id:'s1',user_id:'u1',csrf_digest:csrfDigest,expires_at:new Date(Date.now()+60000),email:'admin@example.test',role:'admin'}]}; }

test('site content validator accepts bounded plain JSON objects',()=>{
  assert.equal(validateSiteContent({hero:{title:'مه گلد',subtitle:'زیورآلات'},slides:[{image:'/media/a.webp',alt:'gold'}]}),true);
  assert.equal(validateSiteContent([]),false);
  assert.equal(validateSiteContent({x:'<script>alert(1)</script>'}),false);
  assert.equal(validateSiteContent({x:'javascript:alert(1)'}),false);

  assert.equal(validateSiteContent({hero:{image:'//attacker.example/image.png'}}),false);
  assert.equal(validateSiteContent({hero:{image:'http://attacker.example/image.png'}}),false);
  assert.equal(validateSiteContent({hero:{image:'https://user:pass@example.com/image.png'}}),false);
  assert.equal(validateSiteContent({hero:{image:'/media/../private.png'}}),false);
  assert.equal(validateSiteContent({hero:{image:'/media/550e8400-e29b-41d4-a716-446655440000.webp'}}),true);
  assert.equal(validateSiteContent({hero:{href:'https://mah-gold.ir/contact'}}),true);

  assert.equal(validateSiteContent({x:'<img src=x onerror=alert(1)>'}),false);
  assert.equal(validateSiteContent({x:'x'.repeat(5001)}),false);
  assert.equal(validateSiteContent({x:{y:{z:{a:{b:{c:{d:{e:{f:1}}}}}}}}}),false);
  assert.equal(validateSiteContent({x:'a'.repeat(2000)},{maxBytes:100}),false);
});

test('PATCH admin site content requires session and CSRF and forwards only content',async t=>{
  let args,sql;
  const base=await serve({async query(statement,values){
    if(statement.includes('FROM mahgold_private.auth_sessions')) return session();
    sql=statement; args=values; return {rows:[{data:{updated:true,content_bytes:48}}],rowCount:1};
  }},t);
  const headers={Cookie:'mahgold_session='+RAW,'Content-Type':'application/json','X-CSRF-Token':CSRF,'X-Admin-Step-Up':PROOF};
  const noCsrf=await fetch(base+'/api/admin/site-content',{method:'PATCH',headers:{...headers,'X-CSRF-Token':''},body:JSON.stringify({content:{hero:{title:'سلام'}}})});
  assert.equal(noCsrf.status,403);
  const sessionOnly=await fetch(base+'/api/admin/site-content',{method:'PATCH',headers:{Cookie:'mahgold_session='+RAW,'Content-Type':'application/json','X-CSRF-Token':CSRF},body:JSON.stringify({content:{hero:{title:'بدون درخواست مجدد MFA'}}})});
  assert.equal(sessionOnly.status,200);
  const unsafe=await fetch(base+'/api/admin/site-content',{method:'PATCH',headers,body:JSON.stringify({content:{html:'<script>x</script>'}})});
  assert.equal(unsafe.status,400);
  const extra=await fetch(base+'/api/admin/site-content',{method:'PATCH',headers,body:JSON.stringify({content:{hero:{}},admin_id:'attacker'})});
  assert.equal(extra.status,400);
  const ok=await fetch(base+'/api/admin/site-content',{method:'PATCH',headers,body:JSON.stringify({content:{hero:{title:'مه گلد'}}})});
  assert.equal(ok.status,200);
  assert.match(sql,/admin_save_site_content/);
  assert.deepEqual(args,[digest(RAW),null,JSON.stringify({hero:{title:'مه گلد'}})]);
});

test('GET site content returns only content and updated timestamp',async t=>{
  const updatedAt='2026-12-03T12:00:00.000Z';
  const base=await serve({async query(sql){
    assert.match(sql,/SELECT content, updated_at FROM public\.site_content/);
    return {rowCount:1,rows:[{content:{hero:{title:'مه گلد'}},updated_at:updatedAt}]};
  }},t);
  const response=await fetch(base+'/api/site-content');
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{ok:true,content:{hero:{title:'مه گلد'}},updated_at:updatedAt});
});
