'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;
const html=fs.readFileSync(path.join(root,'admin-site-content.html'),'utf8');
const js=fs.readFileSync(path.join(root,'admin-site-content.js'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');

test('visual content editor keeps the existing route, shared theme, and session script',()=>{
  assert.match(app,/\/admin\/site-content-editor/);
  assert.match(html,/\/admin\/site-content-editor\.css/);
  assert.match(html,/\/admin\/site-content-editor\.js/);
  assert.match(html,/\/admin\/store-theme\.css/);
  assert.match(html,/\/admin\/admin-session\.js/);
});
test('visual editor retains exact existing storefront content keys and JSON contract',()=>{
  for(const key of ['storeName','slogan','top1','top2','phone','address','footer','categories','categoryImages','heroImages','specials','kicker','title','sub','category','image'])assert.ok(html.includes(key)||js.includes(key),'missing '+key);
  assert.match(js,/\/api\/site-content/);
  assert.match(js,/\/api\/admin\/site-content/);
  assert.match(js,/JSON\.stringify\(\{content:payload\}\)/);
  assert.doesNotMatch(js,/contentJson/);
});
test('visual editor uses existing secure admin session, CSRF, and media upload',()=>{
  assert.match(js,/MahgoldAdminSession\.login/);
  assert.match(js,/MahgoldAdminSession\.bootstrap/);
  assert.match(js,/X-CSRF-Token/);
  assert.match(js,/\/api\/admin\/media/);
  assert.match(js,/data\.media\.key/);
  assert.match(js,/\/media\//);
  assert.match(html,/id="loginTotp"/);
});
test('visual editor preserves existing storefront limits and supported content fields',()=>{
  assert.match(js,/images\.length>=6/);
  assert.match(js,/specials\.length>=3/);
  assert.match(html,/حداکثر ۶ تصویر/);
  assert.match(html,/حداکثر ۳ کارت/);
  for(const unsupported of ['slides','tiles','special_offers'])assert.equal(html.includes('<li><code>'+unsupported+'</code>'),false);
});

test('category image editor falls back to the exact storefront category defaults when content has no category list',()=>{
  const names=['همه زیورآلات','انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'];
  assert.match(js,/const DEFAULT_CATEGORY_NAMES = Object\.freeze\(\[/);
  assert.match(js,/Array\.isArray\(content\.categories\)&&content\.categories\.length\?content\.categories:DEFAULT_CATEGORY_NAMES/);
  for(const name of names)assert.ok(js.includes("'"+name+"'"),'missing category '+name);
});

test('atelier content editor exposes all existing copy fields and preserves exactly four steps',()=>{
  for(const id of ['atelierEyebrow','atelierTitle','atelierSubtitle','atelierDescription',
    'atelierStep1Title','atelierStep1Description','atelierStep2Title','atelierStep2Description',
    'atelierStep3Title','atelierStep3Description','atelierStep4Title','atelierStep4Description']){
    assert.ok(html.includes('id="'+id+'"'),'missing editor field '+id);
  }
  assert.match(html,/data-tab="atelier"/);
  assert.match(html,/data-section="atelier"/);
  assert.match(js,/const DEFAULT_ATELIER = Object\.freeze\(/);
  assert.match(js,/steps:DEFAULT_ATELIER\.steps\.map/);
  assert.match(js,/ATELIER_FIELDS\.forEach/);
  assert.match(js,/\/api\/admin\/site-content/);
});

test('atelier content renderer is included on home and standalone atelier pages and in static build',()=>{
  const rootRepo=path.resolve(root,'../..');
  const home=fs.readFileSync(path.join(rootRepo,'storefront-v2','index.html'),'utf8');
  const atelierPage=fs.readFileSync(path.join(rootRepo,'storefront-v2','atelier.html'),'utf8');
  const renderer=fs.readFileSync(path.join(rootRepo,'storefront-v2','atelier-content.js'),'utf8');
  const storefront=fs.readFileSync(path.join(rootRepo,'storefront-v2','storefront.js'),'utf8');
  const build=fs.readFileSync(path.join(rootRepo,'scripts','build-pages.js'),'utf8');
  assert.match(home,/atelier-content\.js/);
  assert.match(atelierPage,/atelier-content\.js/);
  assert.match(renderer,/window\.MahgoldAtelierContent/);
  assert.match(renderer,/querySelectorAll\('\.steps \.step'\)/);
  assert.match(storefront,/MahgoldAtelierContent\.apply\(siteContent\)/);
  assert.match(build,/'atelier-content\.js'/);
});

test('navigation and per-page footer links are editable with the current page defaults preserved',()=>{
  assert.match(html,/data-tab="navigation"/);
  assert.match(html,/id="navLinkList"/);
  assert.match(html,/id="footerLinkGroups"/);
  assert.match(js,/const DEFAULT_NAV_LINKS = Object\.freeze\(/);
  assert.match(js,/const DEFAULT_FOOTER_LINKS = Object\.freeze\(/);
  assert.match(js,/footerLinksByPage/);
  assert.match(js,/\/api\/admin\/site-content/);
  for(const page of ['home','shop','categories','atelier','contact'])assert.match(js,new RegExp(page+':'));
});

test('managed navigation renderer is loaded by all seven storefront pages and copied to Pages output',()=>{
  const rootRepo=path.resolve(root,'../..');
  const pages=['index.html','shop.html','product.html','cart.html','categories.html','atelier.html','contact.html'];
  for(const page of pages){
    const htmlPage=fs.readFileSync(path.join(rootRepo,'storefront-v2',page),'utf8');
    assert.match(htmlPage,/navigation-content\.js/,'missing navigation renderer on '+page);
  }
  const renderer=fs.readFileSync(path.join(rootRepo,'storefront-v2','navigation-content.js'),'utf8');
  const build=fs.readFileSync(path.join(rootRepo,'scripts','build-pages.js'),'utf8');
  assert.match(renderer,/footerLinksByPage/);
  assert.match(renderer,/renderNavigation/);
  assert.match(renderer,/renderFooter/);
  assert.match(build,/'navigation-content\.js'/);
});
