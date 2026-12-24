(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const number = new Intl.NumberFormat('fa-IR');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const money = (value) => Number.isFinite(Number(value)) ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
  const formatWeight = (value) => Number.isFinite(Number(value)) && value !== null && value !== '' && Number(value) > 0 ? number.format(Number(value)) + ' گرم' : 'وزن ثبت نشده';
  const formatKarat = (value) => Number.isFinite(Number(value)) && value !== null && value !== '' && Number(value) > 0 ? number.format(Number(value)) + ' عیار' : 'عیار ثبت نشده';
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const safeMediaPath = (value) => {
    const path = String(value ?? '');
    return /^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i.test(path) ? path : '';
  };
  const safeContentImage = (value) => {
    const localPath = safeMediaPath(value);
    if (localPath) return localPath;
    try {
      const url = new URL(String(value ?? ''));
      return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  };
  let siteContent = {};

  function syncCartCount() {
    try {
      const items = JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]');
      const count = Array.isArray(items) ? items.reduce((sum, item) => sum + Math.max(0, Number(item?.quantity) || 0), 0) : 0;
      document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(count));
    } catch {
      document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = '۰');
    }
  }
  window.addEventListener('storage', event => { if (event.key === 'mahgold_v2_cart') syncCartCount(); });
  syncCartCount();

  async function get(path) {
    const response = await fetch(path, { credentials:'same-origin', headers:{Accept:'application/json'}, cache:'no-store' });
    if (!response.ok) throw new Error('request_failed');
    return response.json();
  }


  function installHeroEntrance() {
    const hero = $('#hero');
    if (!hero) return;
    if (reducedMotion) { hero.classList.add('loaded'); return; }
    const reveal = () => window.setTimeout(() => hero.classList.add('loaded'), 100);
    if (document.readyState === 'complete') reveal();
    else window.addEventListener('load', reveal, { once:true });
  }

  function installBuilder() {
    const groups = document.querySelectorAll('.builder .options');
    const render = () => {
      const selected = Array.from(document.querySelectorAll('.builder .option-btn.active')).map((button) => button.textContent.trim());
      const output = $('#builder-selection');
      if (output) output.textContent = selected.join(' · ');
    };
    groups.forEach((group) => group.addEventListener('click', (event) => {
      const button = event.target.closest('.option-btn');
      if (!button) return;
      group.querySelectorAll('.option-btn').forEach((item) => item.classList.remove('active'));
      button.classList.add('active');
      render();
    }));
    render();
  }

  function installSkinSwitcher() {
    let switcher = $('.skin-switcher');
    if (!switcher) {
      switcher = document.createElement('aside');
      switcher.className = 'skin-switcher';
      switcher.setAttribute('aria-label', 'انتخاب پالت رنگ فروشگاه');
      switcher.innerHTML = '<div class="skin-label">SKIN</div>' +
        '<button type="button" class="skin-dot" data-skin="burgundy" aria-label="انتخاب رنگ Burgundy" title="Burgundy" aria-pressed="false"><span class="skin-swatch swatch-burgundy"></span></button>' +
        '<button type="button" class="skin-dot" data-skin="amethyst" aria-label="انتخاب رنگ Amethyst" title="Amethyst" aria-pressed="false"><span class="skin-swatch swatch-amethyst"></span></button>' +
        '<button type="button" class="skin-dot" data-skin="rose" aria-label="انتخاب رنگ Rose" title="Rose" aria-pressed="false"><span class="skin-swatch swatch-rose"></span></button>' +
        '<button type="button" class="skin-dot" data-skin="sapphire" aria-label="انتخاب رنگ Sapphire" title="Sapphire" aria-pressed="false"><span class="skin-swatch swatch-sapphire"></span></button>' +
        '<button type="button" class="skin-dot" data-skin="emerald" aria-label="انتخاب رنگ Emerald" title="Emerald" aria-pressed="false"><span class="skin-swatch swatch-emerald"></span></button>' +
        '<button type="button" class="skin-dot" data-skin="noir-gold" aria-label="انتخاب رنگ Noir Gold" title="Noir Gold" aria-pressed="false"><span class="skin-swatch swatch-noir-gold"></span></button>';
      document.body.appendChild(switcher);
    }

    let options = switcher.querySelector('.skin-options');
    if (!options) {
      options = document.createElement('div');
      options.className = 'skin-options';
      Array.from(switcher.children).forEach(child => options.appendChild(child));
      switcher.appendChild(options);
    }

    let toggle = switcher.querySelector('.skin-toggle');
    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'skin-toggle';
      toggle.setAttribute('aria-label', 'باز کردن انتخاب رنگ فروشگاه');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6h1.1a2.1 2.1 0 0 0 1.4-3.65 1.35 1.35 0 0 1 .92-2.35h1.1A4.3 4.3 0 0 0 20.8 10.5C20.8 6.46 16.86 3.2 12 3.2Z" fill="none" stroke="currentColor" stroke-width="1.55"/><circle cx="7.7" cy="10" r="1.15" fill="currentColor"/><circle cx="10.8" cy="7.1" r="1.15" fill="currentColor"/><circle cx="15" cy="7.8" r="1.15" fill="currentColor"/><circle cx="16.5" cy="11.5" r="1.15" fill="currentColor"/></svg>';
      switcher.insertBefore(toggle, options);
    }

    const close = () => {
      switcher.classList.remove('is-open');
      toggle.setAttribute('aria-expanded', 'false');
    };
    const open = () => {
      switcher.classList.add('is-open');
      toggle.setAttribute('aria-expanded', 'true');
    };

    toggle.addEventListener('pointerdown', event => {
      event.stopPropagation();
      if (!switcher.classList.contains('is-open')) open();
    });
    toggle.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      if (event.detail === 0) {
        if (switcher.classList.contains('is-open')) close();
        else open();
      }
    });
    switcher.addEventListener('click', event => {
      const dot = event.target.closest('[data-skin]');
      if (!dot) return;
      if (window.MahgoldTheme && typeof window.MahgoldTheme.set === 'function') {
        window.MahgoldTheme.set(dot.dataset.skin);
      }
      close();
    });
    document.addEventListener('pointerdown', event => {
      if (!switcher.contains(event.target)) close();
    });
    document.addEventListener('keydown', event => {
      if (event.key === 'Escape') close();
    });
    if (window.MahgoldTheme && typeof window.MahgoldTheme.set === 'function') {
      window.MahgoldTheme.set(window.MahgoldTheme.get());
    }
  }

  function installEditorialMenu() {
    const header = $('#header');
    const toggle = $('#menu-toggle');
    const nav = $('#main-nav');
    if (!header || !toggle || !nav) return;
    const curtain = document.createElement('section');
    curtain.className = 'menu-curtain';
    curtain.id = 'editorial-menu';
    curtain.setAttribute('aria-label', 'منوی اصلی مه‌گلد');
    curtain.setAttribute('aria-hidden', 'true');
    curtain.innerHTML = '<nav class="menu-curtain-links" aria-label="ناوبری فروشگاه"></nav>';
    const links = curtain.querySelector('.menu-curtain-links');
    Array.from(nav.querySelectorAll('a')).forEach((anchor, index) => {
      const item = document.createElement('a');
      item.href = anchor.getAttribute('href');
      item.innerHTML = '<small>0' + (index + 1) + '</small><span></span>';
      item.querySelector('span').textContent = anchor.textContent.trim();
      links.append(item);
    });
    document.body.append(curtain);
    let previousFocus = null;
    const close = () => {
      curtain.classList.remove('is-open');
      curtain.setAttribute('aria-hidden', 'true');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.setAttribute('aria-label', 'باز کردن منو');
      document.body.classList.remove('menu-open');
      if (previousFocus) previousFocus.focus({ preventScroll:true });
    };
    const open = () => {
      previousFocus = document.activeElement;
      curtain.classList.add('is-open');
      curtain.setAttribute('aria-hidden', 'false');
      toggle.setAttribute('aria-expanded', 'true');
      toggle.setAttribute('aria-label', 'بستن منو');
      document.body.classList.add('menu-open');
      const firstLink = links.querySelector('a');
      if (firstLink) window.setTimeout(() => firstLink.focus({ preventScroll:true }), reducedMotion ? 0 : 360);
    };
    toggle.addEventListener('click', () => toggle.getAttribute('aria-expanded') === 'true' ? close() : open());
    curtain.addEventListener('click', (event) => {
      if (event.target === curtain) close();
      const link = event.target.closest('a');
      if (link) close();
    });
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && curtain.classList.contains('is-open')) close();
      if (event.key === 'Tab' && curtain.classList.contains('is-open')) {
        const focusable = Array.from(curtain.querySelectorAll('a,button,[tabindex]:not([tabindex="-1"])'));
        if (!focusable.length) return;
        const first = focusable[0], last = focusable[focusable.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
      }
    });
  }

  function installHeroParallax() {
    const hero = $('.reference-storefront .hero');
    if (!hero || reducedMotion || window.matchMedia?.('(pointer: coarse)').matches) return;
    let ticking = false;
    const update = () => {
      const rect = hero.getBoundingClientRect();
      if (rect.bottom > 0 && rect.top < window.innerHeight) {
        const offset = Math.max(-36, Math.min(36, (window.innerHeight - rect.top) * 0.075));
        hero.style.setProperty('--hero-parallax-y', offset.toFixed(1) + 'px');
      }
      ticking = false;
    };
    const requestUpdate = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };
    window.addEventListener('scroll', requestUpdate, { passive:true });
    window.addEventListener('resize', requestUpdate, { passive:true });
    update();
  }

  function installMagneticButtons() {
    if (reducedMotion || !window.matchMedia?.('(hover: hover) and (pointer: fine)').matches) return;
    document.querySelectorAll('.reference-storefront .btn').forEach((button) => {
      let frame = 0;
      button.addEventListener('pointermove', (event) => {
        if (event.pointerType !== 'mouse') return;
        const rect = button.getBoundingClientRect();
        const x = (event.clientX - rect.left - rect.width / 2) * 0.10;
        const y = (event.clientY - rect.top - rect.height / 2) * 0.12;
        if (frame) window.cancelAnimationFrame(frame);
        frame = window.requestAnimationFrame(() => {
          button.style.setProperty('--magnetic-x', x.toFixed(2) + 'px');
          button.style.setProperty('--magnetic-y', y.toFixed(2) + 'px');
          frame = 0;
        });
      });
      button.addEventListener('pointerleave', () => {
        if (frame) window.cancelAnimationFrame(frame);
        button.style.setProperty('--magnetic-x', '0px');
        button.style.setProperty('--magnetic-y', '0px');
        frame = 0;
      });
      button.addEventListener('blur', () => {
        button.style.setProperty('--magnetic-x', '0px');
        button.style.setProperty('--magnetic-y', '0px');
      });
    });
  }

  function installReveals() {
    const elements = document.querySelectorAll('.fade-up');
    if (reducedMotion || !('IntersectionObserver' in window)) {
      elements.forEach((element) => element.classList.add('in-view'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in-view');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold:0.15 });
    elements.forEach((element) => observer.observe(element));
  }


  async function loadSiteContent() {
    try {
      const payload = await get('/api/site-content');
      if (!payload || payload.ok !== true || !payload.content ||
          typeof payload.content !== 'object' || Array.isArray(payload.content)) return {};
      siteContent = payload.content;

      const storeName = typeof siteContent.storeName === 'string' ? siteContent.storeName.trim() : '';
      if (storeName) {
        document.title = storeName + ' | طلا و جواهرات';
        const logo = $('.mahgold-logo');
        if (logo) logo.alt = 'لوگوی ' + storeName;
        const footerLogo = $('.footer-logo');
        if (footerLogo) {
          const label = Array.from(footerLogo.childNodes).find(node => node.nodeType === Node.TEXT_NODE && node.textContent.trim());
          if (label) label.textContent = ' ' + storeName + ' ';
        }
        const hero = $('#hero');
        if (hero) hero.setAttribute('aria-label', 'معرفی ' + storeName);
      }

      const slogan = typeof siteContent.slogan === 'string' ? siteContent.slogan.trim() : '';
      const subtitle = $('.hero-subtitle');
      if (subtitle && slogan) subtitle.textContent = slogan;

      const announcements = [siteContent.top1, siteContent.top2]
        .filter(value => typeof value === 'string' && value.trim()).map(value => value.trim()).slice(0, 2);
      const marquee = $('.marquee-content');
      if (marquee && announcements.length) {
        marquee.replaceChildren();
        for (let index = 0; index < 4; index += 1) {
          const item = document.createElement('span');
          if (index % 2) item.className = 'gold';
          item.textContent = announcements[index % announcements.length];
          marquee.append(item);
        }
      }

      const support = $('.private-grid .private-item:last-child p');
      const contactLines = [siteContent.phone, siteContent.address]
        .filter(value => typeof value === 'string' && value.trim()).map(value => value.trim());
      if (support && contactLines.length) support.textContent = contactLines.join(' · ');

      const footer = $('.reference-footer small');
      const footerText = typeof siteContent.footer === 'string' ? siteContent.footer.trim() : '';
      if (footer && footerText) footer.textContent = '© ' + (storeName || 'مه‌گلد') + ' — ' + footerText + ' | تمامی حقوق محفوظ است.';

      const heroImages = Array.isArray(siteContent.heroImages)
        ? [...new Set(siteContent.heroImages.map(safeContentImage).filter(Boolean))].slice(0, 6) : [];
      const heroBg = $('#heroBg');
      if (heroBg && heroImages.length) {
        const slides = heroImages.map((src, index) => {
          const image = document.createElement('img');
          image.className = 'admin-hero-slide' + (index === 0 ? ' is-active' : '');
          image.src = src;
          image.alt = '';
          image.setAttribute('aria-hidden', 'true');
          image.loading = index === 0 ? 'eager' : 'lazy';
          image.decoding = 'async';
          return image;
        });
        heroBg.replaceChildren(...slides);
        if (slides.length > 1 && !reducedMotion) {
          let active = 0;
          window.setInterval(() => {
            slides[active].classList.remove('is-active');
            active = (active + 1) % slides.length;
            slides[active].classList.add('is-active');
          }, 6500);
        }
      }
      return siteContent;
    } catch {
      siteContent = {};
      return {};
    }
  }

  async function loadCategories() {
    const root = $('#category-list');
    try {
      const payload = await get('/api/categories');
      const categories = Array.isArray(payload.categories) ? payload.categories : [];
      if (!categories.length) {
        root.innerHTML = '<div class="loading-card">هنوز دسته‌بندی فعالی ثبت نشده است.</div>';
        return;
      }
      root.innerHTML = categories.slice(0, 10).map((item, index) =>
        '<a class="category-tile fade-up" href="#collections" data-category="' + safe(item.name || '') + '">' +
        '<span class="category-number">0' + (index + 1) + '</span><strong>' + safe(item.name) + '</strong><span class="category-arrow">←</span></a>'
      ).join('');
      root.querySelectorAll('[data-category]').forEach((tile, index) => {
        const item = categories[index];
        const imagePath = safeContentImage(item && item.icon) ||
          safeContentImage(siteContent.categoryImages && siteContent.categoryImages[tile.dataset.category]);
        if (imagePath) {
          const image = document.createElement('img');
          image.className = 'category-image';
          image.src = imagePath;
          image.alt = '';
          image.loading = 'lazy';
          image.decoding = 'async';
          image.setAttribute('aria-hidden', 'true');
          tile.dataset.hasImage = 'true';
          tile.prepend(image);
        }
      });
      installDynamicReveals(root);
    } catch {
      root.innerHTML = '<div class="loading-card">دریافت دسته‌بندی‌ها موقتاً ممکن نیست.</div>';
    }
  }

  function installDynamicReveals(root) {
    const items = root.querySelectorAll('.fade-up');
    if (reducedMotion || !('IntersectionObserver' in window)) {
      items.forEach((item) => item.classList.add('in-view'));
      return;
    }
    const observer = new IntersectionObserver((entries) => entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('in-view');
        observer.unobserve(entry.target);
      }
    }), { threshold:0.12 });
    items.forEach((item) => observer.observe(item));
  }

  let productsRequest = 0;

  async function loadProducts(categoryName = null) {
    const request = ++productsRequest;
    const root = $('#product-grid');
    const selectedCategory = typeof categoryName === 'string' && categoryName.trim()
      ? categoryName.trim() : null;
    try {
      const query = new URLSearchParams({ limit:'8' });
      if (selectedCategory) query.set('category', selectedCategory);
      const payload = await get('/api/products?' + query.toString());
      if (request !== productsRequest) return;
      const products = Array.isArray(payload.products) ? payload.products : [];
      $('#products-empty').hidden = products.length > 0;
      if (!products.length) {
        root.innerHTML = '';
        $('#products-empty').hidden = false;
        return;
      }
      root.innerHTML = products.slice(0, 8).map((product, index) => {
        const imagePath = safeContentImage(product.image_url);
        const image = imagePath
          ? '<img loading="lazy" decoding="async" src="' + safe(imagePath) + '" alt="' + safe(product.name) + '" class="product-image">'
          : '<div class="product-image product-placeholder" aria-hidden="true">✦</div>';
        const price = product.pricing_mode === 'manual' && product.pricing_verified === true
          ? money(product.price_toman) : 'استعلام قیمت';
        const stockValue = product.stock === null || product.stock === undefined || product.stock === ''
          ? null : Number(product.stock);
        const stockClass = stockValue === null || !Number.isFinite(stockValue)
          ? 'is-unknown' : stockValue > 0 ? 'is-available' : 'is-unavailable';
        const stockLabel = stockValue === null || !Number.isFinite(stockValue)
          ? 'موجودی نامشخص' : stockValue > 0 ? 'موجود' : 'ناموجود';
        const weight = formatWeight(product.weight_grams);
        const karat = formatKarat(product.karat);
        return '<a class="product-card home-product-card fade-up" href="/new-store/product.html?id=' + encodeURIComponent(product.id) + '" aria-label="مشاهده جزئیات ' + safe(product.name) + '">' +
          '<div class="home-product-media">' + image + '<span class="home-product-stock ' + stockClass + '">' + stockLabel + '</span></div>' +
          '<div class="product-info home-product-info"><div class="home-product-category">' + safe(product.category || 'محصول مه‌گلد') + '</div>' +
          '<h3 class="product-name">' + safe(product.name) + '</h3>' +
          '<div class="home-product-specs"><span>' + weight + '</span><span>' + karat + '</span></div>' +
          '<div class="home-product-footer"><strong class="product-price">' + price + '</strong><span class="product-more">مشاهده جزئیات ←</span></div></div></a>';
      }).join('');
      installDynamicReveals(root);
    } catch {
      if (request !== productsRequest) return;
      root.innerHTML = '<div class="loading-card">دریافت محصولات موقتاً ممکن نیست.</div>';
    }
  }


  function loadSpecials() {
    const section = $('#specials');
    const root = $('#special-grid');
    if (!section || !root) return;
    const items = Array.isArray(siteContent.specials)
      ? siteContent.specials.filter(item => item && typeof item === 'object').slice(0, 3) : [];
    const visible = items.filter(item => [item.kicker, item.title, item.sub].some(value => typeof value === 'string' && value.trim()));
    if (!visible.length) {
      section.hidden = true;
      root.replaceChildren();
      return;
    }
    root.replaceChildren();
    visible.forEach(item => {
      const card = document.createElement('a');
      card.className = 'special-card fade-up';
      card.href = '#collections';
      card.dataset.specialCategory = typeof item.category === 'string' ? item.category.trim() : '';
      const imagePath = safeContentImage(item.image);
      if (imagePath) {
        const image = document.createElement('img');
        image.className = 'special-image';
        image.src = imagePath;
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        image.setAttribute('aria-hidden', 'true');
        card.append(image);
      }
      const kicker = document.createElement('span');
      kicker.className = 'special-kicker';
      kicker.textContent = typeof item.kicker === 'string' ? item.kicker : '';
      const title = document.createElement('strong');
      title.textContent = typeof item.title === 'string' ? item.title : '';
      const subtitle = document.createElement('small');
      subtitle.textContent = typeof item.sub === 'string' ? item.sub : '';
      const arrow = document.createElement('span');
      arrow.className = 'special-arrow';
      arrow.textContent = 'مشاهده مجموعه ←';
      card.append(kicker, title, subtitle, arrow);
      root.append(card);
    });
    section.hidden = false;
    installDynamicReveals(root);
  }

  async function loadQuote() {
    try {
      const payload = await get('/api/market-quotes/gold-18k');
      const quote = payload.quote || payload;
      const value = quote.price_toman ?? quote.price ?? quote.value;
      $('#gold-price').textContent = Number.isFinite(Number(value)) ? money(value) : 'اطلاعات در دسترس نیست';
      if (quote.observed_at) $('#gold-updated').textContent = 'آخرین به‌روزرسانی: ' + new Date(quote.observed_at).toLocaleString('fa-IR');
    } catch {
      $('#gold-price').textContent = 'در حال حاضر در دسترس نیست';
      $('#gold-updated').textContent = 'اطلاعات قیمت از سرویس مستقل دریافت نشد.';
    }
  }

  $('#category-list').addEventListener('click', (event) => {
    const link = event.target.closest('[data-category]');
    if (!link) return;
    event.preventDefault();
    loadProducts(link.dataset.category);
    $('#collections').scrollIntoView({ behavior:reducedMotion ? 'auto' : 'smooth' });
  });

  $('#special-grid').addEventListener('click', (event) => {
    const card = event.target.closest('[data-special-category]');
    if (!card) return;
    event.preventDefault();
    const categoryName = card.dataset.specialCategory;
    if (categoryName) loadProducts(categoryName);
    $('#collections').scrollIntoView({ behavior:reducedMotion ? 'auto' : 'smooth' });
  });

  installEditorialMenu();
  installHeroEntrance();
  installBuilder();
  installSkinSwitcher();
  installReveals();
  loadSiteContent().then(() => {
    loadSpecials();
    return Promise.all([loadCategories(), loadProducts(), loadQuote()]);
  });
})();