/* MAHGOLD V111 — independent product detail routes; reuses the approved product/pricing/cart renderer */
(()=>{'use strict';
  const prefix='/product/';
  const modal=document.getElementById('productDetailModal');
  const content=document.getElementById('productDetailContent');
  const originalShow=window.showDetails;
  const originalClose=window.closeProductDetails;
  if(!modal||!content||typeof originalShow!=='function'||typeof originalClose!=='function')return;

  let page=null;
  let activeId=null;
  let titleBefore='';
  let waitHandle=null;
  const isProductPath=()=>location.pathname.startsWith(prefix);
  const idFromPath=()=>{
    if(!isProductPath())return '';
    try{return decodeURIComponent(location.pathname.slice(prefix.length).replace(/\/$/,''));}
    catch(_error){return '';}
  };
  const pathFor=id=>prefix+encodeURIComponent(String(id));
  const ensurePage=()=>{
    if(page)return page;
    page=document.createElement('main');
    page.id='mahgoldProductPage';
    page.className='mahgold-product-page';
    page.setAttribute('aria-hidden','true');
    page.innerHTML='<header class="mahgold-product-page-top"><button class="mahgold-product-back" type="button" aria-label="بازگشت">‹ بازگشت</button><span class="mahgold-product-page-brand">MAH<span>GOLD</span></span><a class="mahgold-product-home" href="/">صفحه نخست</a></header><div class="mahgold-product-page-content" id="mahgoldProductPageContent"><div class="mahgold-product-loading">در حال بارگذاری اطلاعات محصول…</div></div>';
    document.body.appendChild(page);
    page.querySelector('.mahgold-product-back').addEventListener('click',()=>window.closeProductDetails());
    return page;
  };
  const hidePage=()=>{
    if(!page)return;
    page.classList.remove('is-visible');
    page.setAttribute('aria-hidden','true');
    if(waitHandle){clearInterval(waitHandle);waitHandle=null;}
    if(!document.querySelector('.modal.show')&&!document.getElementById('categoryPage')?.classList.contains('show'))document.body.style.overflow='';
    if(titleBefore)document.title=titleBefore;
    activeId=null;
  };
  const paint=id=>{
    const p=Array.isArray(products)?products.find(item=>String(item.id)===String(id)):null;
    const root=ensurePage();
    root.classList.add('is-visible');
    root.setAttribute('aria-hidden','false');
    document.body.style.overflow='hidden';
    if(!p){
      root.querySelector('#mahgoldProductPageContent').innerHTML='<div class="mahgold-product-loading" role="status">در حال دریافت اطلاعات محصول…</div>';
      return false;
    }
    originalShow(p.id);
    root.querySelector('#mahgoldProductPageContent').innerHTML=content.innerHTML;
    modal.classList.remove('show');
    modal.setAttribute('aria-hidden','true');
    activeId=String(p.id);
    if(!titleBefore)titleBefore=document.title;
    document.title=String(p.name||'محصول')+' | مه‌گلد';
    return true;
  };
  const showRoute=id=>{
    if(!id)return;
    if(waitHandle){clearInterval(waitHandle);waitHandle=null;}
    if(paint(id))return;
    let attempts=0;
    waitHandle=setInterval(()=>{
      attempts+=1;
      if(paint(id)||attempts>=80){clearInterval(waitHandle);waitHandle=null;
        if(attempts>=80&&!activeId){const target=page&&page.querySelector('#mahgoldProductPageContent');if(target)target.innerHTML='<div class="mahgold-product-loading" role="alert">این محصول در کاتالوگ فعال پیدا نشد.</div>';}
      }
    },100);
  };

  window.showDetails=function(id){
    const value=String(id);
    const target=pathFor(value);
    if(location.pathname!==target){
      const returnTo=location.pathname+location.search+location.hash;
      history.pushState({mahgoldProduct:true,productId:value,returnTo},'',target);
    }
    showRoute(value);
  };
  window.closeProductDetails=function(){
    if(!isProductPath())return originalClose();
    const state=history.state||{};
    if(state.mahgoldProduct&&state.returnTo){history.back();return;}
    history.replaceState({mahgoldHome:true},'','/');
    hidePage();
  };
  window.addEventListener('popstate',()=>{
    const id=idFromPath();
    if(id)showRoute(id);
    else hidePage();
  });

  if(isProductPath()){
    const id=idFromPath();
    history.replaceState({mahgoldProduct:true,productId:id,returnTo:null},'',
      location.pathname+location.search+location.hash);
    showRoute(id);
  }
})();