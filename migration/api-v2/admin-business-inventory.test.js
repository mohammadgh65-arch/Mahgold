'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createServer } = require('node:http');
const { createAdminBusinessRouter } = require('./admin-business');

const rateSecret = 'inventory-router-test-secret-'.padEnd(40,'x');
const sessionToken = crypto.randomBytes(32).toString('base64url');
const csrfToken = crypto.randomBytes(32).toString('base64url');
const proof = crypto.randomBytes(32).toString('base64url');
const productId = crypto.randomUUID();
const digest = value => crypto.createHash('sha256').update(value).digest('hex');
const mac = value => crypto.createHmac('sha256',rateSecret).update('csrf:'+value).digest('hex');

test('inventory adjustment route enforces CSRF, validates payload and calls the scoped database function', async t => {
  const calls=[];
  const pool={
    async query(sql,params){
      if(sql.includes('FROM mahgold_private.auth_sessions s')) {
        return {rowCount:1,rows:[{
          session_id:crypto.randomUUID(),user_id:crypto.randomUUID(),
          csrf_digest:mac(csrfToken),expires_at:new Date(Date.now()+3600000),
          email:'admin@example.test',full_name:'CI Admin',role:'admin'
        }]};
      }
      if(sql.includes('admin_adjust_inventory')) {
        calls.push({sql,params});
        return {rowCount:1,rows:[{data:{adjustment_id:17,product_id:productId,delta_units:-2,stock_before:5,stock_after:3}}]};
      }
      throw new Error('unexpected SQL in router test');
    }
  };
  const app=express();
  app.use(express.json());
  app.use('/api',createAdminBusinessRouter({pool,rateHmacSecret:rateSecret}));
  const server=createServer(app);
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url='http://127.0.0.1:'+server.address().port+'/api/admin/inventory/adjust';
  const baseHeaders={'Content-Type':'application/json','Cookie':'mahgold_session='+sessionToken};
  const payload={product_id:productId,delta_units:-2,reason:'damaged stock'};

  const badCsrf=await fetch(url,{method:'POST',headers:{...baseHeaders,'X-CSRF-Token':'wrong','X-Admin-Step-Up':proof},body:JSON.stringify(payload)});
  assert.equal(badCsrf.status,403);
  assert.equal(calls.length,0);

  const invalid=await fetch(url,{method:'POST',headers:{...baseHeaders,'X-CSRF-Token':csrfToken,'X-Admin-Step-Up':proof},body:JSON.stringify({...payload,delta_units:0})});
  assert.equal(invalid.status,400);
  assert.equal(calls.length,0);

  const valid=await fetch(url,{method:'POST',headers:{...baseHeaders,'X-CSRF-Token':csrfToken,'X-Admin-Step-Up':proof},body:JSON.stringify(payload)});
  assert.equal(valid.status,200);
  const body=await valid.json();
  assert.equal(body.ok,true);
  assert.equal(body.data.stock_before,5);
  assert.equal(body.data.stock_after,3);
  assert.equal(calls.length,1);
  assert.equal(calls[0].params[0],digest(sessionToken));
  assert.equal(calls[0].params[1],digest(proof));
  assert.equal(calls[0].params[2],productId);
  assert.equal(calls[0].params[3],-2);
  assert.equal(calls[0].params[4],'damaged stock');
});

\ntest('inventory history route validates filters and calls the private read function',async t=>{
 const calls=[];
 const pool={
  async query(sql,params){
   if(sql.includes('FROM mahgold_private.auth_sessions s'))return {rowCount:1,rows:[{session_id:crypto.randomUUID(),user_id:crypto.randomUUID(),csrf_digest:mac(csrfToken),expires_at:new Date(Date.now()+3600000),email:'admin@example.test',full_name:'CI Admin',role:'admin'}]};
   if(sql.includes('admin_list_inventory_adjustments')){calls.push({sql,params});return {rowCount:1,rows:[{data:{items:[],total:0,limit:50,offset:0,has_more:false}}]};}
   throw new Error('unexpected SQL in history test');
  }
 };
 const app=express();app.use(express.json());app.use('/api',createAdminBusinessRouter({pool,rateHmacSecret:rateSecret}));
 const server=createServer(app);await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>server.close(resolve)));
 const url='http://127.0.0.1:'+server.address().port+'/api/admin/inventory/adjustments';
 const headers={'Cookie':'mahgold_session='+sessionToken,'X-CSRF-Token':csrfToken};
 const bad=await fetch(url+'?limit=101',{headers});assert.equal(bad.status,400);assert.equal(calls.length,0);
 const filtered=await fetch(url+'?product_id='+productId+'&limit=25&offset=50',{headers});assert.equal(filtered.status,200);
 const body=await filtered.json();assert.equal(body.data.total,0);assert.equal(calls.length,1);
 assert.equal(calls[0].params[0],digest(sessionToken));assert.equal(calls[0].params[1],productId);
 assert.equal(calls[0].params[2],25);assert.equal(calls[0].params[3],50);
});
