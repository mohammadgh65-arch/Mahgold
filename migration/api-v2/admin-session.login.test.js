'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'admin-session.js'),'utf8');
test('all admin sections use one shared password and TOTP login transport',()=>{
 assert.match(source,/async function login\(/);
 assert.match(source,/payload\.totp = suppliedFactor/);
 assert.match(source,/payload\.recoveryCode = suppliedFactor/);
 assert.match(source,/credentials: 'same-origin'/);
 for(const file of ['admin-dashboard.js','admin-catalog.js','admin-orders.js','admin-customers.js','admin-site-content.js','media-admin-gallery.js']){
  const js=fs.readFileSync(path.join(__dirname,file),'utf8');
  assert.match(js,/MahgoldAdminSession\.login/,file+' shared login');
  assert.match(js,/MahgoldAdminSession\.bootstrap/,file+' shared session');
  assert.match(js,/MahgoldAdminSession\.setAuthenticated\(true\)/,file+' authenticated navigation');
  assert.match(js,/MahgoldAdminSession\.setAuthenticated\(false\)/,file+' logged-out navigation');
 }
});
