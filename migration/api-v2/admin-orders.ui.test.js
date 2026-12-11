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
test('order page exposes filter, queue, pagination, login and status controls',()=>{
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 for(const id of ['authPanel','adminPasswordLoginForm','adminUsername','adminPassword','loginTotp','workspace','statusFilter','orders','moreButton','logoutButton'])assert.match(html,new RegExp('id="'+id+'"'));
});
test('order UI uses protected list endpoint, cursor pagination and session-authenticated status mutation',()=>{
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 assert.ok(js.includes("'/api/admin/orders?'"));
 assert.ok(js.includes("'X-CSRF-Token':csrfToken"));
 assert.ok(js.includes("'/api/admin/orders/'+encodeURIComponent(orderId)+'/status'"));
 assert.ok(js.includes("'X-Admin-Step-Up':proof"));
 assert.ok(js.includes("/api/admin-auth/mfa/step-up"));
 assert.match(html,/id="actionTotp"/);
 assert.ok(js.includes("params.set('cursor',cursor)"));
 assert.ok(!js.includes("status:'paid'"));
});

test('order page uses username, password and TOTP or recovery code for administrator login',()=>{
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 for(const id of ['adminPasswordLoginForm','adminUsername','adminPassword','loginTotp'])assert.ok(html.includes('id="'+id+'"'));
 assert.ok(html.includes('کد بازیابی'));
 assert.ok(js.includes("'/api/admin-auth/login/password'"));
 assert.ok(!js.includes('/login/request'));
 assert.ok(!js.includes('/login/verify'));
});

test('order status actions stay within the PostgreSQL state machine and never mark an order paid',()=>{
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'admin-business.js'),'utf8');
 const sql=fs.readFileSync(path.join(root,'..','028_admin_order_shipments_pg13_DRAFT.sql'),'utf8');
 const html=fs.readFileSync(path.join(root,'admin-orders.html'),'utf8');
 const transitions=[
  ['pending',['awaiting_payment','cancelled']],
  ['awaiting_payment',['cancelled','payment_failed']],
  ['paid',['processing']],
  ['processing',[]],
  ['shipped',['completed']]
 ];
 for(const [from,to] of transitions){
  assert.ok(js.includes(from+':['+to.map(x=>"'"+x+"'").join(',')+']'), 'UI transition mismatch for '+from);
  for(const target of to) assert.ok(sql.includes("'"+target+"'"), 'database state machine omits '+target);
 }
 assert.match(api,/const ALLOWED_STATUSES = new Set\([\s\S]*'awaiting_payment'[\s\S]*'completed'/);
 assert.doesNotMatch(js,/paid:\s*\['paid'\]/);
 assert.ok(html.includes('value="paid"'),'paid may be shown as an existing-order filter only');
 assert.match(sql,/v_order\.status = 'paid' AND p_new_status = 'processing'/);
 assert.doesNotMatch(sql,/p_new_status\s*=\s*'paid'/);
});

test('shipment requires carrier and tracking details plus a dedicated MFA scope',()=>{
 const js=fs.readFileSync(path.join(root,'admin-orders.js'),'utf8');
 const api=fs.readFileSync(path.join(root,'admin-business.js'),'utf8');
 const auth=fs.readFileSync(path.join(root,'admin-auth.js'),'utf8');
 const sql=fs.readFileSync(path.join(root,'..','028_admin_order_shipments_pg13_DRAFT.sql'),'utf8');
 assert.ok(js.includes("orders.shipment"));
 assert.ok(js.includes("'/api/admin/orders/'+encodeURIComponent(orderId)+'/shipment'"));
 assert.ok(api.includes("admin_create_order_shipment"));
 assert.ok(auth.includes("'orders.shipment'"));
 assert.ok(sql.includes("action_scope='orders.shipment'"));
 assert.ok(sql.includes("UNIQUE REFERENCES public.orders") || sql.includes("order_id uuid NOT NULL UNIQUE"));
 assert.ok(sql.includes("UPDATE public.orders SET status='shipped'"));
 assert.doesNotMatch(sql, /v_order\.status = 'processing' AND p_new_status = 'shipped'/);
});
