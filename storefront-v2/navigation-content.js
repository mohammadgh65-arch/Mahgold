'use strict';
(() => {
  const validHref = value => {
    if (typeof value !== 'string' || !value || value.length > 2048 || /[\u0000-\u001f\u007f]/.test(value)) return false;
    if (value.startsWith('/')) {
      if (value.startsWith('//') || value.includes(String.fromCharCode(92))) return false;
      let decoded;
      try { decoded = decodeURIComponent(value.split(/[?#]/, 1)[0]); } catch (_) { return false; }
      return !decoded.split('/').some(part => part === '.' || part === '..');
    }
    if (value.startsWith('#')) return /^#[A-Za-z0-9_-]{1,128}$/.test(value);
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
    } catch (_) { return false; }
  };

  function pageKey() {
    const path = window.location.pathname.replace(/\/+$/, '') || '/new-store';
    if (path.endsWith('/shop.html') || path.endsWith('/shop')) return 'shop';
    if (path.endsWith('/categories.html')) return 'categories';
    if (path.endsWith('/atelier.html')) return 'atelier';
    if (path.endsWith('/contact.html')) return 'contact';
    if (path === '/new-store' || path.endsWith('/index.html')) return 'home';
    return '';
  }

  function buildLink(item, className, active) {
    if (!item || typeof item !== 'object' || Array.isArray(item) ||
        typeof item.label !== 'string' || !item.label.trim() || !validHref(item.href)) return null;
    const link = document.createElement('a');
    link.className = className;
    link.href = item.href;
    link.textContent = item.label;
    if (active) link.setAttribute('aria-current', 'page');
    return link;
  }

  function renderNavigation(links) {
    const nav = document.getElementById('main-nav');
    if (!nav || !Array.isArray(links)) return;
    const active = nav.querySelector('a[aria-current="page"]');
    const activeHref = active ? active.getAttribute('href') : '';
    const activeLabel = active ? active.textContent.trim() : '';
    const fragment = document.createDocumentFragment();
    links.slice(0, 10).forEach(item => {
      const isActive = Boolean(active && (item.href === activeHref || item.label === activeLabel));
      const link = buildLink(item, 'nav-link', isActive);
      if (link) fragment.append(link);
    });
    nav.replaceChildren(fragment);
  }

  function renderFooter(links) {
    const footer = document.querySelector('.reference-footer .footer-links');
    if (!footer || !Array.isArray(links)) return;
    const fragment = document.createDocumentFragment();
    links.slice(0, 10).forEach(item => {
      const link = buildLink(item, '', false);
      if (link) fragment.append(link);
    });
    footer.replaceChildren(fragment);
  }

  async function load() {
    try {
      const response = await fetch('/api/site-content', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) return;
      const payload = await response.json();
      if (!payload || payload.ok !== true || !payload.content ||
          typeof payload.content !== 'object' || Array.isArray(payload.content)) return;
      const content = payload.content;
      if (Array.isArray(content.navLinks)) renderNavigation(content.navLinks);
      const page = pageKey();
      if (page && content.footerLinksByPage &&
          typeof content.footerLinksByPage === 'object' &&
          !Array.isArray(content.footerLinksByPage) &&
          Array.isArray(content.footerLinksByPage[page])) {
        renderFooter(content.footerLinksByPage[page]);
      }
    } catch (_) {
      // Retain the static navigation and footer when the independent API is unavailable.
    }
  }

  window.MahgoldNavigationContent = Object.freeze({ load, renderNavigation, renderFooter });
  load();
})();
