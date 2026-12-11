'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;
const html=fs.readFileSync(path.join(root,'admin-site-content.html'),'utf8');
const js=fs.readFileSync(path.join(root,'admin-site-content.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');

test('independent content editor is mounted on the API origin',()=>{
  assert.match(app,/\/admin\/site-content-editor/);
  assert.match(html,/\/admin\/site-content-editor\.css/);
  assert.match(html,/\/admin\/site-content-editor\.js/);
});

test('editor uses independent administrator authentication and session-only content writes',()=>{
  assert.match(js,/\/api\/admin-auth\/login\/password/);
  assert.doesNotMatch(js,/\/api\/admin-auth\/login\/(?:request|verify)/);
  assert.match(html,/id="adminPasswordLoginForm"/);
  assert.match(html,/id="adminUsername"/);
  assert.match(html,/id="adminPassword"/);
  assert.match(html,/کد بازیابی/);
  assert.match(html,/id="loginTotp"/);
  assert.match(js,/X-CSRF-Token/);
  assert.match(js,/\/api\/admin-auth\/mfa\/step-up/);
  assert.match(js,/X-Admin-Step-Up/);
  assert.match(html,/id="actionTotp"/);
  assert.match(html,/کد MFA برای ذخیره یا بارگذاری تصویر/);
  assert.match(html,/ذخیره با تأیید MFA/);
});

test('editor reads and writes the independent content API and uses audited media upload',()=>{
  assert.match(js,/\/api\/site-content/);
  assert.match(js,/\/api\/admin\/site-content/);
  assert.match(js,/\/api\/admin\/media/);
  assert.match(js,/media\.key/);
  assert.match(js,/new URL\('\/media\//);
  assert.match(html,/special_offers/);
  assert.match(html,/tiles/);
  assert.match(html,/slides/);
});

test('editor preserves complete JSON object and never submits HTML as markup',()=>{
  assert.match(js,/JSON\.parse\(\$\('contentJson'\)\.value\)/);
  assert.match(js,/JSON\.stringify\(\{content\}\)/);
  assert.match(html,/HTML و اسکریپت پذیرفته نمی‌شود/);
});
