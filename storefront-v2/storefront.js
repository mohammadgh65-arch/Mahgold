(() => {
  'use strict';
  const $ = (selector) => document.querySelector(selector);
  const number = new Intl.NumberFormat('fa-IR');
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  const money = (value) => Number.isFinite(Number(value)) ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
  const safe = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const toast = (message) => { const el=$('#toast'); el.textContent=message; el.classList.add('show'); window.setTimeout(()=>el.classList.remove('show'),2300); };
  async function get(path) {
    const response = await fetch(path, { credentials:'same-origin', headers:{Accept:'application/json'}, cache:'no-store' });
    if (!response.ok) throw new Error('request_failed');
    return response.json();
  }
  let revealObserver = null;
  const reveal = (element, delay = 0) => {
    if (!element || element.dataset.motionReady === '1') return;
    element.dataset.motionReady = '1';
    if (delay) element.style.transitionDelay = delay + 'ms';
    if (reducedMotion || !('IntersectionObserver' in window)) { element.classList.add('is-visible'); return; }
    revealObserver?.observe(element);
  };

  function installHeroParallax() {
    const scene = $('[data-hero-parallax]');
    const image = scene?.querySelector('.hero-editorial-image');
    if (!scene || !image || reducedMotion) return;
    let ticking = false;
    const update = () => {
      const rect = scene.getBoundingClientRect();
      const viewport = window.innerHeight || 1;
      const progress = Math.max(-1, Math.min(1, (viewport * .5 - (rect.top + rect.height * .5)) / (viewport + rect.height)));
      scene.style.setProperty('--hero-scroll-y', (progress * -18).toFixed(2) + 'px');
      image.style.transform = 'translate3d(0,' + (progress * 20).toFixed(2) + 'px,0) scale(1.055)';
      ticking = false;
    };
    const requestUpdate = () => { if (!ticking) { ticking = true; window.requestAnimationFrame(update); } };
    window.addEventListener('scroll', requestUpdate, { passive:true });
    window.addEventListener('resize', requestUpdate, { passive:true });
    requestUpdate();
  }
  function installMotion() {
    document.documentElement.classList.add('mg-v2-motion-ready');
    if (!reducedMotion && 'IntersectionObserver' in window) {
      revealObserver = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (!entry.isIntersecting) return;
          entry.target.classList.add('is-visible');
          revealObserver.unobserve(entry.target);
        });
      }, { rootMargin:'0px 0px -8% 0px', threshold:.08 });
    }
    document.querySelectorAll('.section,.editorial,.site-footer').forEach((item,index)=>reveal(item,index*65));
    document.querySelectorAll('.category-card,.product-card').forEach((item,index)=>reveal(item,(index%4)*75));
    const observeDynamic = (selector) => {
      const target = $(selector);
      if (!target || !('MutationObserver' in window)) return;
      new MutationObserver(records => records.forEach(record => record.addedNodes.forEach(node => {
        if (node.nodeType !== 1) return;
        if (node.matches?.('.category-card,.product-card')) reveal(node);
        node.querySelectorAll?.('.category-card,.product-card').forEach(child=>reveal(child));
      }))).observe(target,{childList:true,subtree:true});
    };
    observeDynamic('#category-list');
    observeDynamic('#product-grid');
  }
  async function loadCategories() {
    const root=$('#category-list');
    try {
      const payload=await get('/api/categories');
      const categories=Array.isArray(payload.categories)?payload.categories:[];
      if (!categories.length) { root.innerHTML='<div class="loading-card">هنوز دسته‌بندی فعالی برای نمایش ثبت نشده است.</div>'; return; }
      root.innerHTML=categories.slice(0,10).map((item,index)=>'<a class="category-card" href="#products" data-category="'+safe(item.name||'')+'"><span class="category-symbol">'+['✧','◇','◈','✦','❖'][index%5]+'</span><strong>'+safe(item.name)+'</strong><small>مشاهده محصولات ←</small></a>').join('');
    } catch { root.innerHTML='<div class="loading-card">دریافت دسته‌بندی‌ها موقتاً ممکن نیست.</div>'; }
  }
  async function loadProducts(categoryName = null) {
    const root=$('#product-grid');
    try {
      const query = new URLSearchParams({ limit: '8' });
      if (categoryName) query.set('category', categoryName);
      const payload=await get('/api/products?' + query.toString());
      const products=Array.isArray(payload.products)?payload.products:[];
      $('#products-empty').hidden=products.length>0;
      if (!products.length) { root.innerHTML=''; $('#products-empty').hidden=false; return; }
      root.innerHTML=products.slice(0,8).map(product=>{
        const image=product.image_url?'<img loading="lazy" src="'+safe(product.image_url)+'" alt="'+safe(product.name)+'">':'<span class="product-placeholder">✧</span>';
        const price=product.pricing_mode==='gold_rate'&&!product.pricing_verified?'استعلام قیمت':money(product.price_toman);
        return '<article class="product-card"><div class="product-image">'+image+'</div><div class="product-info"><small>'+safe(product.category||'زیورآلات مه‌گلد')+'</small><h3>'+safe(product.name)+'</h3><div class="product-price"><strong>'+price+'</strong><span>محصول مه‌گلد</span></div></div></article>';
      }).join('');
    } catch { root.innerHTML='<div class="loading-card">دریافت محصولات موقتاً ممکن نیست.</div>'; }
  }
  async function loadQuote() {
    try {
      const payload=await get('/api/market-quotes/gold-18k');
      const quote=payload.quote||payload;
      const value=quote.price_toman??quote.price??quote.value;
      $('#gold-price').textContent=Number.isFinite(Number(value))?money(value):'اطلاعات در دسترس نیست';
      if (quote.observed_at) $('#gold-updated').textContent='آخرین به‌روزرسانی: '+new Date(quote.observed_at).toLocaleString('fa-IR');
    } catch { $('#gold-price').textContent='در حال حاضر در دسترس نیست'; $('#gold-updated').textContent='اطلاعات قیمت از سرویس مستقل دریافت نشد.'; }
  }
  $('#category-list').addEventListener('click',(event)=>{ const link=event.target.closest('[data-category]'); if(!link)return; event.preventDefault(); loadProducts(link.dataset.category); $('#products').scrollIntoView({behavior:reducedMotion?'auto':'smooth'}); });
  $('#menu-toggle').addEventListener('click',()=>{const nav=$('.main-nav');const open=nav.classList.toggle('open');$('#menu-toggle').setAttribute('aria-expanded',String(open));});
  installMotion();\n  installHeroParallax();
  Promise.all([loadCategories(),loadProducts(),loadQuote()]);
})();