'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let csrfToken = '', offset = 0, total = null, loading = false;
  const limit = 25;
  function message(text,kind=''){ $('notice').textContent=text; $('notice').className='notice'+(kind?' '+kind:''); }
  async function api(url,options={}) {
    const response=await fetch(url,{credentials:'same-origin',...options,headers:{...(options.headers||{})}});
    let body={};try{body=await response.json();}catch(_){}
    if(!response.ok){const e=new Error(body.error||'request_failed');e.status=response.status;throw e;}return body;
  }
  function showWorkspace(){ $('authPanel').hidden=true;$('workspace').hidden=false; }
  function showLogin(){csrfToken='';$('workspace').hidden=true;$('authPanel').hidden=false;}
  function addText(parent,tag,value,cls){const node=document.createElement(tag);node.textContent=value==null||value===''?'—':String(value);if(cls)node.className=cls;parent.append(node);return node;}
  function renderCustomer(customer){
    const card=document.createElement('article');card.className='customer';
    addText(card,'h3',customer.full_name||'بدون نام');
    const contacts=document.createElement('div');contacts.className='contacts';
    addText(contacts,'span',customer.phone||'بدون شماره همراه');
    addText(contacts,'span',customer.email||'بدون ایمیل');
    card.append(contacts);
    const created=customer.created_at?new Date(customer.created_at).toLocaleDateString('fa-IR'):'—';
    addText(card,'p','عضویت: '+created+' · '+(customer.is_active?'حساب فعال':'حساب غیرفعال'),'meta');
    return card;
  }
  async function loadCustomers(){
    if(loading)return;loading=true;$('searchButton').disabled=true;$('reloadButton').disabled=true;
    try{
      const params=new URLSearchParams({limit:String(limit),offset:String(offset)});
      const q=$('customerSearch').value.trim();if(q)params.set('q',q);
      const data=await api('/api/admin/customers?'+params.toString(),{headers:{'X-CSRF-Token':csrfToken}});
      const result=data.data||{},items=Array.isArray(result.items)?result.items:[];
      $('customers').replaceChildren();items.forEach(item=>$('customers').append(renderCustomer(item)));
      total=result.total===null?null:Number(result.total);
      $('customerCount').textContent=total===null?'تعداد این صفحه: '+items.length:'تعداد کل مشتریان: '+total.toLocaleString('fa-IR');
      if(!items.length)addText($('customers'),'p','مشتری‌ای با این مشخصات پیدا نشد.','muted');
      $('previousButton').disabled=offset===0;$('nextButton').disabled=!result.has_more;
      message(items.length+' مشتری دریافت شد.','success');
    }catch(error){message('دریافت فهرست مشتریان ناموفق بود: '+error.message,'error');if(error.status===401||error.status===403)showLogin();}
    finally{loading=false;$('searchButton').disabled=false;$('reloadButton').disabled=false;}
  }
  $('adminPasswordLoginForm').addEventListener('submit',async event=>{
    event.preventDefault();const factor=$('loginTotp').value.trim();
    const payload={username:$('adminUsername').value.trim().toLowerCase(),password:$('adminPassword').value};
    if(/^\\d{6}$/.test(factor))payload.totp=factor;else payload.recoveryCode=factor;
    try{const data=await api('/api/admin-auth/login/password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
      csrfToken=data.csrfToken;$('adminPassword').value='';$('loginTotp').value='';showWorkspace();offset=0;await loadCustomers();
    }catch(error){$('adminPassword').value='';$('loginTotp').value='';message('ورود ناموفق بود؛ اطلاعات مدیر یا کد احراز هویت را بررسی کنید.','error');}
  });
  $('searchButton').addEventListener('click',()=>{offset=0;loadCustomers();});
  $('customerSearch').addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();offset=0;loadCustomers();}});
  $('reloadButton').addEventListener('click',loadCustomers);
  $('previousButton').addEventListener('click',()=>{offset=Math.max(0,offset-limit);loadCustomers();});
  $('nextButton').addEventListener('click',()=>{offset+=limit;loadCustomers();});
  $('logoutButton').addEventListener('click',async()=>{try{await api('/api/admin-auth/logout',{method:'POST',headers:{'X-CSRF-Token':csrfToken}});}catch(_){}showLogin();message('از پنل خارج شدید.');});
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return loadCustomers();}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();