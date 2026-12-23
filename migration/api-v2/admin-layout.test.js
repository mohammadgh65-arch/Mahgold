'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=__dirname;

const pages=[
  'admin-dashboard.html',
  'admin-catalog.html',
  'admin-orders.html',
  'admin-customers.html',
  'admin-site-content.html',
  'media-admin-gallery.html'
];

test('shared admin layout assets are served by the independent API',()=>{
  const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
  assert.ok(app.includes("'/admin/admin-layout.css'"));
  assert.ok(app.includes("'/admin/admin-layout.js'"));
  assert.ok(fs.existsSync(path.join(root,'admin-layout.css')));
  assert.ok(fs.existsSync(path.join(root,'admin-layout.js')));
});

test('every administrator page loads the shared layout after authentication bootstrap and keeps the shared theme last',()=>{
  for(const file of pages){
    const html=fs.readFileSync(path.join(root,file),'utf8');
    assert.ok(html.includes('/admin/admin-layout.css'),file+' loads sidebar CSS');
    assert.ok(html.includes('/admin/admin-layout.js'),file+' loads sidebar behavior');
    assert.ok(html.includes('/admin/admin-session.js'),file+' retains existing session');
    const styles=[...html.matchAll(/<link[^>]+href=["']([^"']+\.css)["'][^>]*>/gi)].map(match=>match[1]);
    assert.equal(styles.at(-1),'/admin/store-theme.css',file+' keeps existing theme as final stylesheet');
  }
});

test('shared sidebar reuses the authenticated navigation and moves the workspace into the left content column',()=>{
  const js=fs.readFileSync(path.join(root,'admin-layout.js'),'utf8');
  new vm.Script(js);
  assert.ok(js.includes('nav.mahgold-admin-navigation'));
  assert.ok(js.includes('sidebar.append(title, nav)'));
  assert.ok(js.includes('main.append(workspace)'));
  assert.ok(js.includes('workspace.hidden'));
  assert.ok(js.includes('new MutationObserver(syncVisibility)'));
  assert.ok(!js.includes('localStorage'));
  assert.ok(!js.includes('fetch('));
});

test('sidebar is right aligned in RTL desktop layout and remains usable on narrow screens',()=>{
  const css=fs.readFileSync(path.join(root,'admin-layout.css'),'utf8');
  assert.match(css,/grid-template-columns:248px minmax\(0,1fr\)/);
  assert.match(css,/direction:rtl/);
  assert.match(css,/@media\(max-width:820px\)/);
  assert.match(css,/overflow-x:auto/);
  assert.match(css,/\.mahgold-admin-sidebar \.mahgold-admin-navigation\[hidden\]/);
});

test('existing administrator route names and authenticated navigation remain unchanged',()=>{
  const session=fs.readFileSync(path.join(root,'admin-session.js'),'utf8');
  for(const route of ['/admin','/admin/catalog','/admin/orders','/admin/customers','/admin/site-content-editor','/admin/media-gallery']){
    assert.ok(session.includes(route),route);
  }
  assert.ok(session.includes('setAuthenticated'));
});
