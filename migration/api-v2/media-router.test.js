'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const sharp = require('sharp');
const { createMediaUploadRouter } = require('./media-router');

const SECRET='media-csrf-hmac-secret-for-ci-only-123456';
const RAW='opaque-media-admin-session-token';
const PROOF=crypto.randomBytes(32).toString('base64url');
const CSRF='media-csrf-token';
const csrfDigest=crypto.createHmac('sha256',SECRET).update('csrf:'+CSRF).digest('hex');

async function png() {
  return sharp({ create: { width: 16, height: 12, channels: 4, background: { r: 220, g: 40, b: 80, alpha: 1 } } }).png().toBuffer();
}
function adminSession() {
  return {rowCount:1,rows:[{session_id:'s1',user_id:'u1',csrf_digest:csrfDigest,
    expires_at:new Date(Date.now()+60000),email:'admin@example.test',role:'admin'}]};
}
async function serve(pool,dirs,t) {
  const app=express();
  app.use('/api',createMediaUploadRouter({
    pool,rateHmacSecret:SECRET,storageDir:dirs.storageDir,webRoot:dirs.webRoot
  }));
  app.use((error,_req,res,_next)=>res.status(500).json({ok:false,error:'internal_server_error'}));
  const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  return 'http://127.0.0.1:'+server.address().port;
}
async function fixture(t) {
  const base=await fs.mkdtemp(path.join(os.tmpdir(),'mahgold-media-route-'));
  const dirs={webRoot:path.join(base,'public'),storageDir:path.join(base,'private')};
  await fs.mkdir(dirs.webRoot);
  t.after(()=>fs.rm(base,{recursive:true,force:true}));
  return dirs;
}
function poolStub({auditError}={}) {
  const calls=[];
  return {
    calls,
    async query(sql,args) {
      calls.push({sql,args});
      if(sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
      if(sql.includes('UPDATE mahgold_private.admin_step_up')) return {rowCount:1,rows:[{id:'proof'}]};
      if(sql.includes('record_media_upload')) {
        if(auditError) throw auditError;
        return {rowCount:1,rows:[{data:{key:args[1],mime_type:args[2],width:args[3],height:args[4],bytes:args[5]}}]};
      }
      throw new Error('unexpected SQL in test: '+sql);
    }
  };
}
function headers() {
  return {Cookie:'mahgold_session='+RAW,'X-CSRF-Token':CSRF,'X-Admin-Step-Up':PROOF};
}
function form(body,field='file') {
  const data=new FormData();
  data.append(field,new Blob([body],{type:'image/png'}),'client-name.png');
  return data;
}

test('admin multipart upload requires session, CSRF and media.upload MFA scope',async t=>{
  const dirs=await fixture(t), pool=poolStub(), base=await serve(pool,dirs,t);
  const noCsrf=await fetch(base+'/api/admin/media',{method:'POST',headers:{...headers(),'X-CSRF-Token':''},body:form(await png())});
  assert.equal(noCsrf.status,403);
  const noProof=await fetch(base+'/api/admin/media',{method:'POST',headers:{...headers(),'X-Admin-Step-Up':''},body:form(await png())});
  assert.equal(noProof.status,403);
  assert.equal(pool.calls.filter(x=>x.sql.includes('record_media_upload')).length,0);
  assert.deepEqual(await fs.readdir(dirs.storageDir).catch(()=>[]),[]);
});

test('admin multipart upload stores validated image and records only server metadata',async t=>{
  const dirs=await fixture(t), pool=poolStub(), base=await serve(pool,dirs,t);
  const response=await fetch(base+'/api/admin/media',{method:'POST',headers:headers(),body:form(await png())});
  const responseBody=await response.json();
  assert.equal(response.status,201,JSON.stringify(responseBody));
  const body=responseBody;
  assert.equal(body.ok,true);
  assert.equal(body.media.mime_type,'image/webp');
  assert.equal(body.media.width,16);
  assert.equal(body.media.height,12);
  assert.match(body.media.key,/^[0-9a-f-]{36}\.webp$/);
  const files=await fs.readdir(dirs.storageDir);
  assert.deepEqual(files,[body.media.key]);
  const storedMetadata = await sharp(path.join(dirs.storageDir,files[0])).metadata();
  assert.equal(storedMetadata.format,'webp');
  assert.equal(storedMetadata.width,16);
  assert.equal(storedMetadata.height,12);
  const audit=pool.calls.find(x=>x.sql.includes('record_media_upload'));
  assert.equal(audit.args[0],crypto.createHash('sha256').update(RAW).digest('hex'));
  assert.equal(audit.args[1],body.media.key);
});

test('rejects unexpected multipart fields and malformed images without leaving files',async t=>{
  const dirs=await fixture(t), pool=poolStub(), base=await serve(pool,dirs,t);
  const extra=new FormData(); extra.append('description','not allowed');
  const extraResponse=await fetch(base+'/api/admin/media',{method:'POST',headers:headers(),body:extra});
  assert.equal(extraResponse.status,400);
  const bad=await fetch(base+'/api/admin/media',{method:'POST',headers:headers(),body:form(Buffer.from('<svg onload=alert(1)>'))});
  assert.equal(bad.status,400);
  assert.deepEqual(await fs.readdir(dirs.storageDir).catch(()=>[]),[]);
  assert.equal(pool.calls.filter(x=>x.sql.includes('record_media_upload')).length,0);
});

test('deletes stored file if the audit database write fails',async t=>{
  const dirs=await fixture(t), pool=poolStub({auditError:new Error('database unavailable')});
  const base=await serve(pool,dirs,t);
  const response=await fetch(base+'/api/admin/media',{method:'POST',headers:headers(),body:form(await png())});
  const responseBody=await response.json();
  assert.equal(response.status,500,JSON.stringify(responseBody));
  assert.deepEqual(await fs.readdir(dirs.storageDir),[]);
});
