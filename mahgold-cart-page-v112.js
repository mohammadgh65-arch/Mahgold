/* MAHGOLD V112 — standalone /cart route; preserves the existing cart, customer session and checkout handlers. */
(()=>{
 'use strict';
 const prefix='/cart';
 const legacyOpen=window.openCart;
 const legacyClose=window.closeModal;
 if(typeof legacyOpen!=='function'||typeof legacyClose!=='function')return;
 const isCartPath=()=>location.pathname===prefix||location.pathname===prefix+'/';
 const routeState=()=>history.state||{};
 const show=()=>{
   document.body.classList.add('mahgold-cart-route');
   legacyOpen();
   const modal=document.getElementById('cartModal');
   if(modal){modal.setAttribute('aria-label','سبد خرید مه‌گلد');modal.setAttribute('aria-hidden','false');}
 };
 const hide=()=>{
   const modal=document.getElementById('cartModal');
   if(modal){modal.classList.remove('show');modal.setAttribute('aria-hidden','true');}
   document.body.classList.remove('mahgold-cart-route','mahgold-customer-page');
   document.body.style.overflow='';
 };
 window.openCart=function(){
   if(!isCartPath()){
     const returnTo=location.pathname+location.search+location.hash;
     history.pushState({mahgoldCartRoute:true,returnTo},'','/cart');
   }
   show();
 };
 window.closeModal=function(id){
   if(id!=='cartModal')return legacyClose(id);
   if(isCartPath()){
     if(routeState().mahgoldCartRoute&&routeState().returnTo){history.back();return;}
     history.replaceState({mahgoldCartClosed:true},'','/');
     hide();
     return;
   }
   return legacyClose(id);
 };
 window.addEventListener('popstate',()=>{
   if(isCartPath()){show();return;}
   hide();
 });
 if(isCartPath()){
   history.replaceState({mahgoldCartDirect:true},'',location.pathname+location.search+location.hash);
   show();
 }
 document.addEventListener('keydown',event=>{
   if(event.key==='Escape'&&isCartPath())window.closeModal('cartModal');
 });
})();