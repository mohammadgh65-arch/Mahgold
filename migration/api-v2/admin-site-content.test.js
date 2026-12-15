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
  assert.match(js,/MahgoldAdminSession\.login/);
  assert.doesNotMatch(js,/\/api\/admin-auth\/login\/(?:request|verify)/);
  assert.match(html,/id="adminPasswordLoginForm"/);
  assert.match(html,/id="adminUsername"/);
  assert.match(html,/id="adminPassword"/);
  assert.match(html,/کد بازیابی/);
  assert.match(html,/id="loginTotp"/);
  assert.match(js,/X-CSRF-Token/);
  assert.doesNotMatch(js,/\/api\/admin-auth\/mfa\/step-up/);
  assert.doesNotMatch(js,/X-Admin-Step-Up/);
  for(const unsupported of ['slides','tiles','special_offers']) assert.equal(html.includes('<li><code>'+unsupported+'</code>'),false);
  assert.match(html,/در قرارداد فعلی نمایش داده نمی‌شوند/);
  assert.match(html,/ذخیره/);
});

test('editor reads and writes the independent content API and uses audited media upload',()=>{
  assert.match(js,/\/api\/site-content/);
  assert.match(js,/\/api\/admin\/site-content/);
  assert.match(js,/\/api\/admin\/media/);
  assert.match(js,/media\.key/);
  assert.match(js,/new URL\('\/media\//);
});

test('editor documents the exact content keys consumed by the current storefront',()=>{
  for(const key of ['storeName','slogan','top1','top2','phone','address','footer',
    'categories','categoryImages','heroImages','specials','kicker','title','sub','category','image']) {
    assert.ok(html.includes('<code>'+key+'</code>'), 'editor guidance is missing '+key);
  }
  for(const unsupported of ['slides','tiles','special_offers']) assert.equal(html.includes('<li><code>'+unsupported+'</code>'),false);
});

test('editor preserves complete JSON object and never submits HTML as markup',()=>{
  assert.ok(js.includes("const rawContent = $('contentJson').value.replace(/"));
  assert.ok(js.includes("content = JSON.parse(rawContent || '{}');"));
  assert.match(js,/JSON\.stringify\(\{content\}\)/);
  assert.match(html,/HTML و اسکریپت پذیرفته نمی‌شود/);
});
