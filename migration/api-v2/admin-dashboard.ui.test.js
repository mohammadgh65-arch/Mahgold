'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=__dirname;
const read=file=>fs.readFileSync(path.join(root,file),'utf8');

test('admin root serves the unified dashboard and shared session asset',()=>{
 const app=read('app.js');
 assert.match(app,/app\.get\(\['\/admin', '\/admin\/'\].*admin-dashboard\.html/);
 for(const route of ["'/admin/dashboard.css'","'/admin/dashboard.js'","'/admin/admin-session.js'","'/admin/store-theme.css'"])assert.ok(app.includes(route));
 for(const file of ['admin-dashboard.html','admin-dashboard.css','admin-dashboard.js','admin-session.js','admin-store-theme.css'])assert.ok(fs.existsSync(path.join(root,file)));
});
test('dashboard exposes one login and labels unfinished business areas honestly',()=>{
 const html=read('admin-dashboard.html');
 for(const id of ['authPanel','loginForm','adminUsername','adminPassword','loginTotp','workspace','logoutButton'])assert.match(html,new RegExp('id="'+id+'"'));
 for(const route of ['/admin/catalog','/admin/orders','/admin/site-content-editor','/admin/media-gallery'])assert.ok(html.includes(route));
 assert.match(html,/مشتریان/);assert.match(html,/در حال تکمیل/);assert.ok(read('admin-session.js').includes('payload.recoveryCode = suppliedFactor'));
});
test('existing admin modules reuse the authenticated session after navigation',()=>{
 assert.ok(read('admin-session.js').includes("'/api/admin-auth/csrf'"));
 for(const file of ['admin-catalog.js','admin-orders.js','admin-site-content.js','media-admin-gallery.js'])assert.ok(read(file).includes('MahgoldAdminSession.bootstrap()'),file);
 for(const file of ['admin-catalog.html','admin-orders.html','admin-site-content.html','media-admin-gallery.html'])assert.ok(read(file).includes('/admin/admin-session.js'),file);
});

test('dashboard renders aggregate sales, pending orders, stock and gold quote cards',()=>{
 const html=read('admin-dashboard.html'),js=read('admin-dashboard.js'),css=read('admin-dashboard.css'),business=read('admin-business.js');
 for(const id of ['dashboardSummary','todaySales','monthSales','todayWeight','monthWeight','newOrders','outOfStock','gold18k'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/\/api\/admin\/dashboard\/summary/);
 assert.match(js,/'X-CSRF-Token':csrfToken/);
 assert.match(css,/\.summary-grid/);
 assert.match(business,/router\.get\('\/admin\/dashboard\/summary', requireAdmin, csrf/);
 assert.match(business,/o\.status IN \('paid','processing','shipped','completed'\)/);
 assert.match(business,/oi\.weight_grams \* oi\.quantity/);
 assert.match(business,/stock = 0/);
});

test('dashboard inventory check is dry-run only and displays aggregate issue count',()=>{
 const html=read('admin-dashboard.html'),js=read('admin-dashboard.js'),css=read('admin-dashboard.css');
 for(const id of ['inventoryCheckTitle','inventoryCheckButton','inventoryCheckResult'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/\/api\/admin\/inventory\/reconcile/);
 assert.match(js,/apply:false/);
 assert.match(js,/هیچ تغییری در موجودی یا سفارش‌ها اعمال نشده است/);
 assert.match(css,/\.inventory-check/);
});

test('dashboard exposes available inventory count and weight as read-only aggregates',()=>{
 const html=read('admin-dashboard.html'),js=read('admin-dashboard.js'),business=read('admin-business.js');
 for(const id of ['availableUnits','availableWeight'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/d\.available_units/);
 assert.match(js,/d\.available_weight_grams/);
 assert.match(business,/SUM\(weight_grams \* stock\)/);
 assert.match(business,/SUM\(stock\)/);
});

test('dashboard keeps quote mutation disabled until pricing numeric and rounding parity is certified',()=>{
 const html=read('admin-dashboard.html'),js=read('admin-dashboard.js'),business=read('admin-business.js');
 assert.match(html,/ثبت نرخ دستی، دریافت نرخ تأمین‌کننده و بازقیمت‌گذاری محصولات/);
 assert.doesNotMatch(html,/id="manualQuoteForm"/);
 assert.doesNotMatch(js,/\/api\/admin\/market-quotes\/gold-18k\/manual/);
 assert.match(business,/pricing_reconciliation_pending/);
 assert.doesNotMatch(business,/admin_set_manual_gold18_quote/);
});

test('dashboard brand uses the same shared storefront theme as every admin module',()=>{
 const html=read('admin-dashboard.html'),theme=read('admin-store-theme.css');
 assert.ok(html.includes('/admin/store-theme.css'));
 assert.ok(html.includes('brand-mark'));
 assert.ok(theme.includes('--mg-bg:#0f0b09'));
 assert.ok(theme.includes('--mg-rose:#e6a0a9'));
 assert.match(theme,/\.admin-shell \.welcome\{background:linear-gradient\(110deg,#29251f,#171512\)!important\}/);
});

test('dashboard exposes a protected public store-name editor without financial settings',()=>{
 const html=read('admin-dashboard.html'),js=read('admin-dashboard.js'),business=read('admin-business.js');
 for(const id of ['storeSettingsForm','storeNameInput','saveStoreNameButton','storeSettingsNotice'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(js,/\/api\/admin\/store-settings/);
 assert.match(js,/store_name:name/);
 assert.match(business,/router\.get\('\/admin\/store-settings', requireAdmin, csrf/);
 assert.match(business,/router\.patch\('\/admin\/store-settings', requireAdmin, csrf/);
 assert.match(html,/تنظیمات مالی، نرخ طلا و قیمت محصولات/);
});

test('admin customer directory is mounted as a read-only searchable workspace',()=>{
 const html=read('admin-customers.html'),js=read('admin-customers.js'),app=read('app.js'),dashboard=read('admin-dashboard.html');
 assert.match(app,/\/admin\/customers/);
 assert.match(dashboard,/href="\/admin\/customers"/);
 assert.match(html,/customerSearch/);
 assert.match(js,/\/api\/admin\/customers/);
 assert.match(js,/MahgoldAdminSession\.bootstrap/);
 const load=js.slice(js.indexOf('async function loadCustomers'),js.indexOf("$('adminPasswordLoginForm')"));
 assert.doesNotMatch(load,/method\s*:/);
});
