'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.resolve(__dirname,'../..');
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('all storefront routes load the shared design system and persistent theme adapter',()=>{
  for(const page of ['index.html','shop.html','product.html','cart.html']){
    const html=read('storefront-v2/'+page);
    assert.ok(html.includes('/new-store/design-system.css'),page+' design system');
    assert.ok(html.includes('/new-store/storefront-theme.js'),page+' theme persistence');
    assert.match(html,/class="reference-storefront skin-default/);
    assert.ok(html.includes('content="#0f0b09"'),page+' browser theme color');
  }
  assert.ok(read('storefront-v2/storefront-theme.js').includes('mahgold_v2_skin'));
  assert.ok(read('storefront-v2/storefront-theme.js').includes("skins.map(function (name) { return 'skin-' + name; })"));
  assert.ok(read('storefront-v2/storefront-theme.js').includes("document.body.classList.add('skin-' + selected)"));
  assert.ok(read('storefront-v2/storefront.js').includes('window.MahgoldTheme.set(dot.dataset.skin)'));
});

test('shared storefront tokens cover typography, spacing, surfaces, focus and responsive behavior',()=>{
  const css=read('storefront-v2/design-system.css');
  for(const token of ['--mg-bg:#0f0b09','--mg-surface:#171210','--mg-gold:#d4af37','--mg-accent:#e6a0a9','--mg-space-1:4px','--mg-radius-card:2px'])assert.ok(css.includes(token),token);
  assert.ok(css.includes('Vazirmatn'));
  assert.ok(css.includes(':focus-visible'));
  assert.ok(css.includes('@media(max-width:700px)'));
  assert.ok(css.includes('prefers-reduced-motion'));
});

test('admin pages share storefront palette, typography and pre-paint background',()=>{
  for(const page of ['admin-dashboard.html','admin-catalog.html','admin-orders.html','admin-customers.html','admin-site-content.html','media-admin-gallery.html']){
    const html=read('migration/api-v2/'+page);
    assert.ok(html.includes('content="dark"'),page+' color scheme');
    assert.ok(html.includes('background-color:#0f0b09!important;color:#f5e6c8!important'),page+' prepaint');
    assert.ok(html.includes('/admin/store-theme.css'),page+' shared theme');
  }
  const css=read('migration/api-v2/admin-store-theme.css');
  for(const token of ['--mg-bg:#0f0b09','--mg-paper:#171210','--mg-ink:#f5e6c8','--mg-gold:#d4af37','--mg-rose:#e6a0a9','Vazirmatn'])assert.ok(css.includes(token),token);
});

test('static build copies and verifies the shared storefront assets',()=>{
  const build=read('scripts/build-pages.js');
  assert.ok(build.includes("'design-system.css'"));
  assert.ok(build.includes("'storefront-theme.js'"));
});


test('new-store header is transparent at the top and palette-aware after scrolling on every route',()=>{
  const theme=read('storefront-v2/storefront-theme.js');
  const storefront=read('storefront-v2/storefront.js');
  const css=read('storefront-v2/storefront.css');
  for(const page of ['index.html','shop.html','product.html','cart.html']){
    assert.ok(read('storefront-v2/'+page).includes('/new-store/storefront-theme.js'),page+' shared header state');
  }
  assert.ok(theme.includes('function installHeaderState()'));
  assert.ok(theme.includes('var scrolled = Math.max(0, window.scrollY) > 8;'));
  assert.ok(theme.includes("header.classList.toggle('scrolled', scrolled)"));
  assert.ok(theme.includes("header.style.setProperty('background-color', 'transparent', 'important')"));
  assert.ok(theme.includes("header.style.setProperty('background-color', 'var(--band-dark)', 'important')"));
  assert.ok(!storefront.includes("header.style.setProperty('background-color', theme.bandDark, 'important')"));
  assert.match(css,/\.reference-storefront \.header:not\(\.scrolled\)\{[\s\S]*?background:transparent!important;[\s\S]*?background-image:none!important;/);
  assert.match(css,/\.reference-storefront \.header\.scrolled\{[\s\S]*?var\(--band-dark\)/);
});
