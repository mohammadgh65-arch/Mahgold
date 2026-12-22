'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const root=__dirname;

test('independent catalog workspace is mounted and serves its three assets',()=>{
 const app=fs.readFileSync(path.join(root,'app.js'),'utf8');
 for(const route of ["'/admin/catalog'","'/admin/catalog.css'","'/admin/catalog.js'","'/admin/store-theme.css'"])assert.ok(app.includes(route),route);
 assert.ok(app.includes("res.sendFile(path.join(__dirname, 'admin-dashboard.html'))"));
 assert.ok(fs.existsSync(path.join(root,'admin-dashboard.html')));
 for(const file of ['admin-catalog.html','admin-catalog.css','admin-catalog.js','admin-store-theme.css'])assert.ok(fs.existsSync(path.join(root,file)),file);
});

test('catalog page exposes independent admin login, product/category editors and navigation',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 for(const id of ['authPanel','adminPasswordLoginForm','adminUsername','adminPassword','loginTotp','workspace','productsPanel','categoriesPanel','productList','categoryList','productEditor','categoryEditor','logoutButton'])assert.match(html,new RegExp('id="'+id+'"'));
 for(const id of ['categoryImageFile','categoryImagePreview','categoryImageStatus','categoryImageRemove'])assert.match(html,new RegExp('id="'+id+'"'));
 assert.ok(html.includes('accept="image/jpeg,image/png,image/webp"'));
 assert.match(html,/id="categoryIcon" type="hidden"/);
 for(const link of ['/admin','/admin/site-content-editor','/admin/orders','/admin/media-gallery'])assert.ok(html.includes(link));
});

test('catalog UI supports manager-defined categories and manual/automatic pricing',()=>{
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 assert.ok(js.includes("'/api/admin/products?'"));
 assert.ok(js.includes("'/api/admin/categories?'"));
 assert.ok(js.includes("active:'all',limit:'100',offset:String(offset)"));
 assert.ok(js.includes('populateCategorySelect'));
 assert.ok(js.includes('slug=slugifyCategoryName(name)'));
 assert.ok(!js.includes('categorySlug'));
 assert.match(html,/id="categoryName" required minlength="2" maxlength="80"/);
 assert.ok(!html.includes('id="categorySlug"'));
 assert.ok(js.includes("api('/api/admin/media'"),'category image uses the existing audited media upload endpoint');
 assert.ok(js.includes("'/api/admin/media/'+encodeURIComponent(key)+'/content'"),'category previews use the protected admin media route');
 assert.ok(js.includes("icon='/media/'+media.key"),'category stores the public media reference in its existing icon field');
 assert.ok(js.includes("$('categoryImageRemove').checked?null"),'manager can detach an existing category image');
 assert.ok(html.includes('id="productPricingMode"'));
 assert.ok(html.includes('id="autoPricingFields"'));
 for(const id of ['productLaborMode','productLaborValue','productSellerProfit','productCommission','productVat'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes('pricing_mode:pricingMode'));
 assert.ok(js.includes("if(pricingMode==='manual')"));
 assert.ok(js.includes('payload.labor_value='));
 assert.ok(js.includes('payload.seller_profit_percent='));
 assert.ok(js.includes('updatePricingModeUI()'));
 assert.ok(!js.includes("pricing_mode:'manual'"));
 assert.ok(js.includes("'X-CSRF-Token':csrfToken"));
 assert.ok(js.includes("api('/api/admin-auth/step-up'"),'product save requests a fresh password + TOTP step-up');
 assert.ok(js.includes("'X-Admin-Step-Up-Token':stepUpToken"),'product mutation carries the short-lived step-up proof');
 assert.ok(js.includes('const stepUpToken=await requestProductStepUp()'),'step-up completes before product mutation');
 assert.ok(html.includes('id="productStepUpDialog"'));
 assert.ok(html.includes('id="productStepUpPassword"'));
 assert.ok(html.includes('id="productStepUpTotp"'));
 assert.ok(html.includes('pattern="[0-9]{6}"'));
 assert.ok(!js.includes('/api/admin-auth/mfa/step-up'));
 assert.ok(!js.includes('innerHTML'));
 assert.ok(!js.includes('/api/payments'));
});

test('all admin workspaces use the approved storefront logo and shared warm palette',()=>{
 const pages=['admin-dashboard.html','admin-catalog.html','admin-orders.html','admin-customers.html','admin-site-content.html','media-admin-gallery.html'];
 for(const file of pages){
  const html=fs.readFileSync(path.join(root,file),'utf8');
  assert.ok(html.includes('/admin/store-theme.css'),file+' shared theme');
  const styles=[...html.matchAll(/<link[^>]+href=[\"']([^\"']+\\.css)[\"'][^>]*>/gi)].map(match=>match[1]);
  assert.equal(styles.at(-1),'/admin/store-theme.css',file+' loads the shared theme after page-specific styles');
  assert.ok(html.includes('store-brand')||html.includes('brand-mark'),file+' brand');
 }
 const theme=fs.readFileSync(path.join(root,'admin-store-theme.css'),'utf8');
 for(const token of ['--mg-bg:#f7f5f0','--mg-rose:#b99658','--mg-gold:#b99658','Shabnam'])assert.ok(theme.includes(token),token);
 assert.ok(theme.includes('data:image/png;base64,'));
});


test('catalog inventory workspace exposes adjustment history filters, pagination and read-only table',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 for(const id of ['inventoryHistoryTab','inventoryHistoryPanel','inventoryHistoryProduct','reloadInventoryHistory','inventoryHistoryRows','previousInventoryHistory','nextInventoryHistory'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes('/api/admin/inventory/adjustments?'));
 assert.ok(js.includes('inventoryHistoryOffset'));
 assert.ok(js.includes('textContent=String(value'));
 assert.ok(!js.includes('innerHTML'));
});


test('product editor keeps stock read-only and directs stock movements to the inventory ledger',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const sql=fs.readFileSync(path.join(root,'../../migration/035_admin_product_inventory_ledger_guard_pg13_DRAFT.sql'),'utf8');
 assert.match(html,/id="productStock"[^>]*readonly/);
 assert.match(js,/productStock'\)\.value='0'/);
 assert.match(sql,/inventory_adjustment_required/);
 assert.match(sql,/v_before->>'stock'/);
});


test('product gallery editor supports upload, ordered selection and responsive phone/tablet/desktop layouts',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const css=fs.readFileSync(path.join(root,'admin-catalog.css'),'utf8');
 for(const id of ['productGallerySection','productGalleryFiles','productGalleryStatus','productGalleryList'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.match(html,/id="productGalleryFiles" type="file"[^>]*multiple/);
 for(const contract of ['/api/admin/media','/api/admin/products/','/gallery','media_ids','moveProductGalleryImage'])assert.ok(js.includes(contract),contract);
 assert.ok(js.includes("image_url:$('productImage').value.trim()||null"));
 assert.ok(js.includes('galleryLoadFailed=true'));
 assert.ok(js.includes('if(galleryLoadFailed||galleryLoading)return'));
 assert.ok(js.includes('if(galleryLoadFailed||galleryLoading){message('));
 assert.ok(js.includes('galleryLoadFailed=false;$('));
 assert.match(css,/@media\(max-width:900px\)/);
 assert.match(css,/@media\(max-width:650px\)/);
 assert.match(css,/@media\(max-width:390px\)/);
 assert.match(css,/grid-template-columns:repeat\(auto-fit,minmax/);
});


test('catalog category and inventory-history product selectors traverse every 100-row page',async()=>{
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const categoryStart=js.indexOf('  async function loadCategories(){');
 const categoryEnd=js.indexOf('\n  function showTab',categoryStart);
 assert.ok(categoryStart>=0&&categoryEnd>categoryStart,'loadCategories function is present');
 const categoryFunction=js.slice(categoryStart,categoryEnd);
 const categoryRequests=[];
 const categoryList={replaceChildren(){},append(){}};
 const categoryContext={
  URLSearchParams,
  categoryItems:[],
  $:id=>id==='categoryList'?categoryList:{value:'',replaceChildren(){},append(){}},
  headers:()=>({}),renderCategory:item=>item,text(){},populateCategorySelect(){},message(){},showLogin(){},
  api:async url=>{
   const offset=Number(new URL('http://local'+url).searchParams.get('offset'));
   categoryRequests.push(offset);
   const items=Array.from({length:offset===0?100:1},(_,i)=>({id:'c-'+(offset+i)}));
   return {data:{items,has_more:offset===0}};
  }
 };
 await vm.runInNewContext('(async()=>{'+categoryFunction+';await loadCategories();return categoryItems.length;})()',categoryContext);
 assert.deepEqual(categoryRequests,[0,100]);
 assert.equal(categoryContext.categoryItems.length,101);

 const productsStart=js.indexOf('  async function loadInventoryHistoryProducts(){');
 const productsEnd=js.indexOf('\n  async function loadInventoryHistory(){',productsStart);
 assert.ok(productsStart>=0&&productsEnd>productsStart,'loadInventoryHistoryProducts function is present');
 const productsFunction=js.slice(productsStart,productsEnd);
 const productRequests=[],options=[];
 const select={dataset:{},append(option){options.push(option)}};
 const productsContext={
  URLSearchParams,
  $:id=>id==='inventoryHistoryProduct'?select:null,
  headers:()=>({}),message(){},
  document:{createElement:()=>({value:'',textContent:''})},
  api:async url=>{
   const offset=Number(new URL('http://local'+url).searchParams.get('offset'));
   productRequests.push(offset);
   const items=Array.from({length:offset===0?100:1},(_,i)=>({id:'p-'+(offset+i),name:'product-'+(offset+i)}));
   return {data:{items,has_more:offset===0}};
  }
 };
 await vm.runInNewContext('(async()=>{'+productsFunction+';await loadInventoryHistoryProducts();})()',productsContext);
 assert.deepEqual(productRequests,[0,100]);
 assert.equal(options.length,101);
 assert.equal(select.dataset.loaded,'yes');
});


test('category slug is generated automatically for Persian and English names and is never exposed as a category label',()=>{
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 const start=js.indexOf('  function slugifyCategoryName(value){');
 const end=js.indexOf('  function money(v)',start);
 assert.ok(start>=0&&end>start,'slug generator is present');
 const helper=js.slice(start,end);
 const context={};
 vm.runInNewContext(helper+';globalThis.slugifyCategoryName=slugifyCategoryName;',context);
 assert.equal(context.slugifyCategoryName('انگشتر'),'angshtr');
 assert.equal(context.slugifyCategoryName('گردنبند'),'grdnbnd');
 assert.equal(context.slugifyCategoryName('دسته ۱۲'),'dsth-12');
 assert.equal(context.slugifyCategoryName('Gold Rings'),'gold-rings');
 assert.equal(context.slugifyCategoryName('زنجیر طلا'),'znjyr-tla');
 assert.ok(js.includes('slug=slugifyCategoryName(name)'),'slug is derived at save time');
 assert.ok(!js.includes('categorySlug'),'there is no manual slug control');
 assert.ok(!js.includes('c.slug'),'category cards do not expose the Latin slug');
 assert.ok(!html.includes('id="categorySlug"'),'slug field is not shown to the manager');
 assert.ok(js.includes('description.length>1000'),'category description length is checked before submit');
 assert.ok(js.includes('categoryItems.find(item=>item.id!==editingCategoryId&&(item.name===name||item.slug===slug))'),'duplicate category name/slug is caught before submit');
 assert.ok(js.includes('category_name_or_slug_already_exists'),'duplicate response is translated into a useful manager message');
 const business=fs.readFileSync(path.join(root,'admin-business.js'),'utf8');
 assert.ok(business.includes("error.code === '23505') return res.status(409).json({ ok: false, error: 'category_name_or_slug_already_exists' })"));
 assert.ok(business.includes("known.has(error.message) ? error.message : 'invalid_category_request'"));
});


test('admin catalog shows the validated live 18k gold quote and a stale/unavailable state',()=>{
 const html=fs.readFileSync(path.join(root,'admin-catalog.html'),'utf8');
 const js=fs.readFileSync(path.join(root,'admin-catalog.js'),'utf8');
 for(const id of ['goldQuoteTitle','goldQuotePrice','goldQuoteStatus','goldQuoteObservedAt','refreshGoldQuote'])assert.ok(html.includes('id="'+id+'"'),id);
 assert.ok(js.includes("api('/api/market-quotes/gold-18k'"));
 assert.ok(js.includes("cache:'no-store'"));
 assert.ok(js.includes('gold_quote_stale'));
 assert.ok(js.includes('quoteUnavailableReason(error.reason)'));
 assert.ok(js.includes("quote.is_live===true?'نرخ زنده تأییدشده':'نرخ معتبر ثبت‌شده'"));
 assert.ok(js.includes("$('refreshGoldQuote').addEventListener('click',loadGoldQuote)"));
 assert.ok(js.includes('loadInventoryProducts(),loadGoldQuote()'));
});
