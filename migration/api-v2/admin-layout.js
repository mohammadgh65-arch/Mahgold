'use strict';
(() => {
  const links = [
    ['/admin', 'داشبورد'],
    ['/admin/catalog', 'محصولات و دسته‌ها'],
    ['/admin/orders', 'سفارش‌ها'],
    ['/admin/site-content-editor', 'محتوای فروشگاه'],
    ['/admin/media-gallery', 'گالری تصاویر'],
    ['/admin/customers', 'مشتریان']
  ];

  function init() {
    const shell = document.querySelector('.admin-shell, .shell');
    const workspace = document.getElementById('workspace');
    if (!shell || !workspace || shell.querySelector('.mahgold-admin-layout')) return;

    const topbar = shell.querySelector(':scope > .topbar');
    const authPanel = document.getElementById('authPanel');
    if (!topbar) return;

    const existingNavigation = topbar.querySelector('nav.mahgold-admin-navigation, nav.admin-nav, nav');
    const layout = document.createElement('div');
    layout.className = 'mahgold-admin-layout';

    const sidebar = document.createElement('aside');
    sidebar.className = 'mahgold-admin-sidebar';
    sidebar.setAttribute('aria-label', 'منوی اصلی مدیریت');

    const title = document.createElement('p');
    title.className = 'mahgold-admin-sidebar-title';
    title.textContent = 'بخش‌های مدیریت';

    let nav = existingNavigation;
    if (!nav) {
      nav = document.createElement('nav');
      nav.setAttribute('aria-label', 'بخش‌های پنل مدیریت');
      const rawPath = window.location.pathname;
      const currentPath = rawPath.length > 1 && rawPath.endsWith('/') ? rawPath.slice(0, -1) : (rawPath || '/admin');
      for (const [href, label] of links) {
        const anchor = document.createElement('a');
        anchor.href = href;
        anchor.textContent = label;
        const isCurrent = currentPath === href || (href !== '/admin' && currentPath.startsWith(href + '/'));
        if (isCurrent) anchor.setAttribute('aria-current', 'page');
        nav.append(anchor);
      }
    }

    sidebar.append(title, nav);
    const main = document.createElement('div');
    main.className = 'mahgold-admin-main';
    layout.append(sidebar, main);

    const insertAfter = authPanel || topbar;
    insertAfter.insertAdjacentElement('afterend', layout);
    main.append(workspace);

    for (const node of Array.from(shell.children)) {
      if (node === layout || node === topbar || node === authPanel) continue;
      if (node.matches('#notice, footer')) main.append(node);
    }

    const syncVisibility = () => { sidebar.hidden = workspace.hidden; };
    syncVisibility();
    new MutationObserver(syncVisibility).observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
