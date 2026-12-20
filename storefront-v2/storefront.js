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