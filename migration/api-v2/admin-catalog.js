'use strict';
(() => {
  const $=id=>document.getElementById(id);
  let csrfToken='',productOffset=0,productHasMore=false,editingProductId=null,editingCategoryId=null,categoryItems=[],galleryItems=[],galleryDirty=false,galleryLoading=false,galleryLoadFailed=false,categoryPreviewObjectUrl=null;
  const limit=25;
  function message(text,kind=''){ $('notice').textContent=text;$('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url,options={}){const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});let body={};try{body=await response.json();}catch(_){}if(!response.ok){const e=new Error(body.error||'request_failed');e.status=response.status;e.reason=body.reason||null;throw e;}return body;}
  function showWorkspace(){ $('authPanel').hidden=true;window.MahgoldAdminSession.setAuthenticated(true);$('workspace').hidden=false; }
  function showLogin(){csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;window.MahgoldAdminSession.setAuthenticated(false);}
  function headers(){return {'X-CSRF-Token':csrfToken};}
  function requestProductStepUp(){
    const dialog=$('productStepUpDialog'),form=$('productStepUpForm'),password=$('productStepUpPassword'),totp=$('productStepUpTotp');
    const feedback=$('productStepUpError'),confirmButton=$('productStepUpConfirm'),cancelButton=$('productStepUpCancel');
    password.value='';totp.value='';feedback.textContent='';
    return new Promise(resolve=>{
      let settled=false;
      const finish=proof=>{
        if(settled)return;settled=true;
        form.removeEventListener('submit',submit);dialog.removeEventListener('cancel',cancel);
        cancelButton.removeEventListener('click',cancelByButton);
        dialog.close();password.value='';totp.value='';resolve(proof);
      };
      const cancel=event=>{event.preventDefault();finish(null);};
      const cancelByButton=()=>finish(null);
      const submit=async event=>{
        event.preventDefault();
        if(!form.reportValidity())return;
        confirmButton.disabled=true;feedback.textContent='در حال تأیید هویت مدیر...';
        try{
          const result=await api('/api/admin-auth/step-up',{
            method:'POST',headers:{'Content-Type':'application/json',...headers()},
            body:JSON.stringify({password:password.value,totp:totp.value})
          });
          if(typeof result.proof!=='string'||result.proof.length<32)throw new Error('invalid_step_up_response');
          finish(result.proof);
        }catch(error){
          const messages={
            invalid_step_up_credentials:'رمز عبور یا کد یک‌بارمصرف معتبر نیست.',
            invalid_step_up_request:'رمز عبور یا کد شش‌رقمی را بررسی کنید.',
            rate_limit_exceeded:'تعداد تلاش‌ها بیش از حد مجاز است؛ کمی بعد دوباره امتحان کنید.',
            admin_session_required:'نشست مدیر منقضی شده است؛ دوباره وارد شوید.',
            csrf_validation_failed:'اعتبار نشست تأیید نشد؛ صفحه را تازه‌سازی کنید.'
          };
          feedback.textContent=messages[error.message]||'تأیید هویت انجام نشد: '+error.message;
          password.value='';totp.value='';password.focus();
        }finally{if(!settled)confirmButton.disabled=false;}
      };
      form.addEventListener('submit',submit);
      dialog.addEventListener('cancel',cancel);
      cancelButton.addEventListener('click',cancelByButton);
      dialog.showModal();password.focus();
    });
  }
  function text(parent,tag,value,cls){const node=document.createElement(tag);node.textContent=value==null?'—':String(value);if(cls)node.className=cls;parent.append(node);return node;}
  function slugifyCategoryName(value){
    const persianDigits='۰۱۲۳۴۵۶۷۸۹',arabicDigits='٠١٢٣٤٥٦٧٨٩';
    const letters={'آ':'a','ا':'a','ب':'b','پ':'p','ت':'t','ث':'s','ج':'j','چ':'ch','ح':'h','خ':'kh','د':'d','ذ':'z','ر':'r','ز':'z','ژ':'zh','س':'s','ش':'sh','ص':'s','ض':'z','ط':'t','ظ':'z','ع':'','غ':'gh','ف':'f','ق':'q','ک':'k','ك':'k','گ':'g','ل':'l','م':'m','ن':'n','و':'v','ه':'h','ة':'h','ی':'y','ي':'y','ى':'y','ء':'','ؤ':'v','ئ':'y','أ':'a','إ':'a'};
    return Array.from(String(value||'').normalize('NFKC').trim().toLowerCase(),ch=>{
      if(persianDigits.includes(ch))return String(persianDigits.indexOf(ch));
      if(arabicDigits.includes(ch))return String(arabicDigits.indexOf(ch));
      if(/[\u064B-\u065F\u0670\u0640]/u.test(ch))return '';
      return Object.prototype.hasOwnProperty.call(letters,ch)?letters[ch]:ch;
    }).join('').replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,64).replace(/-+$/,'');
  }
  function money(v){const n=Number(v);return Number.isSafeInteger(n)?n.toLocaleString('fa-IR')+' تومان':'—';}
  function quoteUnavailableReason(reason){
    const labels={
      gold_quote_missing:'نرخ بازار هنوز دریافت نشده است.',
      gold_quote_invalid_price:'مبلغ نرخ بازار معتبر نیست.',
      gold_quote_invalid_timestamp:'زمان ثبت نرخ معتبر نیست.',
      gold_quote_stale:'نرخ بازار قدیمی است؛ تا دریافت نرخ تازه قابل استفاده نیست.',
      gold_quote_source_live_mismatch:'وضعیت منبع نرخ با قرارداد اعتبارسنجی مطابقت ندارد.'
    };
    return labels[reason]||'نرخ معتبر و تازه‌ای از بازار در دسترس نیست.';
  }
  async function loadGoldQuote(){
    $('goldQuotePrice').textContent='—';
    $('goldQuoteStatus').textContent='در حال دریافت نرخ بازار...';
    $('goldQuoteObservedAt').textContent='زمان آخرین به‌روزرسانی: —';
    try{
      const response=await api('/api/market-quotes/gold-18k',{cache:'no-store'});
      const quote=response.quote||{};
      const price=Number(quote.price_toman);
      const observedAt=new Date(quote.observed_at);
      if(!Number.isSafeInteger(price)||price<=0||!Number.isFinite(observedAt.getTime()))throw new Error('market_quote_unavailable');
      $('goldQuotePrice').textContent=money(price);
      $('goldQuoteStatus').textContent=(quote.is_live===true?'نرخ زنده تأییدشده':'نرخ معتبر ثبت‌شده')+' · منبع: '+String(quote.source||'نامشخص');
      $('goldQuoteObservedAt').textContent='آخرین دریافت: '+observedAt.toLocaleString('fa-IR');
    }catch(error){
      $('goldQuotePrice').textContent='ناموجود';
      $('goldQuoteStatus').textContent=quoteUnavailableReason(error.reason);
      $('goldQuoteObservedAt').textContent='قیمت قطعی خودکار تا دریافت نرخ تازه غیرفعال است.';
    }
  }
  function updatePricingModeUI(){const automatic=$('productPricingMode').value==='auto';$('productPriceField').hidden=automatic;$('productPrice').required=!automatic;$('autoPricingFields').hidden=!automatic;}
  function renderProduct(p){const card=document.createElement('article');card.className='item';text(card,'h3',p.name);text(card,'div',p.category+' · '+(p.is_active?'فعال':'غیرفعال')+' · '+(p.pricing_mode==='manual'?'قیمت دستی':'قیمت خودکار'),'meta');text(card,'p',money(p.price_toman));text(card,'p','وزن '+p.weight_grams+' گرم · عیار '+p.karat+' · موجودی '+p.stock,'meta');const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.type='button';edit.textContent='ویرایش';edit.addEventListener('click',()=>editProduct(p));actions.append(edit);card.append(actions);return card;}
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
  function renderProductGallery(){
    const list=$('productGalleryList');list.replaceChildren();
    galleryItems.forEach((item,index)=>{
      const card=document.createElement('article');card.className='product-gallery-item';
      const image=document.createElement('img');image.className='product-gallery-thumb';image.alt='تصویر محصول '+(index+1);
      image.loading='lazy';image.src='/api/admin/media/'+encodeURIComponent(item.key)+'/content';
      image.addEventListener('error',()=>{image.alt='پیش‌نمایش تصویر در دسترس نیست';},{once:true});
      const details=document.createElement('div');details.className='product-gallery-details';
      text(details,'strong','تصویر '+(index+1));
      text(details,'span',item.width+' × '+item.height+' px','meta');
      const actions=document.createElement('div');actions.className='product-gallery-actions';
      const up=document.createElement('button');up.type='button';up.className='quiet';up.textContent='بالا';up.setAttribute('aria-label','انتقال تصویر '+(index+1)+' به بالا');up.disabled=galleryLoadFailed||index===0;
      up.addEventListener('click',()=>moveProductGalleryImage(index,-1));
      const down=document.createElement('button');down.type='button';down.className='quiet';down.textContent='پایین';down.setAttribute('aria-label','انتقال تصویر '+(index+1)+' به پایین');down.disabled=galleryLoadFailed||index===galleryItems.length-1;
      down.addEventListener('click',()=>moveProductGalleryImage(index,1));
      const remove=document.createElement('button');remove.type='button';remove.className='quiet';remove.textContent='حذف از محصول';remove.setAttribute('aria-label','حذف تصویر '+(index+1)+' از گالری محصول');remove.disabled=galleryLoadFailed;
      remove.addEventListener('click',()=>{galleryItems.splice(index,1);galleryDirty=true;renderProductGallery();});
      actions.append(up,down,remove);details.append(actions);card.append(image,details);list.append(card);
    });
    if(!galleryItems.length)text(list,'p','هنوز تصویری به گالری این محصول متصل نشده است.','muted');
    $('productGalleryStatus').textContent=galleryDirty?'تغییرات گالری پس از ذخیره محصول ثبت می‌شوند.':(editingProductId?'گالری ذخیره‌شده محصول بارگذاری شد.':'برای محصول جدید، ابتدا محصول را ذخیره کنید تا تصاویر به آن متصل شوند.');
  }
  function moveProductGalleryImage(index,delta){
    if(galleryLoadFailed||galleryLoading)return;
    const target=index+delta;if(target<0||target>=galleryItems.length)return;
    [galleryItems[index],galleryItems[target]]=[galleryItems[target],galleryItems[index]];
    galleryDirty=true;renderProductGallery();
  }
  async function loadProductGallery(productId){
    galleryLoading=true;galleryLoadFailed=false;$('productGalleryFiles').disabled=true;$('productGalleryStatus').textContent='در حال دریافت تصاویر محصول...';
    try{
      const data=await api('/api/admin/products/'+encodeURIComponent(productId)+'/gallery',{headers:headers()});
      galleryItems=Array.isArray(data.data?.items)?data.data.items:[];
      galleryDirty=false;renderProductGallery();
    }catch(error){galleryLoadFailed=true;$('productGalleryFiles').disabled=true;renderProductGallery();$('productGalleryStatus').textContent='دریافت گالری ناموفق بود؛ برای جلوگیری از حذف ناخواسته تصاویر، ویرایش گالری تا دریافت مجدد غیرفعال شد: '+error.message;message('دریافت گالری محصول ناموفق بود: '+error.message,'error');}
    finally{galleryLoading=false;if(!galleryLoadFailed)$('productGalleryFiles').disabled=false;}
  }
  async function uploadProductGalleryFiles(){
    if(galleryLoadFailed||galleryLoading){message('تا زمان دریافت موفق گالری، تغییر تصاویر این محصول مجاز نیست.','error');return;}
    const files=Array.from($('productGalleryFiles').files||[]);
    if(!files.length)return;
    for(const file of files){
      try{
        const form=new FormData();form.append('file',file,file.name);
        const result=await api('/api/admin/media',{method:'POST',headers:headers(),body:form});
        const media=result.media;
        if(!media||!Number.isSafeInteger(Number(media.id))||Number(media.id)<=0||typeof media.key!=='string')throw new Error('invalid_media_upload_response');
        galleryItems.push({media_id:Number(media.id),key:media.key,url:'/media/'+media.key,width:media.width,height:media.height,sort_order:galleryItems.length});
        galleryDirty=true;renderProductGallery();
      }catch(error){message('بارگذاری تصویر «'+file.name+'» ناموفق بود: '+error.message,'error');break;}
    }
    $('productGalleryFiles').value='';
    if(galleryDirty)message('تصاویر بارگذاری شدند؛ برای اتصال و ثبت ترتیب، محصول را ذخیره کنید.','success');
  }
  const ISO_RING_SIZES=Array.from({length:36},(_,index)=>41+index);
  const MARKET_BANGLE_SIZES=[0,1,2,3,4,5,6];
  function setProductRingSizes(values=[]){
    const selected=new Set((Array.isArray(values)?values:[]).map(Number).filter(value=>ISO_RING_SIZES.includes(value)));
    $('productRingSizes').querySelectorAll('input[type="checkbox"]').forEach(input=>{input.checked=selected.has(Number(input.value));});
  }
  function setProductBangleSizes(values=[]){
    const selected=new Set((Array.isArray(values)?values:[]).map(Number).filter(value=>MARKET_BANGLE_SIZES.includes(value)));
    $('productBangleSizes').querySelectorAll('input[type="checkbox"]').forEach(input=>{input.checked=selected.has(Number(input.value));});
  }
  function updateRingSizeEditor(){
    const category=$('productCategory').value;
    const isRing=category==='انگشتر';
    const isBangle=category==='النگو';
    $('productRingSizesField').hidden=!isRing;
    $('productBangleSizesField').hidden=!isBangle;
    if(!isRing)setProductRingSizes([]);
    if(!isBangle)setProductBangleSizes([]);
  }
  function resetProductForm(){
    editingProductId=null;galleryItems=[];galleryDirty=false;galleryLoading=false;galleryLoadFailed=false;$('productForm').reset();$('productGalleryFiles').disabled=false;
    populateCategorySelect($('productCategory'),false,false);
    $('productCategory').value=categoryItems.some(c=>c.name==='انگشتر'&&c.is_active)?'انگشتر':(categoryItems.find(c=>c.is_active)?.name||'');
    $('productKarat').value='18';$('productAttributes').value='{}';$('productStock').value='0';$('productActive').checked=true;setProductRingSizes([]);setProductBangleSizes([]);updateRingSizeEditor();
    $('productPricingMode').value='manual';$('productLaborMode').value='percent';$('productLaborValue').value='5.0000';$('productSellerProfit').value='7.0000';$('productCommission').value='0.0000';$('productVat').value='10.0000';updatePricingModeUI();
    $('productEditorTitle').textContent='محصول جدید';$('productGalleryFiles').value='';renderProductGallery();
  }
  function editProduct(p){
    galleryItems=[];galleryDirty=false;galleryLoadFailed=false;$('productGalleryFiles').disabled=true;
    editingProductId=p.id;$('productName').value=p.name||'';if(p.category&&!Array.from($('productCategory').options).some(option=>option.value===p.category)){const legacy=document.createElement('option');legacy.value=p.category;legacy.textContent=p.category+' (دسته غیرفعال یا حذف‌شده)';$('productCategory').append(legacy);}$('productCategory').value=p.category;
    $('productDescription').value=p.description||'';$('productImage').value=p.image_url||'';
    $('productWeight').value=p.weight_grams;$('productKarat').value=p.karat;$('productPrice').value=p.price_toman;
    $('productPricingMode').value=p.pricing_mode||'manual';$('productLaborMode').value=p.labor_mode||'percent';$('productLaborValue').value=p.labor_value||'0.0000';$('productSellerProfit').value=p.seller_profit_percent||'7.0000';$('productCommission').value=p.commission_percent||'0.0000';$('productVat').value=p.vat_percent||'10.0000';updatePricingModeUI();
    $('productStock').value=p.stock;$('productTag').value=p.tag||'';
    $('productAttributes').value=JSON.stringify(p.attributes||{},null,2);$('productActive').checked=p.is_active===true;setProductRingSizes(p.attributes?.ring_sizes||[]);setProductBangleSizes(p.attributes?.bangle_sizes||[]);updateRingSizeEditor();
    $('productGalleryFiles').value='';galleryItems=[];galleryDirty=false;
    $('productEditorTitle').textContent='ویرایش محصول';$('productEditor').hidden=false;
    $('productEditor').scrollIntoView({behavior:'smooth',block:'start'});loadProductGallery(p.id);
  }
  const CATEGORY_MEDIA_KEY=/^([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp)$/i;
  function categoryMediaKey(icon){if(typeof icon!=='string')return null;const match=/^\/media\/([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp)$/i.exec(icon);return match?match[1]:null;}
  function clearCategoryImagePreview(){if(categoryPreviewObjectUrl){URL.revokeObjectURL(categoryPreviewObjectUrl);categoryPreviewObjectUrl=null;}$('categoryImagePreview').replaceChildren();}
  function showCategoryImagePreview(icon){clearCategoryImagePreview();const key=categoryMediaKey(icon);if(key){const image=document.createElement('img');image.className='category-image-preview-thumb';image.alt='پیش‌نمایش تصویر دسته';image.src='/api/admin/media/'+encodeURIComponent(key)+'/content';image.addEventListener('error',()=>{$('categoryImageStatus').textContent='تصویر فعلی قابل دریافت نیست؛ می‌توانید تصویر جدیدی انتخاب کنید.';},{once:true});$('categoryImagePreview').append(image);$('categoryImageStatus').textContent='تصویر فعلی دسته‌بندی';}else{$('categoryImageStatus').textContent=icon?'نماد قبلی دسته حفظ می‌شود؛ با انتخاب تصویر جدید جایگزین خواهد شد.':'برای دسته هنوز تصویری ثبت نشده است.';}}
  function renderCategory(c){const card=document.createElement('article');card.className='item';const key=categoryMediaKey(c.icon);if(key){const image=document.createElement('img');image.className='category-image-card';image.alt='تصویر '+c.name;image.loading='lazy';image.src='/api/admin/media/'+encodeURIComponent(key)+'/content';card.append(image);}text(card,'h3',c.name);text(card,'div',(c.is_active?'فعال':'غیرفعال')+' · ترتیب '+c.sort_order,'meta');if(c.description)text(card,'p',c.description);const actions=document.createElement('div');actions.className='actions';const edit=document.createElement('button');edit.type='button';edit.textContent='ویرایش';edit.addEventListener('click',()=>editCategory(c));actions.append(edit);card.append(actions);return card;}
  function populateCategorySelect(select,includeAll,includeInactive){const current=select.value;select.replaceChildren();const first=document.createElement('option');first.value='';first.textContent=includeAll?'همه دسته‌ها':'انتخاب دسته';select.append(first);for(const c of categoryItems){if(!c.is_active&&!includeInactive)continue;const option=document.createElement('option');option.value=c.name;option.textContent=c.name+(c.is_active?'':' (غیرفعال)');select.append(option);}if(Array.from(select.options).some(option=>option.value===current))select.value=current;else if(!includeAll&&categoryItems.some(c=>c.name==='انگشتر'&&c.is_active))select.value='انگشتر';}
  async function loadCategories(){
    $('categoryList').replaceChildren();
    try{
      const allCategories=[];let offset=0,hasMore=true;
      while(hasMore){
        const params=new URLSearchParams({active:'all',limit:'100',offset:String(offset)});
        const response=await api('/api/admin/categories?'+params.toString(),{headers:headers()});
        const page=response.data?.items||[];
        allCategories.push(...page);
        hasMore=response.data?.has_more===true;
        if(!page.length&&hasMore)throw new Error('admin_category_pagination_stalled');
        offset+=page.length;
        if(hasMore&&offset>100000)throw new Error('admin_category_pagination_limit_exceeded');
      }
      categoryItems=allCategories;
      categoryItems.forEach(c=>$('categoryList').append(renderCategory(c)));
      if(!categoryItems.length)text($('categoryList'),'p','دسته‌ای ثبت نشده است.','muted');
      populateCategorySelect($('productCategoryFilter'),true,true);
      populateCategorySelect($('productCategory'),false,false);
      message(categoryItems.length+' دسته دریافت شد.','success');
    }catch(e){message('دریافت دسته‌ها ناموفق بود: '+e.message,'error');if(e.status===401||e.status===403)showLogin();}
  }
  function showTab(which){const products=which==='products',categories=which==='categories',inventory=which==='inventory',history=which==='inventoryHistory';$('productsPanel').hidden=!products;$('categoriesPanel').hidden=!categories;$('inventoryPanel').hidden=!inventory;$('inventoryHistoryPanel').hidden=!history;$('productsTab').className=products?'selected':'quiet';$('categoriesTab').className=categories?'selected':'quiet';$('inventoryTab').className=inventory?'selected':'quiet';$('inventoryHistoryTab').className=history?'selected':'quiet';if(inventory)loadInventoryProducts();if(history){loadInventoryHistoryProducts();loadInventoryHistory();}}
  function resetCategoryForm(){editingCategoryId=null;$('categoryForm').reset();$('categoryName').value='';$('categoryIcon').value='';$('categoryImageFile').value='';$('categoryImageRemove').checked=false;clearCategoryImagePreview();$('categoryImageStatus').textContent='برای دسته، تصویر واقعی زیورآلات با پس‌زمینه خنثی انتخاب کنید؛ حداکثر حجم ۸ مگابایت.';$('categorySort').value=String((categoryItems.length+1)*10);$('categoryActive').checked=true;$('categoryEditorTitle').textContent='دسته جدید';}
  function editCategory(c){editingCategoryId=c.id;$('categoryName').value=c.name;$('categoryDescription').value=c.description||'';$('categoryIcon').value=c.icon||'';$('categoryImageFile').value='';$('categoryImageRemove').checked=false;showCategoryImagePreview(c.icon||'');$('categorySort').value=c.sort_order;$('categoryActive').checked=c.is_active===true;$('categoryEditorTitle').textContent='ویرایش دسته';$('categoryEditor').hidden=false;$('categoryEditor').scrollIntoView({behavior:'smooth',block:'start'});}
  $('adminPasswordLoginForm').addEventListener('submit', async event => {
    event.preventDefault();
    try {
    const data = await window.MahgoldAdminSession.login({ username: $('adminUsername').value, password: $('adminPassword').value, factor: $('loginTotp').value });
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
  $('productGalleryFiles').addEventListener('change',uploadProductGalleryFiles);
  $('productPricingMode').addEventListener('change',updatePricingModeUI);$('productCategory').addEventListener('change',updateRingSizeEditor);
  $('productForm').addEventListener('submit',async e=>{
    e.preventDefault();
    if(galleryLoading)return message('لطفاً تا پایان دریافت گالری صبر کنید.','error');
    let attributes;try{attributes=JSON.parse($('productAttributes').value||'{}');}catch(_){return message('JSON ویژگی‌ها معتبر نیست.','error');}
    if(!attributes||typeof attributes!=='object'||Array.isArray(attributes))return message('ویژگی‌ها باید یک شیء JSON باشند.','error');
    const category=$('productCategory').value;
    if(category==='انگشتر'){
      attributes.ring_sizes=Array.from($('productRingSizes').querySelectorAll('input:checked')).map(input=>Number(input.value)).filter(value=>ISO_RING_SIZES.includes(value)).sort((a,b)=>a-b);
      delete attributes.bangle_sizes;
    }else if(category==='النگو'){
      attributes.bangle_sizes=Array.from($('productBangleSizes').querySelectorAll('input:checked')).map(input=>Number(input.value)).filter(value=>MARKET_BANGLE_SIZES.includes(value)).sort((a,b)=>a-b);
      delete attributes.ring_sizes;
    }else{
      delete attributes.ring_sizes;
      delete attributes.bangle_sizes;
    }
    const pricingMode=$('productPricingMode').value;
    const payload={name:$('productName').value.trim(),category:$('productCategory').value,description:$('productDescription').value,
      image_url:$('productImage').value.trim()||null,weight_grams:Number($('productWeight').value),karat:Number($('productKarat').value),
      stock:Number($('productStock').value),is_active:$('productActive').checked,
      pricing_mode:pricingMode,tag:$('productTag').value.trim()||null,attributes};
    if(pricingMode==='manual'){
      payload.price_toman=Number($('productPrice').value);
      if(!Number.isSafeInteger(payload.price_toman)||payload.price_toman<0)return message('قیمت دستی باید عدد صحیح معتبر باشد.','error');
    }else{
      payload.labor_mode=$('productLaborMode').value;
      payload.labor_value=$('productLaborValue').value.trim();
      payload.seller_profit_percent=$('productSellerProfit').value.trim();
      payload.commission_percent=$('productCommission').value.trim();
      payload.vat_percent=$('productVat').value.trim();
      const decimal=/^(0|[1-9][0-9]*)(\.[0-9]{1,4})?$/;
      if(![payload.labor_value,payload.seller_profit_percent,payload.commission_percent,payload.vat_percent].every(value=>decimal.test(value)))return message('مقادیر مالی باید اعشار معتبر با حداکثر چهار رقم پس از ممیز باشند.','error');
      if(payload.vat_percent!=='10.0000'&&payload.vat_percent!=='10')return message('مالیات طبق قرارداد فعلی باید ۱۰ درصد باشد.','error');
    }
    if(!Number.isSafeInteger(payload.stock)||payload.stock<0)return message('موجودی باید عدد صحیح معتبر باشد.','error');
    try{
      const stepUpToken=await requestProductStepUp();
      if(!stepUpToken)return;
      const saved=await api(editingProductId?'/api/admin/products/'+encodeURIComponent(editingProductId):'/api/admin/products',{
        method:editingProductId?'PATCH':'POST',headers:{'Content-Type':'application/json',...headers(),'X-Admin-Step-Up-Token':stepUpToken},body:JSON.stringify(payload)});
      const productId=editingProductId||saved.data?.product_id;
      if(galleryDirty){
        if(!productId)throw new Error('product_saved_but_gallery_needs_manual_recovery');
        await api('/api/admin/products/'+encodeURIComponent(productId)+'/gallery',{
          method:'PUT',headers:{'Content-Type':'application/json',...headers()},
          body:JSON.stringify({media_ids:galleryItems.map(item=>Number(item.media_id))})});
      }
      $('productEditor').hidden=true;resetProductForm();message('محصول و تصاویر آن ذخیره شدند.','success');await loadProducts();
    }catch(err){message('ذخیره محصول یا گالری ناموفق بود: '+err.message,'error');}
  });

  $('newCategory').addEventListener('click',()=>{resetCategoryForm();$('categoryEditor').hidden=false;$('categoryEditor').scrollIntoView({behavior:'smooth'});});
  $('cancelCategory').addEventListener('click',()=>{$('categoryEditor').hidden=true;resetCategoryForm();});
  $('categoryImageFile').addEventListener('change',()=>{const file=$('categoryImageFile').files?.[0];$('categoryImageRemove').checked=false;clearCategoryImagePreview();if(!file){showCategoryImagePreview($('categoryIcon').value);return;}if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){$('categoryImageFile').value='';$('categoryImageStatus').textContent='فقط تصویر JPEG، PNG یا WebP تا حجم ۸ مگابایت مجاز است.';return;}categoryPreviewObjectUrl=URL.createObjectURL(file);const image=document.createElement('img');image.className='category-image-preview-thumb';image.alt='پیش‌نمایش تصویر انتخاب‌شده';image.src=categoryPreviewObjectUrl;$('categoryImagePreview').append(image);$('categoryImageStatus').textContent='تصویر جدید انتخاب شد؛ پس از ذخیره دسته بارگذاری می‌شود.';});
  $('categoryImageRemove').addEventListener('change',()=>{if($('categoryImageRemove').checked){$('categoryImageFile').value='';clearCategoryImagePreview();$('categoryImageStatus').textContent='تصویر فعلی پس از ذخیره دسته از آن جدا می‌شود.';}else{showCategoryImagePreview($('categoryIcon').value);}});
  $('categoryForm').addEventListener('submit',async e=>{e.preventDefault();const name=$('categoryName').value.trim(),slug=slugifyCategoryName(name),description=$('categoryDescription').value,sortOrder=Number($('categorySort').value);if(name.length<2||name.length>80||/[<>\\u0000-\\u001f\\u007f]/u.test(name))return message('عنوان دسته باید بین ۲ تا ۸۰ نویسه و بدون نویسه نامعتبر باشد.','error');if(slug.length<2||slug.length>64||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug))return message('از عنوان این دسته شناسه معتبر ساخته نشد؛ عنوان را دقیق‌تر وارد کنید.','error');if(description.length>1000)return message('توضیحات دسته نباید بیشتر از ۱۰۰۰ نویسه باشد.','error');if(!Number.isSafeInteger(sortOrder)||sortOrder< -100000||sortOrder>100000)return message('ترتیب نمایش باید عدد صحیح بین ۱۰۰۰۰۰- و ۱۰۰۰۰۰ باشد.','error');const duplicate=categoryItems.find(item=>item.id!==editingCategoryId&&(item.name===name||item.slug===slug));if(duplicate)return message('این عنوان یا شناسه قبلاً برای دسته «'+duplicate.name+'» ثبت شده است.','error');try{let icon=$('categoryImageRemove').checked?null:($('categoryIcon').value.trim()||null);const file=$('categoryImageFile').files?.[0];if(file&&!$('categoryImageRemove').checked){const form=new FormData();form.append('file',file,file.name);const uploaded=await api('/api/admin/media',{method:'POST',headers:headers(),body:form});const media=uploaded.media;if(!media||!Number.isSafeInteger(Number(media.id))||Number(media.id)<=0||typeof media.key!=='string'||!CATEGORY_MEDIA_KEY.test(media.key))throw new Error('invalid_category_image_upload_response');icon='/media/'+media.key;}const payload={name,slug,description:$('categoryDescription').value,icon,sort_order:Number($('categorySort').value),is_active:$('categoryActive').checked};await api(editingCategoryId?'/api/admin/categories/'+encodeURIComponent(editingCategoryId):'/api/admin/categories',{method:editingCategoryId?'PATCH':'POST',headers:{'Content-Type':'application/json',...headers()},body:JSON.stringify(payload)});$('categoryEditor').hidden=true;resetCategoryForm();message('دسته و تصویر آن ذخیره شدند.','success');await loadCategories();await loadProducts();}catch(err){const reasons={category_name_or_slug_already_exists:'عنوان یا شناسه این دسته قبلاً ثبت شده است.',invalid_category_name:'عنوان دسته معتبر نیست.',invalid_category_slug:'شناسه خودکار دسته معتبر نیست.',invalid_category_fields:'یکی از فیلدهای دسته خارج از محدوده مجاز است.',invalid_category_request:'اطلاعات ارسالی دسته‌بندی معتبر نیست.'};message('ذخیره دسته یا تصویر آن ناموفق بود: '+(reasons[err.message]||err.message),'error');}});


  let inventoryHistoryOffset=0;
  async function loadInventoryHistoryProducts(){
    const select=$('inventoryHistoryProduct');
    if(select.dataset.loaded==='yes')return;
    try{
      const products=[];let offset=0,hasMore=true;
      while(hasMore){
        const params=new URLSearchParams({limit:'100',offset:String(offset),active:'all'});
        const response=await api('/api/admin/products?'+params.toString(),{headers:headers()});
        const page=response.data?.items||[];
        products.push(...page);
        hasMore=response.data?.has_more===true;
        if(!page.length&&hasMore)throw new Error('admin_inventory_history_product_pagination_stalled');
        offset+=page.length;
        if(hasMore&&offset>100000)throw new Error('admin_inventory_history_product_pagination_limit_exceeded');
      }
      for(const p of products){const o=document.createElement('option');o.value=p.id;o.textContent=p.name;select.append(o);}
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

  $('inventoryAdjustmentForm').addEventListener('submit',async e=>{
    e.preventDefault();
    const productId=$('inventoryProduct').value,units=Number($('inventoryUnits').value),reason=$('inventoryReason').value.trim();
    if(!productId||!Number.isSafeInteger(units)||units<1||units>2147483647||reason.length<1||reason.length>500){
      $('inventoryResult').textContent='محصول، تعداد صحیح مثبت و دلیل معتبر الزامی است.';return;
    }
    const delta=$('inventoryDirection').value==='in'?units:-units;
    try{
      const response=await api('/api/admin/inventory/adjust',{method:'POST',
        headers:{'Content-Type':'application/json',...headers()},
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
  $('refreshGoldQuote').addEventListener('click',loadGoldQuote);
  $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:headers()});}catch(_){}showLogin();message('از پنل خارج شدید.');});
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return Promise.all([loadProducts(),loadCategories(),loadInventoryProducts(),loadGoldQuote()]);}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();
