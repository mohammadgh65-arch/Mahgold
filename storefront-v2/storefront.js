(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const number = new Intl.NumberFormat('fa-IR');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const money = (value) => Number.isFinite(Number(value)) ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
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
    const switcher = $('.skin-switcher');
    if (!switcher) return;

    const paletteStyle = document.createElement('style');
    paletteStyle.textContent = `
      .reference-storefront .skin-switcher{
        opacity:.34;filter:saturate(.72);
        transition:opacity .45s ease,filter .45s ease,transform .45s ease;
      }
      .reference-storefront .skin-switcher.is-engaged,
      .reference-storefront .skin-switcher:focus-within{
        opacity:1;filter:saturate(1.12);
      }
      .reference-storefront .skin-switcher .skin-dot{transition:transform .22s ease,filter .22s ease}
      .reference-storefront .skin-switcher.is-engaged .skin-dot.active{
        transform:scale(1.16);filter:brightness(1.18);
      }
      @media(prefers-reduced-motion:reduce){
        .reference-storefront .skin-switcher,.reference-storefront .skin-switcher .skin-dot{transition:none}
      }`;
    document.head.appendChild(paletteStyle);

    let idleTimer = 0;
    const engage = () => {
      switcher.classList.add('is-engaged');
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        if (!switcher.matches(':hover') && !switcher.contains(document.activeElement)) {
          switcher.classList.remove('is-engaged');
        }
      }, 2400);
    };
    switcher.addEventListener('pointerenter', engage);
    switcher.addEventListener('pointermove', engage, { passive:true });
    switcher.addEventListener('pointerdown', engage);
    switcher.addEventListener('touchstart', engage, { passive:true });
    switcher.addEventListener('focusin', engage);
    switcher.addEventListener('focusout', () => window.setTimeout(engage, 0));
    switcher.addEventListener('click', (event) => {
      const dot = event.target.closest('[data-skin]');
      if (!dot) return;
      engage();
      switcher.querySelectorAll('.skin-dot').forEach((item) => item.classList.remove('active'));
      dot.classList.add('active');

      const themes = {
        default: {gold:'#e0ad32',goldLight:'#ffe3a0',bandMain:'#81500f',bandDark:'#241306',base:'#704600',mid:'#e0ad32',hi:'#fff0b5',low:'#4b2d00',shadow:'rgba(20,12,4,.34)'},
        rose: {gold:'#e07870',goldLight:'#ffc0b2',bandMain:'#9a414c',bandDark:'#35151f',base:'#722b37',mid:'#e07870',hi:'#ffe0d3',low:'#42131e',shadow:'rgba(35,12,18,.32)'},
        burgundy: {gold:'#ed7568',goldLight:'#ffc09e',bandMain:'#8e263c',bandDark:'#310d1c',base:'#64182d',mid:'#ed7568',hi:'#ffe0bf',low:'#390b1d',shadow:'rgba(35,8,18,.34)'},
        emerald: {gold:'#65c18b',goldLight:'#b5f0c4',bandMain:'#176447',bandDark:'#09251e',base:'#104b36',mid:'#65c18b',hi:'#e2ffdf',low:'#082c21',shadow:'rgba(5,25,18,.32)'},
        purple: {gold:'#a875d2',goldLight:'#e4c8fa',bandMain:'#69418b',bandDark:'#24162f',base:'#48265f',mid:'#a875d2',hi:'#f0dcff',low:'#281333',shadow:'rgba(24,12,34,.34)'},
        navy: {gold:'#79b9f1',goldLight:'#c5e5ff',bandMain:'#244f83',bandDark:'#0c1c35',base:'#173d69',mid:'#79b9f1',hi:'#e4f3ff',low:'#0b2444',shadow:'rgba(5,15,32,.34)'},
        champagne: {gold:'#e3bd78',goldLight:'#fff0c2',bandMain:'#8a6738',bandDark:'#302313',base:'#6f4d22',mid:'#e3bd78',hi:'#fff5d8',low:'#493014',shadow:'rgba(30,22,10,.3)'}
      };
      const theme = themes[dot.dataset.skin] || themes.default;
      const root = document.body;
      root.classList.remove('skin-rose','skin-burgundy','skin-emerald','skin-purple','skin-navy','skin-champagne');
      if (dot.dataset.skin !== 'default') root.classList.add('skin-' + dot.dataset.skin);
      root.style.setProperty('--gold', theme.gold);
      root.style.setProperty('--gold-light', theme.goldLight);
      root.style.setProperty('--band-main', theme.bandMain);
      root.style.setProperty('--band-dark', theme.bandDark);
      const header = document.querySelector('#header');
      if (header) header.style.setProperty('background-color', theme.bandDark, 'important');
      root.style.setProperty('--metal-base', theme.base);
      root.style.setProperty('--metal-mid', theme.mid);
      root.style.setProperty('--metal-hi', theme.hi);
      root.style.setProperty('--metal-low', theme.low);
      root.style.setProperty('--metal-shadow', theme.shadow);
      root.style.setProperty('--metal-gradient', `linear-gradient(112deg,${theme.low} 0%,${theme.base} 22%,${theme.hi} 43%,${theme.mid} 58%,${theme.hi} 72%,${theme.low} 100%)`);
    });
  }

  function installHeader() {
    const header = $('#header');
    if (!header) return;

    // Keep the header visible while scrolling in either direction.
    // The existing compact "scrolled" state is retained.
    let ticking = false;
    const update = () => {
      const currentScrollY = Math.max(0, window.scrollY);
      header.classList.remove('hide');
      header.classList.toggle('scrolled', currentScrollY >= 10);
      ticking = false;
    };
    const requestUpdate = () => {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(update);
      }
    };
    window.addEventListener('scroll', requestUpdate, { passive:true });
    update();

    const toggle = $('#menu-toggle');
    toggle.addEventListener('click', () => {
      const open = $('#main-nav').classList.toggle('open');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.setAttribute('aria-label', open ? 'بستن منو' : 'باز کردن منو');
    });
    $('#main-nav').addEventListener('click', (event) => {
      if (event.target.closest('a')) {
        $('#main-nav').classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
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

  async function loadProducts(categoryName = null) {
    const root = $('#product-grid');
    try {
      const query = new URLSearchParams({ limit:'8' });
      if (categoryName) query.set('category', categoryName);
      const payload = await get('/api/products?' + query.toString());
      const products = Array.isArray(payload.products) ? payload.products : [];
      $('#products-empty').hidden = products.length > 0;
      if (!products.length) {
        root.innerHTML = '';
        $('#products-empty').hidden = false;
        return;
      }
      root.innerHTML = products.slice(0, 8).map((product, index) => {
        const image = product.image_url
          ? '<img loading="lazy" src="' + safe(product.image_url) + '" alt="' + safe(product.name) + '" class="product-image">'
          : '<div class="product-image product-placeholder" aria-hidden="true">✦</div>';
        const price = product.pricing_mode === 'manual' && product.pricing_verified === true ? money(product.price_toman) : 'استعلام قیمت';
        return '<a class="product-card fade-up" href="/new-store/product.html?id=' + encodeURIComponent(product.id) + '" aria-label="مشاهده جزئیات ' + safe(product.name) + '">' + image +
          '<div class="product-info"><span class="product-index">0' + (index + 1) + '</span>' +
          '<h3 class="product-name">' + safe(product.name) + '</h3>' +
          '<div class="product-price">' + price + '</div><span class="product-more">مشاهده جزئیات ←</span></div></a>';
      }).join('');
      installDynamicReveals(root);
    } catch {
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

  installHeader();
  installHeroEntrance();
  installBuilder();
  installSkinSwitcher();
  installReveals();
  loadSiteContent().then(() => {
    loadSpecials();
    return Promise.all([loadCategories(), loadProducts(), loadQuote()]);
  });
})();