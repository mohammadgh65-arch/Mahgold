'use strict';
(() => {
 const $=id=>document.getElementById(id);let csrfToken='';
 function notice(text,kind=''){const n=$('loginNotice');n.textContent=text;n.className='notice'+(kind?' '+kind:'');}
 async function api(url,options={}){const r=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});let b={};try{b=await r.json();}catch(_){}if(!r.ok){const e=new Error(b.error||'request_failed');e.status=r.status;throw e;}return b;}
 function showWorkspace(){$('authPanel').hidden=true;$('workspace').hidden=false;$('loginNotice').textContent='';}
 window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();}).catch(error=>{if(error.status!==401)notice('بررسی نشست مدیر ناموفق بود: '+error.message,'error');});
 $('loginForm').addEventListener('submit',async e=>{e.preventDefault();const button=$('loginButton');button.disabled=true;notice('در حال ورود…');try{
 const factor=$('loginTotp').value.trim();const payload={username:$('adminUsername').value.trim().toLowerCase(),password:$('adminPassword').value};if(/^[0-9]{6}$/.test(factor))payload.totp=factor;else payload.recoveryCode=factor;const data=await api('/api/admin-auth/login/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
 csrfToken=data.csrfToken;$('adminPassword').value='';$('loginTotp').value='';showWorkspace();notice('ورود موفق بود. بخش موردنظر را انتخاب کنید.','success');
 }catch(_){$('loginTotp').value='';notice('ورود انجام نشد. نام کاربری، رمز و کد شش‌رقمی را بررسی کنید.','error');}finally{button.disabled=false;}});
 $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;notice('از پنل خارج شدید.');}catch(error){notice('خروج انجام نشد: '+error.message,'error');}});
})();
