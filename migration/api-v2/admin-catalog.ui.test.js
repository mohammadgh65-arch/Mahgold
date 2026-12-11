'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;

test('independent catalog workspace is mounted and serves its three assets',()=>{
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
 for(const route of ["'/admin/catalog'","'/admin/catalog.css'","'/admin/catalog.js'"])assert.ok(app.includes(route),route);
 assert.ok(app.includes("res.sendFile(path.join(__dirname, 'admin-dashboard.html'))"));
 assert.ok(fs.existsSync(path.join(root,'admin-dashboard.html')));
 for(const file of ['admin-catalog.html','admin-catalog.css','admin-catalog.js'])assert.ok(fs.existsSync(path.join(root,file)),file);
});

test('catalog page exposes independent admin login, product/category editors and navigation',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 for(const id of ['authPanel','adminPasswordLoginForm','adminUsername','adminPassword','loginTotp','workspace','productsPanel','categoriesPanel','productList','categoryList','productEditor','categoryEditor','logoutButton'])assert.match(html,new RegExp('id="'+id+'"'));
 for(const link of ['/admin','/admin/site-content-editor','/admin/orders','/admin/media-gallery'])assert.ok(html.includes(link));
});

test('catalog UI uses protected admin list and session-authenticated manual-only write endpoints',()=>{
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 assert.ok(js.includes("'/api/admin/products?'"));
 assert.ok(js.includes("'/api/admin/categories?active=all&limit=100&offset=0'"));
 assert.ok(js.includes("pricing_mode:'manual'"));
 assert.ok(js.includes("'X-CSRF-Token':csrfToken"));
 assert.ok(js.includes('/api/admin-auth/mfa/step-up'));
 assert.ok(js.includes('X-Admin-Step-Up'));
 assert.match(html,/id="actionTotp"/);
 assert.ok(html.includes('ذخیره با تأیید MFA'));
 assert.ok(!js.includes('innerHTML'));
 assert.ok(!js.includes('/api/payments'));
});
