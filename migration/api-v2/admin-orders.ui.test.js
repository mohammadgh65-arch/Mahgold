'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;
test('independent admin order page is mounted and serves its assets',()=>{
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
 for(const route of ["/admin/orders","/admin/orders.css","/admin/orders.js"])assert.ok(app.includes(route),route);
 assert.ok(app.includes("admin-orders.html"));assert.ok(app.includes("admin-orders.css"));assert.ok(app.includes("admin-orders.js"));
});
test('order page exposes filter, queue, pagination, login and MFA controls',()=>{
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 for(const id of ['authPanel','passwordLoginForm','username','password','loginTotp','workspace','statusFilter','orders','moreButton','actionTotp','logoutButton'])assert.match(html,new RegExp('id="'+id+'"'));
});
test('order UI uses protected list endpoint, cursor pagination and scoped MFA status mutation',()=>{
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 assert.ok(js.includes("'/api/admin/orders?'"));
 assert.ok(js.includes("'X-CSRF-Token':csrfToken"));
 assert.ok(js.includes("scope:'orders.status'"));
 assert.ok(js.includes("'/api/admin/orders/'+encodeURIComponent(orderId)+'/status'"));
 assert.ok(js.includes("'X-Admin-Step-Up':proofData.proof"));
 assert.ok(js.includes("params.set('cursor',cursor)"));
 assert.ok(!js.includes("status:'paid'"));
});

test('order login uses username, password and TOTP without email OTP UI',()=>{
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 assert.ok(html.includes('id="passwordLoginForm"'));
 assert.ok(html.includes('id="username"'));
 assert.ok(html.includes('id="password"'));
 assert.ok(js.includes("'/api/admin-auth/login/password'"));
 assert.ok(!js.includes("'/api/admin-auth/login/request'"));
});
