'use strict';
(() => {
  const $=id=>document.getElementById(id);
  const slugs={'انگشتر':'rings','گردنبند':'necklaces','دستبند':'bracelets','النگو':'bangles'};
  let csrfToken='',productOffset=0,productHasMore=false,editingProductId=null,editingCategoryId=null;
  const limit=25;
  function message(text,kind=''){ $('notice').textContent=text;$('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url,options={}){const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});let body={};try{body=await response.json();}catch(_){}if(!response.ok){const e=new Error(body.error||'request_failed');e.status=response.status;throw e;}return body;}
  function showWorkspace(){ $('authPanel').hidden=true;$('workspace').hidden=false; }
  function showLogin(){csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;}
  function headers(){return {'X-CSRF-Token':csrfToken};}
  async function getStepUpProof(scope){
    const code=$('actionTotp').value.trim();
    if(!/^\d{6}$/.test(code))throw new Error('کد شش‌رقمی MFA را وارد کنید.');
    try{
      const data=await api('/api/admin-auth/mfa/step-up',{method:'POST',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        body:JSON.stringify({scope,totp:code})});
      return data.proof;
    }finally{$('actionTotp').value='';}
  }
  function text(parent,tag,value,cls){const node=document.createElement(tag);node.textContent=value==null?'—':String(value);if(cls)node.className=cls;parent.append(node);return node;}
  function money(v){const n=Number(v);return Number.isSafeInteger(n)?n.toLocaleString('fa-IR')+' تومان':'—';}
  function renderProduct(p){const card=document.createElement('article');card.className='item';text(card,'h3',p.name);text(card,'div',p.category+' · '+(p.is_active?'فعال':'غیرفعال')+' · '+(p.pricing_mode==='manual'?'قیمت دستی':'قیمت تأییدنشده'),'meta');text(card,'p',money(p.price_toman));text(card,'p','وزن '+p.weight_grams+' گرم · عیار '+p.karat+' · موجودی '+p.stock,'meta');const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.type='button';edit.textContent='ویرایش';edit.addEventListener('click',()=>editProduct(p));actions.append(edit);card.append(actions);return card;}
  async function loadProducts(){ $('productList').replaceChildren();message('در حال دریافت فهرست محصولات...');try{const q=new URLSearchParams({limit:String(limit),offset:String(productOffset),active:$('productActiveFilter').value});if($('productCategoryFilter').value)q.set('category',$('productCategoryFilter').value);const data=await api('/api/admin/products?'+q,{headers:headers()});const items=data.data?.items||[];items.forEach(p=>$('productList').append(renderProduct(p)));productHasMore=data.data?.has_more===true;$('previousProducts').disabled=productOffset===0;$('nextProducts').disabled=!productHasMore;$('productPage').textContent='صفحه '+(Math.floor(productOffset/limit)+1);if(!items.length)text($('productList'),'p','محصولی برای این فیلتر وجود ندارد.','muted');message(items.length+' محصول دریافت شد.','success');}catch(e){message('دریافت محصولات ناموفق بود: '+e.message,'error');if(e.status===401||e.status===403)showLogin();}}

  async function loadInventoryProducts(){
    const select=$('inventoryProduct');select.replaceChildren();
    const placeholder=document.createElement('option');placeholder.value='';placeholder.textContent='در حال دریافت محصولات...';select.append(placeholder);
    try{
      const products=[];let offset=0,hasMore=true;
      while(hasMore&&offset<=10000){
        const data=await api('/api/admin/products?'+new URLSearchParams({limit:'100',offset:String(offset),active:'all'}),{headers:headers()});
        const page=data.data?.items||[];products.push(...page);hasMore=data.data?.has_more===true;offset+=page.length;
        if(!page.length)break;
      }
      select.replaceChildren();
      const empty=document.createElement('option');empty.value='';empty.textContent='انتخاب محصول';select.append(empty);
      for(const p of products){const option=document.createElement('option');option.value=p.id;option.textContent=p.name+' · موجودی فعلی: '+p.stock;select.append(option);}
      if(!products.length)empty.textContent='محصولی یافت نشد';
    }catch(error){select.replaceChildren();const option=document.createElement('option');option.value='';option.textContent='دریافت محصولات ناموفق بود';select.append(option);message('بارگذاری فهرست موجودی ناموفق بود: '+error.message,'error');}
  }
  function resetProductForm(){editingProductId=null;$('productForm').reset();$('productCategory').value='انگشتر';$('productKarat').value='18';$('productAttributes').value='{}';$('productActive').checked=true;$('productEditorTitle').textContent='محصول جدید';}
  function editProduct(p){editingProductId=p.id;$('productName').value=p.name||'';$('productCategory').value=p.category;$('productDescription').value=p.description||'';$('productImage').value=p.image_url||'';$('productWeight').value=p.weight_grams;$('productKarat').value=p.karat;$('productPrice').value=p.price_toman;$('productStock').value=p.stock;$('productTag').value=p.tag||'';$('productAttributes').value=JSON.stringify(p.attributes||{},null,2);$('productActive').checked=p.is_active===true;$('productEditorTitle').textContent='ویرایش محصول';$('productEditor').hidden=false;$('productEditor').scrollIntoView({behavior:'smooth',block:'start'});}
  function renderCategory(c){const card=document.createElement('article');card.className='item';text(card,'h3',c.name);text(card,'div',c.slug+' · '+(c.is_active?'فعال':'غیرفعال')+' · ترتیب '+c.sort_order,'meta');if(c.description)text(card,'p',c.description);const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.type='button';edit.textContent='ویرایش';edit.addEventListener('click',()=>editCategory(c));actions.append(edit);card.append(actions);return card;}
  async function loadCategories(){ $('categoryList').replaceChildren();try{const data=await api('/api/admin/categories?active=all&limit=100&offset=0',{headers:headers()});const items=data.data?.items||[];items.forEach(c=>$('categoryList').append(renderCategory(c)));if(!items.length)text($('categoryList'),'p','دسته‌ای ثبت نشده است.','muted');message(items.length+' دسته دریافت شد.','success');}catch(e){message('دریافت دسته‌ها ناموفق بود: '+e.message,'error');if(e.status===401||e.status===403)showLogin();}}
  function showTab(which){const products=which==='products',categories=which==='categories',inventory=which==='inventory',history=which==='inventoryHistory';$('productsPanel').hidden=!products;$('categoriesPanel').hidden=!categories;$('inventoryPanel').hidden=!inventory;$('inventoryHistoryPanel').hidden=!history;$('productsTab').className=products?'selected':'quiet';$('categoriesTab').className=categories?'selected':'quiet';$('inventoryTab').className=inventory?'selected':'quiet';$('inventoryHistoryTab').className=history?'selected':'quiet';if(inventory)loadInventoryProducts();if(history){loadInventoryHistoryProducts();loadInventoryHistory();}}
  function resetCategoryForm(){editingCategoryId=null;$('categoryForm').reset();$('categoryName').value='انگشتر';$('categorySlug').value=slugs['انگشتر'];$('categorySort').value='0';$('categoryActive').checked=true;$('categoryEditorTitle').textContent='دسته جدید';}
  function editCategory(c){editingCategoryId=c.id;$('categoryName').value=c.name;$('categorySlug').value=c.slug;$('categoryDescription').value=c.description||'';$('categoryIcon').value=c.icon||'';$('categorySort').value=c.sort_order;$('categoryActive').checked=c.is_active===true;$('categoryEditorTitle').textContent='ویرایش دسته';$('categoryEditor').hidden=false;$('categoryEditor').scrollIntoView({behavior:'smooth',block:'start'});}
  $('adminPasswordLoginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const factor = $('loginTotp').value.trim();
    const payload = {
      username: $('adminUsername').value.trim().toLowerCase(),
      password: $('adminPassword').value
    };
    if (/^\d{6}$/.test(factor)) payload.totp = factor;
    else payload.recoveryCode = factor;
    try {
      const data = await api('/api/admin-auth/login/password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      csrfToken = data.csrfToken;
      $('adminPassword').value = '';
      $('loginTotp').value = '';
      showWorkspace();
      await Promise.all([loadProducts(), loadCategories()]);
    } catch (error) {
      $('loginTotp').value = '';
      message('ورود ناموفق بود؛ نام کاربری، رمز عبور یا کد احراز هویت را بررسی کنید. ' + error.message, 'error');
    }
  });
  $('productsTab').addEventListener('click',()=>showTab('products'));$('categoriesTab').addEventListener('click',()=>showTab('categories'));$('inventoryTab').addEventListener('click',()=>showTab('inventory'));$('inventoryHistoryTab').addEventListener('click',()=>showTab('inventoryHistory'));
  $('reloadProducts').addEventListener('click',loadProducts);$('reloadCategories').addEventListener('click',loadCategories);
  $('productActiveFilter').addEventListener('change',()=>{productOffset=0;loadProducts();});$('productCategoryFilter').addEventListener('change',()=>{productOffset=0;loadProducts();});
  $('previousProducts').addEventListener('click',()=>{productOffset=Math.max(0,productOffset-limit);loadProducts();});$('nextProducts').addEventListener('click',()=>{if(productHasMore){productOffset+=limit;loadProducts();}});
  $('newProduct').addEventListener('click',()=>{resetProductForm();$('productEditor').hidden=false;$('productEditor').scrollIntoView({behavior:'smooth'});});
  $('cancelProduct').addEventListener('click',()=>{$('productEditor').hidden=true;resetProductForm();});
  $('productForm').addEventListener('submit',async e=>{e.preventDefault();let attributes;try{attributes=JSON.parse($('productAttributes').value||'{}');}catch(_){return message('JSON ویژگی‌ها معتبر نیست.','error');}if(!attributes||typeof attributes!=='object'||Array.isArray(attributes))return message('ویژگی‌ها باید یک شیء JSON باشند.','error');const payload={name:$('productName').value.trim(),category:$('productCategory').value,description:$('productDescription').value,image_url:$('productImage').value.trim()||null,weight_grams:Number($('productWeight').value),karat:Number($('productKarat').value),price_toman:Number($('productPrice').value),stock:Number($('productStock').value),is_active:$('productActive').checked,pricing_mode:'manual',tag:$('productTag').value.trim()||null,attributes};if(!Number.isSafeInteger(payload.price_toman)||!Number.isSafeInteger(payload.stock))return message('قیمت و موجودی باید عدد صحیح معتبر باشند.','error');try{const proof=await getStepUpProof('product.catalog');await api(editingProductId?'/api/admin/products/'+encodeURIComponent(editingProductId):'/api/admin/products',{method:editingProductId?'PATCH':'POST',headers:{'Content-Type':'application/json',...headers(),'X-Admin-Step-Up':proof},body:JSON.stringify(payload)});$('productEditor').hidden=true;resetProductForm();message('محصول ذخیره شد.','success');await loadProducts();}catch(err){message('ذخیره محصول ناموفق بود: '+err.message,'error');}});
  $('newCategory').addEventListener('click',()=>{resetCategoryForm();$('categoryEditor').hidden=false;$('categoryEditor').scrollIntoView({behavior:'smooth'});});
  $('cancelCategory').addEventListener('click',()=>{$('categoryEditor').hidden=true;resetCategoryForm();});
  $('categoryName').addEventListener('change',()=>{$('categorySlug').value=slugs[$('categoryName').value]||'';});
  $('categoryForm').addEventListener('submit',async e=>{e.preventDefault();const name=$('categoryName').value;const payload={name,slug:slugs[name],description:$('categoryDescription').value,icon:$('categoryIcon').value.trim()||null,sort_order:Number($('categorySort').value),is_active:$('categoryActive').checked};if(!Number.isSafeInteger(payload.sort_order))return message('ترتیب نمایش باید عدد صحیح باشد.','error');try{const proof=await getStepUpProof('category.catalog');await api(editingCategoryId?'/api/admin/categories/'+encodeURIComponent(editingCategoryId):'/api/admin/categories',{method:editingCategoryId?'PATCH':'POST',headers:{'Content-Type':'application/json',...headers(),'X-Admin-Step-Up':proof},body:JSON.stringify(payload)});$('categoryEditor').hidden=true;resetCategoryForm();message('دسته ذخیره شد.','success');await loadCategories();}catch(err){message('ذخیره دسته ناموفق بود: '+err.message,'error');}});


  let inventoryHistoryOffset=0;
  async function loadInventoryHistoryProducts(){
    const select=$('inventoryHistoryProduct');
    if(select.dataset.loaded==='yes')return;
    try{
      const data=await api('/api/admin/products?'+new URLSearchParams({limit:'100',offset:'0',active:'all'}),{headers:headers()});
      for(const p of data.data?.items||[]){const o=document.createElement('option');o.value=p.id;o.textContent=p.name;select.append(o);}
      select.dataset.loaded='yes';
    }catch(error){message('دریافت فهرست محصولات برای سوابق ناموفق بود: '+error.message,'error');}
  }
  async function loadInventoryHistory(){
    const body=$('inventoryHistoryRows');body.replaceChildren();
    const params=new URLSearchParams({limit:'50',offset:String(inventoryHistoryOffset)});
    if($('inventoryHistoryProduct').value)params.set('product_id',$('inventoryHistoryProduct').value);
    try{
      const response=await api('/api/admin/inventory/adjustments?'+params.toString(),{headers:headers()});
      const data=response.data||{},items=data.items||[];
      for(const item of items){
        const tr=document.createElement('tr');
        const date=new Date(item.created_at);
        const cells=[date.toLocaleString('fa-IR'),item.product_name,item.delta_units>0?'ورود':'خروج',
          Math.abs(item.delta_units).toLocaleString('fa-IR'),Number(item.stock_before).toLocaleString('fa-IR'),
          Number(item.stock_after).toLocaleString('fa-IR'),item.admin_email,item.reason];
        for(const value of cells){const td=document.createElement('td');td.textContent=String(value??'—');tr.append(td);}
        body.append(tr);
      }
      if(!items.length){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=8;td.textContent='سابقه‌ای برای این فیلتر ثبت نشده است.';tr.append(td);body.append(tr);}
      $('previousInventoryHistory').disabled=inventoryHistoryOffset===0;
      $('nextInventoryHistory').disabled=!data.has_more;
      $('inventoryHistoryPage').textContent='صفحه '+(Math.floor(inventoryHistoryOffset/50)+1)+' · مجموع '+Number(data.total||0).toLocaleString('fa-IR')+' رکورد';
    }catch(error){const tr=document.createElement('tr'),td=document.createElement('td');td.colSpan=8;td.textContent='دریافت سوابق ناموفق بود: '+error.message;tr.append(td);body.append(tr);message('دریافت دفتر گردش ناموفق بود: '+error.message,'error');}
  }
  $('reloadInventoryHistory').addEventListener('click',()=>{inventoryHistoryOffset=0;loadInventoryHistory();});
  $('inventoryHistoryProduct').addEventListener('change',()=>{inventoryHistoryOffset=0;loadInventoryHistory();});
  $('previousInventoryHistory').addEventListener('click',()=>{inventoryHistoryOffset=Math.max(0,inventoryHistoryOffset-50);loadInventoryHistory();});
  $('nextInventoryHistory').addEventListener('click',()=>{inventoryHistoryOffset+=50;loadInventoryHistory();});
\n  $('inventoryAdjustmentForm').addEventListener('submit',async e=>{
    e.preventDefault();
    const productId=$('inventoryProduct').value,units=Number($('inventoryUnits').value),reason=$('inventoryReason').value.trim();
    if(!productId||!Number.isSafeInteger(units)||units<1||units>2147483647||reason.length<1||reason.length>500){
      $('inventoryResult').textContent='محصول، تعداد صحیح مثبت و دلیل معتبر الزامی است.';return;
    }
    const delta=$('inventoryDirection').value==='in'?units:-units;
    try{
      const proof=await getStepUpProof('inventory.adjust');
      const response=await api('/api/admin/inventory/adjust',{method:'POST',
        headers:{'Content-Type':'application/json',...headers(),'X-Admin-Step-Up':proof},
        body:JSON.stringify({product_id:productId,delta_units:delta,reason})});
      const data=response.data;
      $('inventoryResult').textContent='ثبت موفق؛ موجودی قبل: '+Number(data.stock_before).toLocaleString('fa-IR')+
        ' · موجودی بعد: '+Number(data.stock_after).toLocaleString('fa-IR')+
        ' · شناسه ثبت: '+data.adjustment_id;
      $('inventoryResult').className='notice success';
      $('inventoryUnits').value='';$('inventoryReason').value='';
      await Promise.all([loadInventoryProducts(),loadProducts()]);
      message('گردش موجودی با موفقیت ثبت شد.','success');
    }catch(error){
      $('inventoryResult').textContent='ثبت گردش ناموفق بود: '+error.message;
      $('inventoryResult').className='notice error';
      message('ثبت گردش موجودی ناموفق بود: '+error.message,'error');
    }
  });
  $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:headers()});}catch(_){}showLogin();message('از پنل خارج شدید.');});
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return Promise.all([loadProducts(),loadCategories(),loadInventoryProducts()]);}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();
