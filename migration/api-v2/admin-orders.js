'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let csrfToken = '', cursor = null, loading = false;
  const labels = {pending:'در انتظار',awaiting_payment:'در انتظار پرداخت',paid:'پرداخت‌شده',processing:'در حال آماده‌سازی',shipped:'ارسال‌شده',completed:'تحویل‌شده',cancelled:'لغوشده',payment_failed:'پرداخت ناموفق'};
  const transitions = {pending:['awaiting_payment','cancelled'],awaiting_payment:['cancelled','payment_failed'],paid:['processing'],processing:['shipped'],shipped:['completed']};
  function message(text,kind=''){ $('notice').textContent=text; $('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url,options={}) {
    const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});
    let body={};try{body=await response.json();}catch(_){}
    if(!response.ok){const e=new Error(body.error||'request_failed');e.status=response.status;throw e;}return body;
  }
  function showWorkspace(){ $('authPanel').hidden=true;$('workspace').hidden=false; }
  function showLogin(){csrfToken='';cursor=null;$('workspace').hidden=true;$('authPanel').hidden=false;}
  function money(value){const n=Number(value);return Number.isSafeInteger(n)?n.toLocaleString('fa-IR')+' تومان':'—';}
  function addText(parent,tag,text,className){const el=document.createElement(tag);el.textContent=text==null?'—':String(text);if(className)el.className=className;parent.append(el);return el;}
  function renderOrder(order){
    const card=document.createElement('article');card.className='order';
    addText(card,'h3','سفارش '+(order.order_number||order.id));
    const meta=document.createElement('div');meta.className='meta';
    [labels[order.status]||order.status,order.customer_name,order.customer_phone,order.customer_email,new Date(order.created_at).toLocaleString('fa-IR')].filter(Boolean).forEach(v=>addText(meta,'span',v));card.append(meta);
    const items=document.createElement('div');items.className='items';addText(items,'strong','اقلام سفارش');
    const list=document.createElement('ul');
    (Array.isArray(order.items)?order.items:[]).forEach(item=>{const li=document.createElement('li');li.textContent=[item.product_name,item.quantity?'تعداد '+item.quantity:null,item.weight_grams?'وزن '+item.weight_grams+' گرم':null,money(item.line_total_toman)].filter(Boolean).join(' · ');list.append(li);});
    if(!list.children.length)addText(items,'p','اقلامی ثبت نشده است.');else items.append(list);card.append(items);
    addText(card,'p','جمع کل: '+money(order.total_toman));
    if(order.shipping_address)addText(card,'p','نشانی ارسال: '+order.shipping_address);
    if(order.customer_note)addText(card,'p','یادداشت مشتری: '+order.customer_note);
    const allowed=transitions[order.status]||[];
    if(allowed.length){const controls=document.createElement('div');controls.className='order-controls';const select=document.createElement('select');select.setAttribute('aria-label','وضعیت جدید سفارش');
      allowed.forEach(status=>{const option=document.createElement('option');option.value=status;option.textContent=labels[status]||status;select.append(option);});
      const button=document.createElement('button');button.type='button';button.textContent='ثبت وضعیت';button.addEventListener('click',()=>updateStatus(order.id,select.value,button));controls.append(select,button);card.append(controls);}
    return card;
  }
  async function loadOrders(append=false){
    if(loading)return;loading=true;$('reloadButton').disabled=true;$('moreButton').disabled=true;
    try{const params=new URLSearchParams({limit:'25'});if($('statusFilter').value)params.set('status',$('statusFilter').value);if(append&&cursor)params.set('cursor',cursor);
      const data=await api('/api/admin/orders?'+params.toString(),{headers:{'X-CSRF-Token':csrfToken}});
      const items=Array.isArray(data.data?.items)?data.data.items:[];
      if(!append)$('orders').replaceChildren();items.forEach(item=>$('orders').append(renderOrder(item)));
      cursor=data.data?.next_cursor||null;$('moreButton').hidden=!cursor;
      if(!items.length&&!append)addText($('orders'),'p','سفارشی برای این فیلتر وجود ندارد.','muted');
      message(items.length?'تعداد '+items.length+' سفارش دریافت شد.':'فهرست سفارش‌ها به‌روز شد.','success');
    }catch(error){message('دریافت سفارش‌ها ناموفق بود: '+error.message,'error');if(error.status===401||error.status===403)showLogin();}
    finally{loading=false;$('reloadButton').disabled=false;$('moreButton').disabled=false;}
  }
  async function updateStatus(orderId,status,button){
    const totp=$('actionTotp').value.trim();if(!/^\d{6}$/.test(totp))return message('کد شش‌رقمی MFA را وارد کنید.','error');
    button.disabled=true;
    try{const proofData=await api('/api/admin-auth/mfa/step-up',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},body:JSON.stringify({scope:'orders.status',totp})});
      $('actionTotp').value='';
      await api('/api/admin/orders/'+encodeURIComponent(orderId)+'/status',{method:'PATCH',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken,'X-Admin-Step-Up':proofData.proof},body:JSON.stringify({status})});
      message('وضعیت سفارش به‌روزرسانی شد.','success');await loadOrders(false);
    }catch(error){message('تغییر وضعیت انجام نشد: '+error.message,'error');}
    finally{button.disabled=false;}
  }
  let pendingEmail='';
  async function requestEmailOtp(){const email=$('adminEmail').value.trim().toLowerCase();try{await api('/api/admin-auth/login/request',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})});pendingEmail=email;$('emailOtpVerifyForm').hidden=false;message('اگر این ایمیل متعلق به مدیر فعال باشد، کد ورود ارسال می‌شود. صندوق ورودی را بررسی کنید.','success');}catch(error){message(error.message==='resend_cooldown'?'برای ارسال مجدد باید کمی صبر کنید.':'ارسال کد ایمیل ناموفق بود: '+error.message,'error');}}
  $('emailOtpRequestForm').addEventListener('submit',async e=>{e.preventDefault();await requestEmailOtp();});
  $('resendEmailOtpButton').addEventListener('click',requestEmailOtp);
  $('emailOtpVerifyForm').addEventListener('submit',async e=>{e.preventDefault();try{const data=await api('/api/admin-auth/login/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:pendingEmail,code:$('emailOtp').value.trim(),totp:$('loginTotp').value.trim()})});csrfToken=data.csrfToken;$('emailOtp').value='';$('loginTotp').value='';showWorkspace();await loadOrders(false);}catch(error){$('emailOtp').value='';$('loginTotp').value='';message('ورود ناموفق بود؛ کد ایمیل یا Google Authenticator را بررسی کنید. '+error.message,'error');}});
  $('reloadButton').addEventListener('click',()=>loadOrders(false));$('moreButton').addEventListener('click',()=>loadOrders(true));
  $('statusFilter').addEventListener('change',()=>{cursor=null;loadOrders(false);});
  $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});}catch(_){}showLogin();message('از پنل خارج شدید.');});
})();