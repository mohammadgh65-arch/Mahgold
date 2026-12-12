'use strict';
(() => {
 const $=id=>document.getElementById(id);let csrfToken='';
 function notice(text,kind=''){const n=$('loginNotice');n.textContent=text;n.className='notice'+(kind?' '+kind:'');}
 async function api(url,options={}){const r=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});let b={};try{b=await r.json();}catch(_){}if(!r.ok){const e=new Error(b.error||'request_failed');e.status=r.status;throw e;}return b;}
 function showWorkspace(){$('authPanel').hidden=true;$('workspace').hidden=false;$('loginNotice').textContent='';loadSummary();loadStoreSettings();}
 async function loadSummary(){const note=$('summaryNotice');try{const data=await api('/api/admin/dashboard/summary',{method:'GET',headers:{'X-CSRF-Token':csrfToken,Accept:'application/json'}});const d=data.data;const money=v=>{const raw=String(v??'0');if(!/^[0-9]+(?:\.[0-9]{1,2})?$/.test(raw))return'—';const parts=raw.split('.');return new Intl.NumberFormat('fa-IR').format(BigInt(parts[0]))+(parts[1]?'.'+parts[1]:'')+' تومان';};const grams=v=>new Intl.NumberFormat('fa-IR',{maximumFractionDigits:3}).format(Number(v||0))+' گرم';$('todaySales').textContent=money(d.today_sales_toman);$('monthSales').textContent=money(d.month_sales_toman);$('todayWeight').textContent='وزن: '+grams(d.today_weight_grams);$('monthWeight').textContent='وزن: '+grams(d.month_weight_grams);$('newOrders').textContent=new Intl.NumberFormat('fa-IR').format(Number(d.new_orders||0));$('availableUnits').textContent=new Intl.NumberFormat('fa-IR').format(Number(d.available_units||0));$('availableWeight').textContent=grams(d.available_weight_grams);$('outOfStock').textContent=new Intl.NumberFormat('fa-IR').format(Number(d.out_of_stock_products||0));$('gold18k').textContent=d.gold18k?money(d.gold18k.price_toman):'ثبت نشده';$('gold18kStatus').textContent=d.gold18k?(d.gold18k.is_live?'نرخ زنده · ':'نرخ ثبت‌شده · ')+new Date(d.gold18k.observed_at).toLocaleString('fa-IR'):'نرخ در دسترس نیست';$('summaryUpdated').textContent='آخرین دریافت: '+new Date().toLocaleTimeString('fa-IR');note.textContent='';}catch(_){note.textContent='دریافت آمار داشبورد ناموفق بود. نشست مدیر را بررسی و صفحه را تازه‌سازی کنید.';note.className='notice error';}}


 async function loadStoreSettings(){
  const note=$('storeSettingsNotice'),input=$('storeNameInput');
  try{const response=await api('/api/admin/store-settings',{method:'GET',headers:{'X-CSRF-Token':csrfToken,Accept:'application/json'}});
   input.value=String(response.data?.store_name||'');note.textContent=input.value?'نام فعلی فروشگاه دریافت شد.':'نامی برای فروشگاه ثبت نشده است.';note.className='notice';
  }catch(_){note.textContent='دریافت نام فعلی فروشگاه ناموفق بود.';note.className='notice error';}
 }
 $('storeSettingsForm').addEventListener('submit',async e=>{
  e.preventDefault();const button=$('saveStoreNameButton'),name=$('storeNameInput').value.trim(),note=$('storeSettingsNotice');
  if(name.length<2||name.length>120||/[<>\\u0000-\\u001f\\u007f]/.test(name)){note.textContent='نام فروشگاه باید بین ۲ تا ۱۲۰ نویسه و بدون نویسه‌های نامعتبر باشد.';note.className='notice error';return;}
  button.disabled=true;note.textContent='در حال ذخیره…';note.className='notice';
  try{const response=await api('/api/admin/store-settings',{method:'PATCH',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},body:JSON.stringify({store_name:name})});
   input.value=String(response.data?.store_name||name);note.textContent='نام عمومی فروشگاه با موفقیت ذخیره شد.';note.className='notice success';
  }catch(_){note.textContent='ذخیره نام فروشگاه ناموفق بود. نشست مدیر یا دسترسی پایگاه داده را بررسی کنید.';note.className='notice error';}
  finally{button.disabled=false;}
 });
 async function checkInventory(){const button=$('inventoryCheckButton'),result=$('inventoryCheckResult');button.disabled=true;result.textContent='در حال بررسی…';result.className='notice';try{const data=await api('/api/admin/inventory/reconcile',{method:'POST',headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},body:JSON.stringify({apply:false,batchSize:100})});const d=data.data||{};result.textContent='گزارش تکمیل شد؛ '+new Intl.NumberFormat('fa-IR').format(Number(d.issue_count||0))+' مورد نیازمند بررسی شناسایی شد. هیچ تغییری در موجودی یا سفارش‌ها اعمال نشده است.';result.className='notice success';}catch(_){result.textContent='گزارش موجودی دریافت نشد. نشست مدیر یا وضعیت API را بررسی کنید.';result.className='notice error';}finally{button.disabled=false;}}
 window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();}).catch(error=>{if(error.status!==401)notice('بررسی نشست مدیر ناموفق بود: '+error.message,'error');});
 $('loginForm').addEventListener('submit',async e=>{e.preventDefault();const button=$('loginButton');button.disabled=true;notice('در حال ورود…');try{
 const factor=$('loginTotp').value.trim();const payload={username:$('adminUsername').value.trim().toLowerCase(),password:$('adminPassword').value};if(/^[0-9]{6}$/.test(factor))payload.totp=factor;else payload.recoveryCode=factor;const data=await api('/api/admin-auth/login/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 csrfToken=data.csrfToken;$('adminPassword').value='';$('loginTotp').value='';showWorkspace();notice('ورود موفق بود. بخش موردنظر را انتخاب کنید.','success');
 }catch(_){$('loginTotp').value='';notice('ورود انجام نشد. نام کاربری، رمز و کد شش‌رقمی را بررسی کنید.','error');}finally{button.disabled=false;}});
 $('inventoryCheckButton').addEventListener('click',checkInventory);
 $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;notice('از پنل خارج شدید.');}catch(error){notice('خروج انجام نشد: '+error.message,'error');}});
})();
