'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let csrfToken = '';
  let lastUploadedUrl = '';
  function message(text, kind=''){ $('notice').textContent=text; $('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url, options={}) {
    const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});
    let body={}; try{body=await response.json();}catch(_){}
    if(!response.ok){const e=new Error(body.error||'request_failed');e.status=response.status;throw e;}
    return body;
  }
  function showWorkspace(){ $('authPanel').hidden=true; $('workspace').hidden=false; }
  function showLogin(){ csrfToken=''; $('workspace').hidden=true; $('authPanel').hidden=false; }
  async function getStepUpProof(scope){
    const code=$('actionTotp').value.trim();
    if(!/^\\d{6}$/.test(code))throw new Error('کد شش‌رقمی MFA را وارد کنید.');
    try{
      const data=await api('/api/admin-auth/mfa/step-up',{method:'POST',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken},
        body:JSON.stringify({scope,totp:code})});
      return data.proof;
    }finally{$('actionTotp').value='';}
  }
  async function loadContent(){
    const data=await api('/api/site-content');
    const content=data.content&&typeof data.content==='object'&&!Array.isArray(data.content)?data.content:{};
    $('contentJson').value=JSON.stringify(content,null,2);
    message('محتوای ذخیره‌شده دریافت شد.','success');
  }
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
      await loadContent();
    } catch (error) {
      $('adminPassword').value = '';
      $('loginTotp').value = '';
      message('ورود ناموفق بود؛ نام کاربری، رمز عبور یا کد احراز هویت را بررسی کنید. ' + error.message, 'error');
    }
  });
  $('reloadButton').addEventListener('click',async()=>{try{await loadContent();}catch(error){message(error.message,'error');}});
  $('saveButton').addEventListener('click',async()=>{
    let content;try{content=JSON.parse($('contentJson').value);}catch(_){return message('JSON معتبر نیست.','error');}
    if(!content||typeof content!=='object'||Array.isArray(content))return message('ریشه محتوا باید یک شیء JSON باشد.','error');
    try{
      const proof=await getStepUpProof('store_content.write');
      await api('/api/admin/site-content',{method:'PATCH',
        headers:{'Content-Type':'application/json','X-CSRF-Token':csrfToken,'X-Admin-Step-Up':proof},
        body:JSON.stringify({content})});
      message('محتوا با موفقیت در بک‌اند مستقل ذخیره شد.','success');
    }catch(error){message('ذخیره ناموفق بود: '+error.message,'error');}
  });
  $('uploadButton').addEventListener('click',async()=>{
    const file=$('imageFile').files[0];if(!file)return message('ابتدا یک تصویر انتخاب کنید.','error');
    try{
      const proof=await getStepUpProof('media.upload');
      const form=new FormData();form.append('file',file,file.name);
      const data=await api('/api/admin/media',{method:'POST',
        headers:{'X-CSRF-Token':csrfToken,'X-Admin-Step-Up':proof},body:form});
      if(!data.media||!data.media.key)throw new Error('پاسخ بارگذاری فاقد کلید رسانه است.');
      lastUploadedUrl=new URL('/media/'+data.media.key,window.location.origin).href;$('uploadedUrl').textContent=lastUploadedUrl;
      $('copyUrlButton').disabled=false;message('تصویر پاک‌سازی و به WebP تبدیل شد؛ نشانی را در JSON قرار دهید.','success');
    }catch(error){message('بارگذاری ناموفق بود: '+error.message,'error');}
  });
  $('copyUrlButton').addEventListener('click',async()=>{
    if(!lastUploadedUrl)return;
    try{await navigator.clipboard.writeText(new URL(lastUploadedUrl,location.origin).href);message('نشانی تصویر کپی شد.','success');}
    catch(_){message('کپی خودکار در این مرورگر در دسترس نیست. نشانی بالا را دستی کپی کنید.','error');}
  });
  $('logoutButton').addEventListener('click',async()=>{
    try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});}catch(_){}
    showLogin();message('از پنل خارج شدید.');
  });
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return loadContent();}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();
