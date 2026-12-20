(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const number = new Intl.NumberFormat('fa-IR');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const money = (value) => Number.isFinite(Number(value)) ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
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
        default: {gold:'#d4af37',goldLight:'#fff0b8',bandMain:'#8a641c',bandDark:'#30200b',base:'#8f681d',mid:'#d4af37',hi:'#fff0b8',low:'#6f4d13',shadow:'rgba(20,12,4,.32)'},
        rose: {gold:'#c7837b',goldLight:'#ffe0d3',bandMain:'#815052',bandDark:'#452b30',base:'#89504d',mid:'#c7837b',hi:'#ffe0d3',low:'#62383c',shadow:'rgba(35,12,18,.3)'},
        burgundy: {gold:'#bd7567',goldLight:'#f8d4b5',bandMain:'#743b43',bandDark:'#3f2029',base:'#713c37',mid:'#bd7567',hi:'#f8d4b5',low:'#51252b',shadow:'rgba(35,8,18,.32)'},
        emerald: {gold:'#75a98b',goldLight:'#e0f3d9',bandMain:'#315c4a',bandDark:'#172f28',base:'#285542',mid:'#75a98b',hi:'#e0f3d9',low:'#173c31',shadow:'rgba(5,25,18,.3)'},
        navy: {gold:'#789fca',goldLight:'#e4f2ff',bandMain:'#344e70',bandDark:'#1b2b42',base:'#2c4664',mid:'#789fca',hi:'#e4f2ff',low:'#1b304a',shadow:'rgba(5,15,32,.32)'},
        champagne: {gold:'#c9ae82',goldLight:'#fff4d8',bandMain:'#75634c',bandDark:'#403528',base:'#806743',mid:'#c9ae82',hi:'#fff4d8',low:'#5b472d',shadow:'rgba(30,22,10,.28)'}
      };
      const theme = themes[dot.dataset.skin] || themes.default;
      const root = document.body;
      root.classList.remove('skin-rose','skin-burgundy','skin-emerald','skin-navy','skin-champagne');
      if (dot.dataset.skin !== 'default') root.classList.add('skin-' + dot.dataset.skin);
      root.style.setProperty('--gold', theme.gold);
      root.style.setProperty('--gold-light', theme.goldLight);
      root.style.setProperty('--band-main', theme.bandMain);
      root.style.setProperty('--band-dark', theme.bandDark);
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
    let lastScrollY = window.scrollY;
    let ticking = false;
    const update = () => {
      const currentScrollY = Math.max(0, window.scrollY);
      if (currentScrollY < 10) {
        header.classList.remove('scrolled', 'hide');
        lastScrollY = currentScrollY;
        ticking = false;
        return;
      }
      header.classList.add('scrolled');
      if (currentScrollY > lastScrollY && currentScrollY > 120) {
        header.classList.add('hide');
      } else if (currentScrollY < lastScrollY) {
        header.classList.remove('hide');
      }
      lastScrollY = currentScrollY;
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
        const price = product.pricing_mode === 'gold_rate' && !product.pricing_verified ? 'استعلام قیمت' : money(product.price_toman);
        return '<article class="product-card fade-up">' + image +
          '<div class="product-info"><span class="product-index">0' + (index + 1) + '</span>' +
          '<h3 class="product-name">' + safe(product.name) + '</h3>' +
          '<div class="product-price">' + price + '</div></div></article>';
      }).join('');
      installDynamicReveals(root);
    } catch {
      root.innerHTML = '<div class="loading-card">دریافت محصولات موقتاً ممکن نیست.</div>';
    }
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

  installHeader();
  installHeroEntrance();
  installBuilder();
  installSkinSwitcher();
  installReveals();
  Promise.all([loadCategories(), loadProducts(), loadQuote()]);
})();