/* MAHGOLD V110 — real category URLs with browser-history support */
(()=>{'use strict';
  const prefix='/category/';
  const originalOpen=window.openCategoryPage;
  const originalClose=window.closeCategoryPage;
  if(typeof originalOpen!=='function'||typeof originalClose!=='function')return;

  const isCategoryPath=()=>location.pathname.startsWith(prefix);
  const categoryFromPath=()=>{
    if(!isCategoryPath())return '';
    let raw=location.pathname.slice(prefix.length);
    if(raw.endsWith('/'))raw=raw.slice(0,-1);
    if(!raw)return 'همه زیورآلات';
    try{return decodeURIComponent(raw).trim()||'همه زیورآلات';}
    catch(_error){return 'همه زیورآلات';}
  };
  const pathFor=category=>prefix+encodeURIComponent(String(category||'همه زیورآلات').trim()||'همه زیورآلات');

  window.openCategoryPage=function(category){
    const selected=String(category||'همه زیورآلات').trim()||'همه زیورآلات';
    const target=pathFor(selected);
    if(location.pathname!==target){
      const returnTo=location.pathname+location.search+location.hash;
      history.pushState({mahgoldCategory:true,category:selected,returnTo},'',target);
    }
    return originalOpen(selected);
  };
  window.setCat=window.openCategoryPage;

  window.closeCategoryPage=function(){
    if(!isCategoryPath())return originalClose();
    const state=history.state||{};
    if(state.mahgoldCategory&&state.returnTo){
      history.back();
      return;
    }
    history.replaceState({mahgoldHome:true},'','/');
    return originalClose();
  };

  window.addEventListener('popstate',()=>{
    const selected=categoryFromPath();
    if(selected){
      originalOpen(selected);
    }else{
      originalClose();
    }
  });

  const initialCategory=categoryFromPath();
  if(initialCategory){
    history.replaceState({mahgoldCategory:true,category:initialCategory,returnTo:null},'',
      location.pathname+location.search+location.hash);
    originalOpen(initialCategory);
  }
})();
