'use strict';

/*
 * Mahgold customer identity bridge.
 * Loaded after the legacy storefront scripts. It replaces only customer
 * authentication, customer session restoration, cart persistence and order
 * history. Admin authentication/catalog and checkout/payment are untouched.
 */
(() => {
  // Fail closed until an explicit, reviewed rollout enables the customer bridge.
  if (typeof window === 'undefined' || window.MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED !== true) return;

  const API = '/api';
  const GUEST_KEY = 'mahgold_guest_cart_v1';
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  let csrfToken = '';
  let otpDestination = '';
  let otpRequested = false;
  let remoteIds = new Set();
  let syncQueue = Promise.resolve();

  const status = () => document.getElementById('customerAuthStatus');
  const submit = () => document.getElementById('customerAuthSubmit');
  const phoneField = () => document.getElementById('customerPhone');
  const codeField = () => document.getElementById('customerPassword');

  function normalizeIranianPhone(value) {
    let phone = String(value || '').trim().replace(/[\s()-]/g, '');
    if (/^09\d{9}$/.test(phone)) phone = '+98' + phone.slice(1);
    else if (/^00989\d{9}$/.test(phone)) phone = '+98' + phone.slice(4);
    else if (/^989\d{9}$/.test(phone)) phone = '+' + phone;
    return /^\+989\d{9}$/.test(phone) ? phone : null;
  }

  async function request(path, options = {}) {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.csrf) {
      if (!csrfToken) throw new Error('نشست امن مشتری نیاز به تازه‌سازی دارد؛ دوباره وارد شوید.');
      headers['X-CSRF-Token'] = csrfToken;
    }
    const response = await fetch(API + path, {
      method: options.method || 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body)
    });
    let payload = {};
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) {
      const messages = {
        otp_delivery_not_configured: 'سرویس ارسال پیامک هنوز انتخاب و پیکربندی نشده است.',
        otp_delivery_failed: 'ارسال پیامک انجام نشد؛ تنظیمات سرویس پیامک را بررسی کنید.',
        resend_cooldown: 'برای درخواست کد جدید کمی صبر کنید.',
        rate_limit_exceeded: 'تعداد درخواست‌ها بیش از حد مجاز است؛ بعداً دوباره تلاش کنید.',
        invalid_or_expired_code: 'کد واردشده نادرست است یا اعتبار آن پایان یافته است.',
        authentication_required: 'نشست مشتری معتبر نیست؛ دوباره وارد شوید.',
        csrf_validation_failed: 'اعتبار امنیتی درخواست منقضی شده است؛ دوباره تلاش کنید.'
      };
      throw new Error(messages[payload.error] || 'درخواست ناموفق بود (' + response.status + ').');
    }
    return payload;
  }

  function setStatus(message) {
    const node = status();
    if (node) node.textContent = message || '';
  }

  function configureAuthForm() {
    const form = document.getElementById('customerAuthForm');
    const identifierLabel = document.getElementById('customerIdentifierLabel');
    const nameField = document.getElementById('customerNameField');
    const passwordLabel = codeField()?.closest('label');
    if (!form || !identifierLabel || !passwordLabel) return;

    document.getElementById('customerSignupTab')?.classList.remove('active');
    document.getElementById('customerLoginTab')?.classList.remove('active');
    const tabs = form.previousElementSibling;
    if (tabs?.classList.contains('admin-tabs')) tabs.style.display = 'none';
    if (nameField) {
      nameField.style.display = 'none';
      const nameInput = nameField.querySelector('input');
      if (nameInput) nameInput.required = false;
    }

    const labelText = identifierLabel.firstChild;
    if (labelText && labelText.nodeType === Node.TEXT_NODE) labelText.textContent = 'شماره موبایل';
    phoneField().type = 'tel';
    phoneField().inputMode = 'tel';
    phoneField().autocomplete = 'tel';
    phoneField().placeholder = 'مثلاً 09121234567';

    const code = codeField();
    code.type = 'text';
    code.inputMode = 'numeric';
    code.autocomplete = 'one-time-code';
    code.minLength = 6;
    code.maxLength = 6;
    code.pattern = '[0-9]{6}';
    code.placeholder = 'پس از دریافت پیامک، کد ۶ رقمی را وارد کنید';
    code.required = false;
    code.style.display = 'none';
    if (passwordLabel.firstChild?.nodeType === Node.TEXT_NODE) {
      passwordLabel.firstChild.textContent = 'کد یک‌بارمصرف';
    }
    submit().textContent = 'دریافت کد پیامکی';
    document.querySelector('#customerAuthLoggedOut > p.sub').textContent =
      'برای ورود یا ساخت حساب مشتری، شماره موبایل خود را وارد کنید. کد تأیید برای شما پیامک می‌شود.';
  }

  function showOtpPhase() {
    otpRequested = true;
    codeField().style.display = '';
    codeField().required = true;
    phoneField().readOnly = true;
    submit().textContent = 'تأیید کد و ورود';
    setStatus('کد ۶ رقمی ارسال شد؛ آن را وارد کنید.');
    codeField().focus();
  }

  function showPhonePhase() {
    otpRequested = false;
    otpDestination = '';
    codeField().value = '';
    codeField().style.display = 'none';
    codeField().required = false;
    phoneField().readOnly = false;
    submit().textContent = 'دریافت کد پیامکی';
  }

  function guestCart() {
    try {
      const value = JSON.parse(sessionStorage.getItem(GUEST_KEY) || '[]');
      return Array.isArray(value) ? value : [];
    } catch (_) { return []; }
  }

  function saveGuestCart() {
    sessionStorage.setItem(GUEST_KEY, JSON.stringify(cart));
  }

  async function readRemoteCart() {
    const result = await request('/cart');
    const rows = Array.isArray(result.data) ? result.data : [];
    remoteIds = new Set();
    cart = rows.filter(row => UUID.test(String(row.productId || row.product_id || '')))
      .map(row => {
        const id = String(row.productId || row.product_id);
        remoteIds.add(id);
        return { id, qty: Number(row.quantity) };
      }).filter(row => Number.isInteger(row.qty) && row.qty > 0);
  }

  async function syncRemoteCart() {
    if (!customerSession?.user?.id) return;
    const current = new Map(cart.filter(item => UUID.test(String(item.id)))
      .map(item => [String(item.id), Number(item.qty)]));
    for (const id of remoteIds) {
      if (!current.has(id)) {
        await request('/cart/' + encodeURIComponent(id), { method: 'DELETE', csrf: true });
        remoteIds.delete(id);
      }
    }
    for (const [id, quantity] of current) {
      await request('/cart/' + encodeURIComponent(id), {
        method: 'PUT', csrf: true, body: { quantity }
      });
      remoteIds.add(id);
    }
  }

  function persistCart() {
    if (!customerSession?.user?.id) {
      saveGuestCart();
      return;
    }
    syncQueue = syncQueue.then(syncRemoteCart).catch(error => {
      console.error('Mahgold independent cart sync failed:', error);
      if (typeof toast === 'function') toast('ذخیره آنلاین سبد خرید ناموفق بود؛ تغییرات محلی حفظ شد.');
    });
  }

  function renderCount() {
    const badge = document.getElementById('cartCount');
    if (!badge) return;
    const count = cart.reduce((sum, item) => sum + Number(item.qty || 0), 0);
    badge.textContent = typeof fmt === 'function' ? fmt(count) : String(count);
    badge.setAttribute('aria-label', 'تعداد کالاهای سبد خرید: ' + count);
    badge.classList.toggle('has-items', count > 0);
  }

  function renderCartIfOpen() {
    renderCount();
    if (document.getElementById('cartModal')?.classList.contains('show') &&
        typeof renderCart === 'function') renderCart();
  }

  function mergeGuestCart() {
    const guest = guestCart();
    const merged = new Map(cart.map(item => [String(item.id), Number(item.qty)]));
    for (const item of guest) {
      const id = String(item.id);
      if (!UUID.test(id)) continue;
      const product = products.find(value => String(value.id) === id);
      if (!product || product.is_active === false || Number(product.stock) < 1) continue;
      merged.set(id, Math.min(Number(product.stock), Number(merged.get(id) || 0) + Number(item.qty || 0)));
    }
    cart = Array.from(merged, ([id, qty]) => ({ id, qty }));
    sessionStorage.removeItem(GUEST_KEY);
  }

  function renderOrders() {
    const box = document.getElementById('customerOrderHistory');
    if (!box || !customerSession?.user?.id) return;
    box.textContent = 'در حال دریافت سفارش‌های شما…';
    request('/orders').then(result => {
      const rows = Array.isArray(result.data) ? result.data : [];
      if (!rows.length) {
        box.textContent = 'هنوز سفارشی برای این حساب ثبت نشده است.';
        return;
      }
      const labels = {
        pending: 'در انتظار بررسی', processing: 'در حال آماده‌سازی',
        shipped: 'ارسال‌شده', completed: 'تحویل‌شده', cancelled: 'لغوشده'
      };
      box.textContent = rows.map(order =>
        'سفارش ' + String(order.order_number || order.id || '') +
        ' — ' + (labels[order.status] || 'در حال بررسی')
      ).join(' | ');
    }).catch(error => {
      console.error('Mahgold order history:', error);
      box.textContent = 'دریافت سوابق سفارش در حال حاضر ممکن نیست.';
    });
  }

  function renderCustomer() {
    const logged = !!customerSession?.user?.id;
    document.getElementById('customerAuthLoggedOut').style.display = logged ? 'none' : 'block';
    document.getElementById('customerAuthLoggedIn').style.display = logged ? 'block' : 'none';
    document.getElementById('customerAccountButton').textContent =
      logged ? 'حساب مشتری من' : 'ورود / حساب مشتری';
    if (logged) {
      const identity = customerSession.user.phone || customerSession.user.email || '';
      document.getElementById('customerWelcome').textContent =
        'وارد حساب مشتری شده‌اید: ' + identity;
      renderOrders();
    }
  }

  async function restoreSession() {
    try {
      const me = await request('/auth/me');
      if (!me.user || me.user.role !== 'customer') throw new Error('invalid_customer_session');
      customerSession = { user: me.user };
      const csrf = await request('/auth/csrf');
      csrfToken = csrf.csrfToken;
      await readRemoteCart();
      mergeGuestCart();
      await syncRemoteCart();
      renderCustomer();
      renderCartIfOpen();
    } catch (error) {
      customerSession = null;
      csrfToken = '';
      cart = guestCart();
      renderCustomer();
      renderCartIfOpen();
    }
  }

  async function logout() {
    try {
      if (customerSession?.user?.id && csrfToken) {
        await request('/auth/logout', { method: 'POST', csrf: true, body: {} });
      }
    } catch (error) {
      console.warn('Mahgold customer logout:', error);
    } finally {
      customerSession = null;
      csrfToken = '';
      saveGuestCart();
      renderCustomer();
      renderCartIfOpen();
      showPhonePhase();
      setStatus('');
    }
  }

  async function handleAuthSubmit(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const button = submit();
    button.disabled = true;
    try {
      if (!otpRequested) {
        const phone = normalizeIranianPhone(phoneField().value);
        if (!phone) throw new Error('شماره موبایل معتبر ایران را وارد کنید.');
        otpDestination = phone;
        setStatus('در حال درخواست کد پیامکی…');
        await request('/auth/otp/request', {
          method: 'POST', body: { channel: 'sms', destination: phone }
        });
        showOtpPhase();
      } else {
        const code = codeField().value.trim();
        if (!/^\d{6}$/.test(code)) throw new Error('کد تأیید باید ۶ رقم باشد.');
        setStatus('در حال تأیید کد…');
        const verified = await request('/auth/otp/verify', {
          method: 'POST', body: { channel: 'sms', destination: otpDestination, code }
        });
        if (!verified.user || verified.user.role !== 'customer' || !verified.csrfToken) {
          throw new Error('پاسخ احراز هویت معتبر نیست.');
        }
        csrfToken = verified.csrfToken;
        customerSession = { user: verified.user };
        await readRemoteCart();
        mergeGuestCart();
        await syncRemoteCart();
        renderCustomer();
        renderCartIfOpen();
        setStatus('');
        if (typeof toast === 'function') toast('ورود به حساب مشتری موفق بود.');
        if (cart.length && typeof closeModal === 'function' && typeof openCart === 'function') {
          closeModal('customerAuthModal');
          openCart();
        }
      }
    } catch (error) {
      setStatus('خطا: ' + String(error.message || error));
      if (typeof toast === 'function' && /otp_delivery_not_configured|otp_delivery_failed/.test(String(error.message))) {
        // The inline status remains the authoritative delivery state.
      }
    } finally {
      button.disabled = false;
    }
  }

  function install() {
    configureAuthForm();
    const form = document.getElementById('customerAuthForm');
    if (form) form.addEventListener('submit', handleAuthSubmit, true);

    window.setCustomerAuthMode = function() {
      showPhonePhase();
      setStatus('');
    };
    window.renderCustomerAuth = renderCustomer;
    window.customerLogout = logout;
    window.renderCartCount = renderCount;
    window.save = function() {
      try {
        localStorage.setItem('zarin_products', JSON.stringify(products));
        localStorage.setItem('zarin_orders', JSON.stringify(orders));
        localStorage.setItem('zarin_pricing', JSON.stringify(pricing));
      } catch (_) {}
      persistCart();
    };
    window.addCart = function(id) {
      const product = products.find(item => String(item.id) === String(id));
      if (!product || product.is_active === false || Number(product.stock) < 1) {
        if (typeof toast === 'function') toast('این محصول موجود نیست.');
        return;
      }
      const item = cart.find(value => String(value.id) === String(id));
      if (item) item.qty = Math.min(Number(item.qty) + 1, Number(product.stock));
      else cart.push({ id: product.id, qty: 1 });
      save();
      renderCartIfOpen();
      if (typeof toast === 'function') toast('محصول به سبد خرید اضافه شد.');
    };
    window.changeCartQty = function(id, delta) {
      const item = cart.find(value => String(value.id) === String(id));
      const product = products.find(value => String(value.id) === String(id));
      if (!item || !product) return;
      const next = Number(item.qty) + Number(delta);
      if (next <= 0) cart = cart.filter(value => String(value.id) !== String(id));
      else if (next <= Number(product.stock)) item.qty = next;
      else return typeof toast === 'function' && toast('تعداد انتخابی از موجودی بیشتر است.');
      save();
      renderCartIfOpen();
    };
    window.removeCart = function(id) {
      cart = cart.filter(value => String(value.id) !== String(id));
      save();
      renderCartIfOpen();
    };
    window.mahgoldLoadCustomerOrders = renderOrders;
    restoreSession();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
