'use strict';

/*
 * Adds a safe navigation bridge from the legacy admin shell to the
 * independently authenticated media manager. No Supabase session or token
 * is copied to the independent API.
 */
(() => {
  const NAV_SELECTOR = '.admin-shell .admin-side nav';
  const LINK_CLASS = 'mahgold-independent-media-link';

  function resolveTarget() {
    const configured = window.MAHGOLD_MEDIA_ADMIN_URL;
    const apiOrigin = window.MAHGOLD_API_ORIGIN;
    let target;
    try {
      target = configured
        ? new URL(configured, window.location.href)
        : apiOrigin
          ? new URL('/admin/media-gallery', apiOrigin)
          : new URL('/admin/media-gallery', window.location.origin);
    } catch (_) {
      return null;
    }
    if (target.protocol !== 'https:' &&
        !(target.protocol === 'http:' && /^(localhost|127\\.0\\.0\\.1)$/.test(target.hostname))) {
      return null;
    }
    return target.href;
  }

  function install() {
    const nav = document.querySelector(NAV_SELECTOR);
    if (!nav || nav.querySelector('.' + LINK_CLASS)) return;
    const href = resolveTarget();
    if (!href) return;

    const link = document.createElement('a');
    link.className = LINK_CLASS;
    link.href = href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = 'گالری رسانه مستقل ↗';
    link.setAttribute('aria-label', 'باز کردن گالری رسانه با ورود مستقل مدیر');
    nav.appendChild(link);
  }

  function start() {
    install();
    const observer = new MutationObserver(install);
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
