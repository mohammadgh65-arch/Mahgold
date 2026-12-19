'use strict';

/*
 * Mahgold customer identity bridge.
 * Loaded after the legacy storefront scripts. It replaces only customer
 * authentication, customer session restoration, cart persistence and order
 * history and server-side checkout. Admin authentication/catalog remain in the independent admin app.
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
        csrf_validation_failed: 'اعتبار امنیتی درخواست منقضی شده است؛ دوباره تلاش کنید.',
        insufficient_stock: 'موجودی یکی از محصولات برای تعداد درخواستی کافی نیست.',
        cart_empty: 'سبد خرید خالی است.',
        product_unavailable: 'یکی از محصولات دیگر قابل سفارش نیست.',
        auto_pricing_parity_unverified: 'قیمت خودکار هنوز تأیید نهایی نشده است؛ سفارش ثبت نشد.',
        idempotency_conflict: 'درخواست ثبت سفارش تکراری یا ناسازگار است؛ سبد را تازه‌سازی کنید.'
      };
      throw new Error(messages[payload.error] || 'درخواست ناموفق بود (' + response.status + ').');
    }
    return payload;
  }

  function setStatus(message) {
    const node = status();
    if (node) node.textContent = message || '';
  }

  let otpShell = null;
  let otpSlots = [];
  let otpMotionTimer = null;
  let otpVerificationAccepted = false;

  function installOtpVisual(code, label) {
    if (!code || !label || otpShell) return;
    if (!document.getElementById('mahgold-otp-motion-styles')) {
      const style = document.createElement('style');
      style.id = 'mahgold-otp-motion-styles';
      style.textContent = `
        #customerAuthModal .field .mahgold-otp-shell{position:relative;display:block;width:100%;min-height:54px;margin-top:7px;direction:ltr}
        #customerAuthModal .field input.mahgold-otp-native{position:absolute!important;inset:0!important;z-index:2!important;width:100%!important;height:54px!important;min-height:54px!important;margin:0!important;padding:0!important;border:0!important;border-radius:10px!important;background:transparent!important;color:transparent!important;caret-color:transparent!important;opacity:.025!important;box-shadow:none!important;outline:none!important;font-size:16px!important;letter-spacing:0!important;cursor:text!important}
        #customerAuthModal .mahgold-otp-slots{display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:7px;width:100%;min-height:54px;direction:ltr;pointer-events:none}
        #customerAuthModal .mahgold-otp-slot{display:grid;place-items:center;min-width:0;height:54px;border:1px solid #80602f;border-radius:10px;background:#100d08;color:#fff4d8;font-size:21px;font-weight:700;line-height:1;transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease,background .18s ease}
        #customerAuthModal .mahgold-otp-slot.is-filled{border-color:#d8b66b;background:linear-gradient(145deg,#241a0d,#171109);box-shadow:inset 0 0 0 1px #d8b66b25,0 0 12px #d8b66b18}
        #customerAuthModal .mahgold-otp-slot.is-current{transform:translateY(-2px);border-color:#f2dfad;box-shadow:0 0 0 2px #d8b66b25,0 5px 15px #0006}
        #customerAuthModal .mahgold-otp-shell.is-error .mahgold-otp-slots{animation:mahgoldOtpShake .38s ease}
        #customerAuthModal .mahgold-otp-shell.is-error .mahgold-otp-slot{border-color:#b77a64}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot{border-color:#f2dfad;background:linear-gradient(145deg,#3a2a12,#1c1409);box-shadow:0 0 15px #d8b66b45;animation:mahgoldOtpSuccess .32s ease both}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot:nth-child(2){animation-delay:.025s}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot:nth-child(3){animation-delay:.05s}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot:nth-child(4){animation-delay:.075s}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot:nth-child(5){animation-delay:.1s}
        #customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot:nth-child(6){animation-delay:.125s}
        @keyframes mahgoldOtpShake{0%,100%{transform:translateX(0)}20%,60%{transform:translateX(-5px)}40%,80%{transform:translateX(5px)}}
        @keyframes mahgoldOtpSuccess{0%{transform:scale(.94)}65%{transform:scale(1.06)}100%{transform:scale(1)}}
        @media(max-width:380px){#customerAuthModal .mahgold-otp-slots{gap:4px}#customerAuthModal .mahgold-otp-slot{height:48px;font-size:18px}}
        @media(prefers-reduced-motion:reduce){#customerAuthModal .mahgold-otp-slot,#customerAuthModal .mahgold-otp-shell.is-error .mahgold-otp-slots,#customerAuthModal .mahgold-otp-shell.is-success .mahgold-otp-slot{animation:none!important;transition:none!important;transform:none!important}}
      `;
      document.head.appendChild(style);
    }

    otpShell = document.createElement('div');
    otpShell.className = 'mahgold-otp-shell';
    otpShell.hidden = true;
    otpShell.setAttribute('dir', 'ltr');
    const slots = document.createElement('div');
    slots.className = 'mahgold-otp-slots';
    slots.setAttribute('aria-hidden', 'true');
    otpSlots = [];
    for (let index = 0; index < 6; index += 1) {
      const slot = document.createElement('span');
      slot.className = 'mahgold-otp-slot';
      slots.appendChild(slot);
      otpSlots.push(slot);
    }
    code.classList.add('mahgold-otp-native');
    code.style.display = '';
    code.setAttribute('aria-label', 'کد یک‌بارمصرف شش‌رقمی');
    label.insertBefore(otpShell, code);
    otpShell.append(code, slots);
    code.addEventListener('input', () => {
      const clean = String(code.value || '').replace(/[^0-9]/g, '').slice(0, 6);
      if (code.value !== clean) code.value = clean;
      renderOtpVisual();
    });
    code.addEventListener('focus', renderOtpVisual);
    code.addEventListener('blur', renderOtpVisual);
    renderOtpVisual();
  }

  function renderOtpVisual() {
    if (!otpShell || !otpSlots.length) return;
    const value = String(codeField()?.value || '').replace(/[^0-9]/g, '').slice(0, 6);
    otpSlots.forEach((slot, index) => {
      slot.textContent = value[index] || '';
      slot.classList.toggle('is-filled', index < value.length);
      slot.classList.toggle('is-current', document.activeElement === codeField() && index === Math.min(value.length, 5));
    });
  }

  function animateOtpState(state) {
    if (!otpShell) return;
    window.clearTimeout(otpMotionTimer);
    otpShell.classList.remove('is-error', 'is-success');
    if (state === 'error' || state === 'success') {
      void otpShell.offsetWidth;
      otpShell.classList.add('is-' + state);
      if (state === 'error') {
        otpMotionTimer = window.setTimeout(() => otpShell?.classList.remove('is-error'), 520);
      }
    }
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
    installOtpVisual(code, passwordLabel);
    if (passwordLabel.firstChild?.nodeType === Node.TEXT_NODE) {
      passwordLabel.firstChild.textContent = 'کد یک‌بارمصرف';
    }
    submit().textContent = 'دریافت کد پیامکی';
    document.querySelector('#customerAuthLoggedOut > p.sub').textContent =
      'برای ورود یا ساخت حساب مشتری، شماره موبایل خود را وارد کنید. کد تأیید برای شما پیامک می‌شود.';
  }

  function showOtpPhase() {
    otpRequested = true;
    otpVerificationAccepted = false;
    codeField().style.display = '';
    if (otpShell) otpShell.hidden = false;
    renderOtpVisual();
    animateOtpState('');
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
    otpVerificationAccepted = false;
    if (otpShell) otpShell.hidden = true;
    animateOtpState('');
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
        otpVerificationAccepted = true;
        animateOtpState('success');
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
      if (otpRequested && !otpVerificationAccepted && codeField()?.value) animateOtpState('error');
      setStatus('خطا: ' + String(error.message || error));
      if (typeof toast === 'function' && /otp_delivery_not_configured|otp_delivery_failed/.test(String(error.message))) {
        // The inline status remains the authoritative delivery state.
      }
    } finally {
      button.disabled = false;
    }
  }

  function createIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return window.crypto.randomUUID();
    }
    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) +
      '-' + hex.slice(16, 20) + '-' + hex.slice(20);
  }

  async function handleCheckoutSubmit(event) {
    event.preventDefault();
    event.stopImmediatePropagation();
    const form = event.currentTarget;
    if (!customerSession?.user?.id) {
      if (typeof closeModal === 'function') closeModal('cartModal');
      if (typeof openCustomerAuth === 'function') openCustomerAuth();
      if (typeof toast === 'function') toast('برای ثبت سفارش ابتدا وارد حساب مشتری شوید.');
      return;
    }
    if (!Array.isArray(cart) || !cart.length) {
      if (typeof toast === 'function') toast('سبد خرید خالی است.');
      return;
    }

    const button = form.querySelector('button[type="submit"],button:not([type])');
    const oldText = button ? button.textContent : '';
    if (button) {
      button.disabled = true;
      button.textContent = 'در حال ثبت امن سفارش…';
    }
    let orderCreated = false;
    try {
      const customerName = String(document.getElementById('buyerName')?.value || '').trim();
      const customerPhone = String(document.getElementById('buyerPhone')?.value || '').trim();
      const shippingAddress = String(document.getElementById('buyerAddress')?.value || '').trim();
      const customerNote = String(document.getElementById('buyerNote')?.value || '').trim();
      if (!customerName || !customerPhone || !shippingAddress) {
        throw new Error('نام، شماره موبایل و نشانی کامل تحویل را وارد کنید.');
      }

      const result = await request('/checkout', {
        method: 'POST',
        csrf: true,
        headers: { 'Idempotency-Key': createIdempotencyKey() },
        body: { customerName, customerPhone, shippingAddress, customerNote }
      });
      const order = result && result.data ? result.data : {};
      orderCreated = true;
      cart = [];
      try {
        await syncRemoteCart();
      } catch (syncError) {
        console.warn('Mahgold checkout succeeded but remote cart cleanup needs retry:', syncError);
      }
      renderCartIfOpen();
      if (typeof form.reset === 'function') form.reset();
      if (typeof closeModal === 'function') closeModal('cartModal');
      const orderNumber = order.order_number || order.orderNumber || order.order_id || order.id;
      const total = Number(order.total_toman ?? order.totalToman);
      const details = [
        orderNumber ? 'شماره ' + String(orderNumber) : '',
        Number.isFinite(total) && total > 0 ? 'مبلغ ' + (typeof fmt === 'function' ? fmt(total) : total.toLocaleString('fa-IR')) + ' تومان' : ''
      ].filter(Boolean).join(' — ');
      if (typeof toast === 'function') {
        toast('سفارش با موفقیت ثبت و موجودی رزرو شد.' + (details ? ' ' + details + '.' : '') + ' پرداخت آنلاین هنوز فعال نیست.');
      }
    } catch (error) {
      console.error('Mahgold independent checkout:', error);
      if (typeof toast === 'function') {
        toast((orderCreated ? 'سفارش ثبت شد، اما پاک‌سازی سبد کامل نشد: ' : 'ثبت سفارش انجام نشد: ') +
          String(error.message || error).slice(0, 220));
      }
    } finally {
      if (button) {
        button.disabled = false;
        button.textContent = oldText || 'ثبت سفارش و رزرو موجودی';
      }
    }
  }

  function install() {
    configureAuthForm();
    const form = document.getElementById('customerAuthForm');
    if (form) form.addEventListener('submit', handleAuthSubmit, true);

    const checkoutForm = document.getElementById('checkoutForm');
    if (checkoutForm) checkoutForm.addEventListener('submit', handleCheckoutSubmit, true);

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

  if (document.getElementById('customerAuthForm') && document.getElementById('checkoutForm')) {
    install();
  } else if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', install, { once: true });
  } else {
    install();
  }
})();
