'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const scalarKeys = ['storeName','slogan','top1','top2','phone','address','footer'];
  const DEFAULT_ATELIER = Object.freeze({
    eyebrow: 'THE MAHGOLD ATELIER',
    title: 'زیبایی در جزئیات',
    subtitle: 'ساخته و انتخاب‌شده با دقت',
    description: 'در انتخاب هر قطعه، کیفیت ساخت، ظرافت طراحی و شفافیت اطلاعات اهمیت دارد.',
    steps: [
      { title: 'انتخاب', description: 'از میان محصولات و دسته‌بندی‌های فعال مه‌گلد، سبک مورد علاقه‌تان را پیدا کنید.' },
      { title: 'بررسی', description: 'مشخصات و اطلاعات هر محصول را پیش از تصمیم‌گیری بررسی کنید.' },
      { title: 'شفافیت', description: 'قیمت‌های وابسته به نرخ روز تنها بر اساس اطلاعات معتبر سامانه نمایش داده می‌شوند.' },
      { title: 'همراهی', description: 'برای انتخاب مناسب، از مسیرهای ارتباطی رسمی فروشگاه راهنمایی بگیرید.' }
    ]
  });
  const ATELIER_FIELDS = [
    ['atelierEyebrow', 'eyebrow'], ['atelierTitle', 'title'],
    ['atelierSubtitle', 'subtitle'], ['atelierDescription', 'description']
  ];
  const DEFAULT_NAV_LINKS = Object.freeze([
    { label: 'خانه', href: '/new-store/' },
    { label: 'فروشگاه', href: '/new-store/shop/' },
    { label: 'مجموعه‌ها', href: '/new-store/shop.html' },
    { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
    { label: 'آتلیه', href: '/new-store/atelier.html' },
    { label: 'طراحی اختصاصی', href: '/new-store/#builder' },
    { label: 'تماس', href: '/new-store/contact.html' }
  ]);
  const DEFAULT_FOOTER_LINKS = Object.freeze({
    home: [
      { label: 'فروشگاه', href: '/new-store/shop/' },
      { label: 'مجموعه‌ها', href: '/new-store/shop.html' },
      { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
      { label: 'آتلیه', href: '/new-store/atelier.html' },
      { label: 'طراحی اختصاصی', href: '#builder' },
      { label: 'تماس', href: '/new-store/contact.html' }
    ],
    shop: [
      { label: 'خانه', href: '/new-store/' },
      { label: 'فروشگاه', href: '/new-store/shop/' },
      { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
      { label: 'آتلیه', href: '/new-store/atelier.html' },
      { label: 'سبد خرید', href: '/new-store/cart.html' },
      { label: 'تماس', href: '/new-store/contact.html' }
    ],
    categories: [
      { label: 'خانه', href: '/new-store/' },
      { label: 'فروشگاه', href: '/new-store/shop/' },
      { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
      { label: 'آتلیه', href: '/new-store/atelier.html' },
      { label: 'تماس', href: '/new-store/contact.html' }
    ],
    atelier: [
      { label: 'خانه', href: '/new-store/' },
      { label: 'فروشگاه', href: '/new-store/shop/' },
      { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
      { label: 'آتلیه', href: '/new-store/atelier.html' },
      { label: 'تماس', href: '/new-store/contact.html' }
    ],
    contact: [
      { label: 'خانه', href: '/new-store/' },
      { label: 'فروشگاه', href: '/new-store/shop/' },
      { label: 'دسته‌بندی‌ها', href: '/new-store/categories.html' },
      { label: 'آتلیه', href: '/new-store/atelier.html' },
      { label: 'تماس', href: '/new-store/contact.html' }
    ]
  });
  const FOOTER_PAGE_LABELS = Object.freeze({
    home: 'صفحه اصلی',
    shop: 'مجموعه‌ها',
    categories: 'دسته‌بندی‌ها',
    atelier: 'آتلیه',
    contact: 'تماس'
  });
  // Keep the category-image editor aligned with the storefront's existing defaults.
  const DEFAULT_CATEGORY_NAMES = Object.freeze([
    'همه زیورآلات','انگشتر','گردنبند','دستبند','النگو','گوشواره',
    'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
  ]);
  let csrfToken = '', content = {};
  const esc = value => String(value ?? '');
  function message(value, kind='') { $('notice').textContent=value; $('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url, options={}) {
    const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});
    let body={}; try{body=await response.json();}catch(_){}
    if(!response.ok){const error=new Error(body.error||'request_failed');error.status=response.status;throw error;}
    return body;
  }
  function showWorkspace(){ $('authPanel').hidden=true;window.MahgoldAdminSession.setAuthenticated(true);$('workspace').hidden=false; }
  function showLogin(){csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;window.MahgoldAdminSession.setAuthenticated(false);}
  function setValue(id,value){$(id).value=typeof value==='string'||typeof value==='number'?String(value):'';}
  function uploadControl(currentUrl,onUploaded,labelText='انتخاب تصویر') {
    const wrap=document.createElement('div');wrap.className='image-control';
    const preview=document.createElement('img');preview.className='image-preview';preview.alt=labelText+'؛ پیش‌نمایش';preview.width=150;preview.height=100;preview.loading='lazy';preview.decoding='async';preview.hidden=true;
    if(typeof currentUrl==='string'&&currentUrl){preview.src=currentUrl;preview.hidden=false;}
    const input=document.createElement('input');input.type='file';input.accept='image/jpeg,image/png,image/webp';input.setAttribute('aria-label',labelText);input.autocomplete='off';
    const button=document.createElement('label');button.className='file-button';button.append(document.createTextNode(labelText),input);
    const url=document.createElement('code');url.className='image-url';url.dir='ltr';url.textContent=currentUrl||'تصویری انتخاب نشده است';
    const status=document.createElement('span');status.className='upload-status';status.setAttribute('role','status');
    input.addEventListener('change',async()=>{
      const file=input.files&&input.files[0];if(!file)return;
      if(file.size>8*1024*1024){status.textContent='حجم فایل نباید بیشتر از ۸ مگابایت باشد.';input.value='';return;}
      status.textContent='در حال بارگذاری تصویر…';input.disabled=true;
      try{
        const form=new FormData();form.append('file',file,file.name);
        const data=await api('/api/admin/media',{method:'POST',headers:{'X-CSRF-Token':csrfToken},body:form});
        if(!data.media||!data.media.key)throw new Error('پاسخ بارگذاری فاقد شناسه تصویر است.');
        const path='/media/'+data.media.key;preview.src=path;preview.hidden=false;url.textContent=path;onUploaded(path);
        status.textContent='تصویر بارگذاری شد.';
      }catch(error){status.textContent='بارگذاری ناموفق: '+error.message;}
      finally{input.disabled=false;input.value='';}
    });
    wrap.append(preview,button,url,status);return wrap;
  }
  function renderHero(){
    const list=$('heroList');list.replaceChildren();
    const images=Array.isArray(content.heroImages)?content.heroImages:[];
    images.slice(0,6).forEach((value,index)=>{
      const card=document.createElement('article');card.className='repeat-card';
      const head=document.createElement('div');head.className='repeat-card-head';
      const title=document.createElement('strong');title.textContent='تصویر اسلاید '+(index+1);
      const remove=document.createElement('button');remove.type='button';remove.className='quiet';remove.textContent='حذف از اسلایدر';
      remove.addEventListener('click',()=>{content.heroImages.splice(index,1);renderHero();});
      head.append(title,remove);card.append(head,uploadControl(value,path=>{content.heroImages[index]=path;}));list.append(card);
    });
    if(!images.length)empty(list,'هنوز تصویری برای اسلایدر ثبت نشده است.');
    $('addHero').disabled=images.length>=6;
  }
  function renderCategories(){
    const list=$('categoryList');list.replaceChildren();
    const categories=Array.isArray(content.categories)&&content.categories.length?content.categories:DEFAULT_CATEGORY_NAMES;
    const images=content.categoryImages&&typeof content.categoryImages==='object'&&!Array.isArray(content.categoryImages)?content.categoryImages:{};
    categories.forEach(name=>{
      const card=document.createElement('article');card.className='repeat-card category-row';
      const title=document.createElement('strong');title.textContent=name;
      card.append(title,uploadControl(images[name]||'',path=>{if(!content.categoryImages||typeof content.categoryImages!=='object'||Array.isArray(content.categoryImages))content.categoryImages={};content.categoryImages[name]=path;},'انتخاب تصویر دسته'));
      list.append(card);
    });
    if(!categories.length)empty(list,'در محتوای فعلی دسته‌ای ثبت نشده است.');
  }
  function renderSpecials(){
    const list=$('specialList');list.replaceChildren();
    const specials=Array.isArray(content.specials)?content.specials:[];
    specials.slice(0,3).forEach((item,index)=>{
      const card=document.createElement('article');card.className='repeat-card';
      const head=document.createElement('div');head.className='repeat-card-head';
      const title=document.createElement('strong');title.textContent='کارت پیشنهاد ویژه '+(index+1);
      const remove=document.createElement('button');remove.type='button';remove.className='quiet';remove.textContent='حذف کارت';remove.addEventListener('click',()=>{content.specials.splice(index,1);renderSpecials();});
      head.append(title,remove);card.append(head);
      const fields=document.createElement('div');fields.className='form-grid';
      for(const [key,label,max] of [['kicker','عنوان کوچک',120],['title','عنوان اصلی',300],['sub','زیرعنوان',500],['category','دسته مرتبط',120]]){
        const wrap=document.createElement('label');wrap.textContent=label;
        const input=document.createElement('input');input.type='text';input.name=`specials[${index}][${key}]`;input.autocomplete='off';input.maxLength=max;input.value=esc(item&&item[key]);
        input.addEventListener('input',()=>{if(!content.specials[index]||typeof content.specials[index]!=='object')content.specials[index]={};content.specials[index][key]=input.value;});
        wrap.append(input);fields.append(wrap);
      }
      card.append(fields,uploadControl(item&&item.image||'',path=>{content.specials[index].image=path;},'انتخاب تصویر کارت'));list.append(card);
    });
    if(!specials.length)empty(list,'هنوز کارت پیشنهاد ویژه‌ای ثبت نشده است.');
    $('addSpecial').disabled=specials.length>=3;
  }
  function empty(parent,label){const p=document.createElement('p');p.className='empty-state';p.textContent=label;parent.append(p);}
  function renderAtelier(){
    const current=content.atelier&&typeof content.atelier==='object'&&!Array.isArray(content.atelier)?content.atelier:{};
    const currentSteps=Array.isArray(current.steps)?current.steps:[];
    content.atelier={
      ...DEFAULT_ATELIER,
      ...current,
      steps:DEFAULT_ATELIER.steps.map((fallback,index)=>({
        ...fallback,
        ...(currentSteps[index]&&typeof currentSteps[index]==='object'&&!Array.isArray(currentSteps[index])?currentSteps[index]:{})
      }))
    };
    ATELIER_FIELDS.forEach(([id,key])=>setValue(id,content.atelier[key]));
    content.atelier.steps.forEach((step,index)=>{
      setValue('atelierStep'+(index+1)+'Title',step.title);
      setValue('atelierStep'+(index+1)+'Description',step.description);
    });
  }
  function ensureNavigationContent(){
    if(!Array.isArray(content.navLinks))content.navLinks=DEFAULT_NAV_LINKS.map(item=>({...item}));
    if(!content.footerLinksByPage||typeof content.footerLinksByPage!=='object'||Array.isArray(content.footerLinksByPage))content.footerLinksByPage={};
    Object.entries(DEFAULT_FOOTER_LINKS).forEach(([page,links])=>{
      if(!Array.isArray(content.footerLinksByPage[page]))content.footerLinksByPage[page]=links.map(item=>({...item}));
    });
  }
  function renderLinkList(container,links,kind,page){
    container.replaceChildren();
    links.slice(0,10).forEach((item,index)=>{
      const card=document.createElement('article');card.className='repeat-card navigation-link-card';
      const head=document.createElement('div');head.className='repeat-card-head';
      const title=document.createElement('strong');title.textContent=(kind==='nav'?'لینک منو ':'لینک فوتر ')+(index+1);
      const actions=document.createElement('div');actions.className='navigation-link-actions';
      const up=document.createElement('button');up.type='button';up.className='quiet';up.textContent='بالا';up.disabled=index===0;
      up.setAttribute('aria-label','انتقال لینک به بالا');
      const down=document.createElement('button');down.type='button';down.className='quiet';down.textContent='پایین';down.disabled=index===links.length-1;
      down.setAttribute('aria-label','انتقال لینک به پایین');
      const remove=document.createElement('button');remove.type='button';remove.className='quiet';remove.textContent='حذف لینک';
      actions.append(up,down,remove);head.append(title,actions);
      const fields=document.createElement('div');fields.className='form-grid';
      const labelWrap=document.createElement('label');labelWrap.textContent='عنوان لینک';
      const labelInput=document.createElement('input');labelInput.type='text';labelInput.maxLength=100;labelInput.autocomplete='off';labelInput.value=typeof item.label==='string'?item.label:'';
      labelInput.addEventListener('input',()=>{item.label=labelInput.value;updatePreview();});
      labelWrap.append(labelInput);
      const hrefWrap=document.createElement('label');hrefWrap.textContent='نشانی لینک';
      const hrefInput=document.createElement('input');hrefInput.type='text';hrefInput.maxLength=2048;hrefInput.autocomplete='off';hrefInput.dir='ltr';hrefInput.value=typeof item.href==='string'?item.href:'';
      hrefInput.placeholder='/new-store/contact.html یا #builder';
      hrefInput.addEventListener('input',()=>{item.href=hrefInput.value;updatePreview();});
      hrefWrap.append(hrefInput);fields.append(labelWrap,hrefWrap);
      const mutate=(operation)=>{const list=kind==='nav'?content.navLinks:content.footerLinksByPage[page];operation(list);renderNavigation();updatePreview();};
      up.addEventListener('click',()=>mutate(list=>{if(index>0)[list[index-1],list[index]]=[list[index],list[index-1]];}));
      down.addEventListener('click',()=>mutate(list=>{if(index<list.length-1)[list[index+1],list[index]]=[list[index],list[index+1]];}));
      remove.addEventListener('click',()=>mutate(list=>{list.splice(index,1);}));
      card.append(head,fields);container.append(card);
    });
    if(!links.length)empty(container,'هنوز لینکی ثبت نشده است.');
  }
  function renderNavigation(){
    ensureNavigationContent();
    renderLinkList($('navLinkList'),content.navLinks,'nav',null);
    const groups=$('footerLinkGroups');groups.replaceChildren();
    Object.entries(FOOTER_PAGE_LABELS).forEach(([page,label])=>{
      const group=document.createElement('section');group.className='navigation-footer-group';
      const heading=document.createElement('div');heading.className='section-heading';
      const titleWrap=document.createElement('div');const title=document.createElement('h4');title.textContent='فوتر '+label;
      const description=document.createElement('p');description.className='muted';description.textContent='ترتیب و نشانی لینک‌های فوتر این صفحه را تنظیم کنید.';
      titleWrap.append(title,description);
      const add=document.createElement('button');add.type='button';add.className='quiet';add.textContent='افزودن لینک';
      const links=content.footerLinksByPage[page];
      add.disabled=links.length>=10;
      add.addEventListener('click',()=>{links.push({label:'',href:''});renderNavigation();updatePreview();});
      heading.append(titleWrap,add);
      const list=document.createElement('div');list.className='repeat-list';
      renderLinkList(list,links,'footer',page);
      group.append(heading,list);groups.append(group);
    });
    $('addNavLink').disabled=content.navLinks.length>=10;
  }
  function render(){
    scalarKeys.forEach(key=>setValue(key,content[key]));
    renderAtelier();
    renderNavigation();
    if(!Array.isArray(content.heroImages))content.heroImages=[];
    if(!Array.isArray(content.specials))content.specials=[];
    renderHero();renderCategories();renderSpecials();updatePreview();
  }
  function collect(){
    scalarKeys.forEach(key=>{const value=$(key).value;if(value)content[key]=value;else delete content[key];});
    return content;
  }
  function updatePreview(){ $('jsonPreview').textContent=JSON.stringify(content,null,2); }
  async function loadContent(){
    const data=await api('/api/site-content');
    content=data.content&&typeof data.content==='object'&&!Array.isArray(data.content)?JSON.parse(JSON.stringify(data.content)):{};
    render();message('محتوای ذخیره‌شده دریافت شد.','success');
  }
  const tabButtons=Array.from(document.querySelectorAll('[data-tab]'));
  const tabPanels=Array.from(document.querySelectorAll('[data-section]'));
  function activateTab(button,moveFocus=false){
    tabButtons.forEach(item=>{
      const active=item===button;
      item.classList.toggle('selected',active);
      item.setAttribute('aria-selected',String(active));
      item.tabIndex=active?0:-1;
    });
    tabPanels.forEach(panel=>{panel.hidden=panel.dataset.section!==button.dataset.tab;});
    if(moveFocus)button.focus();
  }
  tabButtons.forEach((button,index)=>{
    button.addEventListener('click',()=>activateTab(button));
    button.addEventListener('keydown',event=>{
      let next=index;
      if(event.key==='ArrowRight'||event.key==='ArrowDown')next=(index+1)%tabButtons.length;
      else if(event.key==='ArrowLeft'||event.key==='ArrowUp')next=(index-1+tabButtons.length)%tabButtons.length;
      else if(event.key==='Home')next=0;
      else if(event.key==='End')next=tabButtons.length-1;
      else return;
      event.preventDefault();
      activateTab(tabButtons[next],true);
    });
  });
  $('addHero').addEventListener('click',()=>{if(content.heroImages.length>=6)return;content.heroImages.push('');renderHero();});
  $('addNavLink').addEventListener('click',()=>{ensureNavigationContent();if(content.navLinks.length>=10)return;content.navLinks.push({label:'',href:''});renderNavigation();updatePreview();});
  $('addSpecial').addEventListener('click',()=>{if(content.specials.length>=3)return;content.specials.push({kicker:'',title:'',sub:'',category:'',image:''});renderSpecials();});
  scalarKeys.forEach(key=>$(key).addEventListener('input',()=>{content[key]=$(key).value;updatePreview();}));
  ATELIER_FIELDS.forEach(([id,key])=>$(id).addEventListener('input',()=>{
    if(!content.atelier||typeof content.atelier!=='object')content.atelier={};
    content.atelier[key]=$(id).value;updatePreview();
  }));
  [0,1,2,3].forEach(index=>{
    const ensureAtelierStep=()=>{
      if(!content.atelier||typeof content.atelier!=='object'||Array.isArray(content.atelier)){
        content.atelier={...DEFAULT_ATELIER,steps:DEFAULT_ATELIER.steps.map(step=>({...step}))};
      }
      if(!Array.isArray(content.atelier.steps))content.atelier.steps=DEFAULT_ATELIER.steps.map(step=>({...step}));
      if(!content.atelier.steps[index])content.atelier.steps[index]={...DEFAULT_ATELIER.steps[index]};
    };
    $('atelierStep'+(index+1)+'Title').addEventListener('input',()=>{
      ensureAtelierStep();content.atelier.steps[index].title=$('atelierStep'+(index+1)+'Title').value;updatePreview();
    });
    $('atelierStep'+(index+1)+'Description').addEventListener('input',()=>{
      ensureAtelierStep();content.atelier.steps[index].description=$('atelierStep'+(index+1)+'Description').value;updatePreview();
    });
  });
  $('adminPasswordLoginForm').addEventListener('submit',async event=>{
    event.preventDefault();
    try{
      const data=await window.MahgoldAdminSession.login({username:$('adminUsername').value,password:$('adminPassword').value,factor:$('loginTotp').value});
      csrfToken=data.csrfToken;$('adminPassword').value='';$('loginTotp').value='';showWorkspace();await loadContent();
    }catch(error){$('adminPassword').value='';$('loginTotp').value='';message('ورود ناموفق بود؛ اطلاعات مدیر یا کد احراز هویت را بررسی کنید.','error');}
  });
  $('reloadButton').addEventListener('click',async()=>{try{await loadContent();}catch(error){message('بارگذاری ناموفق بود: '+error.message,'error');}});
  $('saveButton').addEventListener('click',async()=>{
    try{
      const payload=collect();
      ensureNavigationContent();
      const allLinks=[...payload.navLinks,...Object.values(payload.footerLinksByPage).flat()];
      if(allLinks.some(item=>!item||typeof item.label!=='string'||!item.label.trim()||typeof item.href!=='string'||!item.href.trim())){
        message('برای هر لینک، عنوان و نشانی را کامل کنید.','error');return;
      }
      if(allLinks.some(item=>item.label.length>100||item.href.length>2048)){
        message('طول عنوان یا نشانی یکی از لینک‌ها بیش از حد مجاز است.','error');return;
      }
      updatePreview();
      await api('/api/admin/site-content',{method:'PATCH',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},body:JSON.stringify({content:payload})});
      message('محتوای فروشگاه با موفقیت ذخیره شد.','success');
    }catch(error){message('ذخیره ناموفق بود: '+error.message,'error');}
  });
  $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});}catch(_){}showLogin();message('از پنل خارج شدید.');});
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return loadContent();}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();