'use strict';
(() => {
  const NAV_ITEMS = Object.freeze([
    { href: '/admin', label: 'داشبورد' },
    { href: '/admin/catalog', label: 'محصولات و موجودی' },
    { href: '/admin/orders', label: 'سفارش‌ها' },
    { href: '/admin/customers', label: 'مشتریان' },
    { href: '/admin/site-content-editor', label: 'محتوای سایت' },
    { href: '/admin/media-gallery', label: 'گالری تصاویر' }
  ]);

  let adminNavigation = null;

  function installNavigation() {
    const header = document.querySelector('header.topbar');
    if (!header || header.dataset.mahgoldNavigation === 'ready') return;
    header.dataset.mahgoldNavigation = 'ready';

    const oldNav = header.querySelector('nav');
    const nav = document.createElement('nav');
    nav.className = 'mahgold-admin-navigation';
    adminNavigation = nav;
    nav.setAttribute('aria-label', 'بخش‌های پنل مدیریت');
    const authPanel = document.getElementById('authPanel');
    const syncNavigationVisibility = () => { nav.hidden = Boolean(authPanel && !authPanel.hidden); };
    syncNavigationVisibility();
    if (authPanel && typeof MutationObserver === 'function') {
      new MutationObserver(syncNavigationVisibility).observe(authPanel, { attributes: true, attributeFilter: ['hidden'] });
    }

    const currentPath = window.location.pathname.replace(/\/$/, '') || '/admin';
    for (const item of NAV_ITEMS) {
      const link = document.createElement('a');
      link.href = item.href;
      link.textContent = item.label;
      const targetPath = item.href.replace(/\/$/, '') || '/admin';
      if (currentPath === targetPath) link.setAttribute('aria-current', 'page');
      nav.appendChild(link);
    }

    if (oldNav) oldNav.replaceWith(nav);
    else header.appendChild(nav);

    if (!document.getElementById('mahgold-admin-navigation-style')) {
      const style = document.createElement('style');
      style.id = 'mahgold-admin-navigation-style';
      style.textContent = [
        '.mahgold-admin-navigation{display:flex;align-items:center;gap:8px;flex-wrap:wrap;min-width:0;margin-inline-start:auto}',
        '.mahgold-admin-navigation[hidden]{display:none!important}',
        '.mahgold-admin-navigation a{display:inline-flex;align-items:center;justify-content:center;min-height:36px;padding:7px 11px;border:1px solid currentColor;border-radius:9px;color:inherit;text-decoration:none;font:inherit;font-size:12px;line-height:1.5;opacity:.82;white-space:nowrap}',
        '.mahgold-admin-navigation a:hover,.mahgold-admin-navigation a[aria-current=page]{opacity:1;border-width:2px;padding:6px 10px}',
        '.mahgold-admin-navigation a:focus-visible{outline:2px solid currentColor;outline-offset:3px}',
        '@media(max-width:760px){.mahgold-admin-navigation{width:100%;margin:12px 0 0;gap:6px}.mahgold-admin-navigation a{flex:1 1 auto;padding-inline:8px;font-size:11px}}',
        '@media(max-width:390px){.mahgold-admin-navigation a{flex-basis:calc(50% - 6px)}}'
      ].join('');
      document.head.appendChild(style);
    }
  }


  function setAuthenticated(authenticated) {
    if (adminNavigation) adminNavigation.hidden = authenticated !== true;
  }

  async function login({ username, password, factor }) {
    const normalizedUsername = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const suppliedPassword = typeof password === 'string' ? password : '';
    const suppliedFactor = typeof factor === 'string' ? factor.trim() : '';
    if (!normalizedUsername || !suppliedPassword || !suppliedFactor) throw new Error('admin_credentials_required');
    const payload = { username: normalizedUsername, password: suppliedPassword };
    if (/^\d{6}$/.test(suppliedFactor)) payload.totp = suppliedFactor;
    else payload.recoveryCode = suppliedFactor;
    const response = await fetch('/api/admin-auth/login/password', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(payload)
    });
    let body = {};
    try { body = await response.json(); } catch (_) {}
    if (!response.ok || typeof body.csrfToken !== 'string' || !body.csrfToken) {
      const error = new Error(body.error || 'admin_login_failed');
      error.status = response.status;
      throw error;
    }
    return body;
  }

  async function bootstrap() {
    const response = await fetch('/api/admin-auth/csrf', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    });
    let body = {};
    try { body = await response.json(); } catch (_) {}
    if (!response.ok || typeof body.csrfToken !== 'string' || !body.csrfToken) {
      const error = new Error(body.error || 'admin_session_required');
      error.status = response.status;
      throw error;
    }
    return body;
  }

  installNavigation();
  window.MahgoldAdminSession = Object.freeze({ bootstrap, login, setAuthenticated });
})();
