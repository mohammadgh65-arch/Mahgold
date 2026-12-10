'use strict';

(() => {
  const $ = id => document.getElementById(id);
  let csrfToken = '';
  let items = [];
  const notice = $('notice');
  const authPanel = $('authPanel');
  const workspace = $('workspace');

  function message(text, kind = '') {
    notice.textContent = text;
    notice.className = 'notice' + (kind ? ' ' + kind : '');
  }
  async function api(url, options = {}) {
    const response = await fetch(url, {
      credentials: 'same-origin',
      ...options,
      headers: { ...(options.headers || {}) }
    });
    let body = {};
    try { body = await response.json(); } catch (_) {}
    if (!response.ok) {
      const error = new Error(body.error || 'request_failed');
      error.status = response.status;
      throw error;
    }
    return body;
  }
  function showWorkspace() {
    authPanel.hidden = true;
    workspace.hidden = false;
  }
  function showLogin() {
    csrfToken = '';
    workspace.hidden = true;
    authPanel.hidden = false;
  }
  function safeText(value) {
    return typeof value === 'string' ? value : String(value ?? '');
  }
  function createCard(item) {
    const card = document.createElement('article');
    card.className = 'media-card';

    const image = document.createElement('img');
    image.className = 'media-preview';
    image.alt = 'تصویر ' + item.key;
    image.loading = 'lazy';
    image.src = item.url;
    image.addEventListener('error', () => {
      const fallback = document.createElement('div');
      fallback.className = 'preview-fallback';
      fallback.textContent = 'پیش‌نمایش در حال حاضر غیرفعال است';
      image.replaceWith(fallback);
    }, { once: true });
    card.append(image);

    const info = document.createElement('div');
    info.className = 'media-info';
    const key = document.createElement('div');
    key.className = 'media-key';
    key.textContent = safeText(item.key);
    info.append(key);

    const meta = document.createElement('p');
    meta.className = 'meta';
    meta.textContent = safeText(item.width) + ' × ' + safeText(item.height) +
      ' px · ' + (Number(item.bytes || 0) / 1024).toFixed(1) + ' KB';
    info.append(meta);

    const state = document.createElement('p');
    state.className = 'meta' + (item.in_use ? ' used' : '');
    state.textContent = item.in_use ? 'در حال استفاده · حذف مسدود است' : 'آزاد برای استفاده';
    info.append(state);

    const actions = document.createElement('div');
    actions.className = 'card-actions';
    const copy = document.createElement('button');
    copy.type = 'button';
    copy.className = 'button-quiet';
    copy.textContent = 'کپی نشانی';
    copy.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(new URL(item.url, location.origin).href);
        message('نشانی تصویر کپی شد.', 'success');
      } catch (_) { message('کپی نشانی در این مرورگر در دسترس نیست.', 'error'); }
    });
    actions.append(copy);

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'delete-button';
    remove.textContent = 'حذف امن';
    remove.disabled = Boolean(item.in_use);
    remove.addEventListener('click', () => deleteMedia(item.key));
    actions.append(remove);

    info.append(actions);
    card.append(info);
    return card;
  }
  async function loadGallery() {
    $('galleryCount').textContent = 'در حال دریافت فهرست…';
    const data = await api('/api/admin/media?limit=50');
    items = Array.isArray(data.items) ? data.items : [];
    const gallery = $('gallery');
    gallery.replaceChildren();
    for (const item of items) gallery.append(createCard(item));
    $('galleryCount').textContent = items.length + ' تصویر در این صفحه';
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'هنوز تصویری بارگذاری نشده است.';
      gallery.append(empty);
    }
  }
  async function stepUp(scope) {
    const totp = $('actionTotp') ? $('actionTotp').value.trim() : '';
    if (!/^\d{6}$/.test(totp)) throw new Error('کد شش‌رقمی MFA را وارد کنید.');
    const data = await api('/api/admin-auth/mfa/step-up', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({ scope, totp })
    });
    $('actionTotp').value = '';
    return data.proof;
  }
  async function deleteMedia(key) {
    if (!confirm('تصویر ' + key + ' حذف شود؟ این عملیات قابل بازگشت نیست.')) return;
    try {
      const proof = await stepUp('media.delete');
      const result = await api('/api/admin/media/' + encodeURIComponent(key), {
        method: 'DELETE',
        headers: { 'X-CSRF-Token': csrfToken, 'X-Admin-Step-Up': proof }
      });
      message(result.cleanup_pending
        ? 'تصویر از دسترس عمومی خارج شد؛ پاک‌سازی فایل خصوصی نیازمند پیگیری هاست است.'
        : 'تصویر حذف و از دسترس عمومی خارج شد.', 'success');
      await loadGallery();
    } catch (error) {
      message(error.message === 'media_in_use'
        ? 'این تصویر در محتوای سایت یا محصولات استفاده می‌شود و قابل حذف نیست.'
        : 'حذف انجام نشد: ' + error.message, 'error');
    }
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
      await loadGallery();
      message('ورود مدیر موفق بود.', 'success');
    } catch (error) {
      $('adminPassword').value = '';
      $('loginTotp').value = '';
      message('ورود ناموفق بود؛ نام کاربری، رمز عبور یا کد احراز هویت را بررسی کنید. ' + error.message, 'error');
    }
  });
  $('imageFile').addEventListener('change', () => {
    $('fileName').textContent = $('imageFile').files[0]?.name || 'فایلی انتخاب نشده است';
  });

  $('uploadForm').addEventListener('submit', async event => {
    event.preventDefault();
    const file = $('imageFile').files[0];
    if (!file) return message('ابتدا یک تصویر انتخاب کنید.', 'error');
    try {
      const proof = await stepUp('media.upload');
      const form = new FormData();
      form.append('file', file, file.name);
      await api('/api/admin/media', {
        method: 'POST',
        headers: { 'X-CSRF-Token': csrfToken, 'X-Admin-Step-Up': proof },
        body: form
      });
      $('uploadForm').reset();
      $('fileName').textContent = 'فایلی انتخاب نشده است';
      $('actionTotp').value = '';
      message('تصویر با موفقیت پاک‌سازی و به WebP تبدیل شد.', 'success');
      await loadGallery();
    } catch (error) { message('بارگذاری انجام نشد: ' + error.message, 'error'); }
  });

  $('refreshButton').addEventListener('click', async () => {
    try { await loadGallery(); message('فهرست بروزرسانی شد.', 'success'); }
    catch (error) { message('دریافت گالری ناموفق بود: ' + error.message, 'error'); }
  });
  $('logoutButton').addEventListener('click', async () => {
    try {
      await api('/api/admin-auth/logout', {
        method: 'POST', headers: { 'X-CSRF-Token': csrfToken }
      });
    } catch (_) {}
    showLogin();
    message('از پنل خارج شدید.');
  });

  // TOTP is deliberately requested per sensitive action and never persisted.
  const totp = document.createElement('section');
  totp.className = 'panel stack';
  const label = document.createElement('label');
  label.htmlFor = 'actionTotp';
  label.textContent = 'کد MFA برای بارگذاری یا حذف';
  const input = document.createElement('input');
  input.id = 'actionTotp';
  input.inputMode = 'numeric';
  input.maxLength = 6;
  input.placeholder = 'کد شش‌رقمی جدید';
  input.autocomplete = 'one-time-code';
  const totpHint = document.createElement('p');
  totpHint.className = 'hint';
  totpHint.textContent = 'برای هر عملیات حساس، کد جدید MFA را پس از تغییر بازه ۳۰ ثانیه‌ای وارد کنید.';
  totp.append(label, input, totpHint);
  workspace.insertBefore(totp, workspace.querySelector('.upload-panel'));
  window.MahgoldAdminSession.bootstrap().then(data=>{csrfToken=data.csrfToken;showWorkspace();return loadGallery();}).catch(error=>{if(error.status!==401)message('بازیابی نشست مدیر ناموفق بود: '+error.message,'error');});
})();
