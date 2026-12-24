(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('fa-IR');
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const money = value => Number.isFinite(Number(value)) && Number(value) > 0 ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
  const safeImage = value => {
    const raw = String(value ?? '');
    if (/^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i.test(raw)) return raw;
    try { const url = new URL(raw); return url.protocol === 'https:' && !url.username && !url.password ? url.href : ''; }
    catch { return ''; }
  };
  const state = { category:'', query:'', sort:'newest', availability:'all', cursor:null, hasMore:false, products:[], loading:false, request:0 };
  let searchTimer = null;
  const status = message => { $('shop-status').hidden = false; $('shop-status').textContent = message; $('shop-products').hidden = true; };
  const syncCartCount = () => {
    try {
      const items = JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]');
      const count = Array.isArray(items) ? items.reduce((sum,item) => sum + Math.max(0,Number(item?.quantity)||0),0) : 0;
      document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(count));
    } catch { document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = '۰'); }
  };
  window.addEventListener('storage', event => { if (event.key === 'mahgold_v2_cart') syncCartCount(); });
  syncCartCount();

  async function get(path) {
    const response = await fetch(path, { credentials:'same-origin', headers:{Accept:'application/json'}, cache:'no-store' });
    if (!response.ok) throw new Error(response.status === 503 ? 'service_unavailable' : 'request_failed');
    const payload = await response.json();
    if (!payload || payload.ok !== true) throw new Error('invalid_response');
    return payload;
  }

  function renderCategories(categories) {
    const root = $('shop-categories');
    root.replaceChildren();
    const add = (name, label) => {
      const button = document.createElement('button');
      button.type = 'button'; button.className = 'shop-category-btn';
      button.textContent = label; button.dataset.category = name;
      button.setAttribute('aria-pressed', String(state.category === name));
      button.addEventListener('click', () => {
        if (state.category === name) return;
        state.category = name; state.cursor = null; state.hasMore = false; state.products = [];
        renderCategoryState(); loadProducts(true);
      });
      root.append(button);
    };
    add('', 'همه محصولات');
    categories.forEach(item => {
      if (item && typeof item.name === 'string' && item.name.trim()) add(item.name, item.name);
    });
  }

  function renderCategoryState() {
    $('shop-categories').querySelectorAll('[data-category]').forEach(button => {
      button.setAttribute('aria-pressed', String(button.dataset.category === state.category));
    });
    $('shop-results-title').textContent = state.category || 'همه محصولات';
  }

  function matchesSearch(product, query) {
    const needle = query.toLocaleLowerCase('fa');
    return [product.name, product.category, product.description].some(value =>
      String(value || '').toLocaleLowerCase('fa').includes(needle));
  }

  function productCard(product, index) {
    const card = document.createElement('a');
    card.className = 'shop-product-card';
    card.href = '/new-store/product.html?id=' + encodeURIComponent(product.id);
    card.setAttribute('aria-label', 'مشاهده جزئیات ' + String(product.name || 'محصول'));
    const imageUrl = safeImage(product.image_url);
    const image = imageUrl
      ? '<img class="shop-product-image" src="' + safe(imageUrl) + '" alt="' + safe(product.name) + '" loading="lazy">'
      : '<div class="shop-product-image shop-product-placeholder" aria-hidden="true">✦</div>';
    const verified = product.pricing_mode === 'manual' && product.pricing_verified === true;
    const price = verified ? money(product.price_toman) : 'استعلام قیمت';
    card.innerHTML = image + '<div class="shop-product-info"><span class="shop-product-category">' + safe(product.category || 'زیورآلات') + '</span><h3>' + safe(product.name || 'محصول مه‌گلد') + '</h3><span class="shop-product-price">' + price + '</span><span class="shop-product-more">مشاهده جزئیات ←</span></div>';
    card.dataset.index = String(index);
    return card;
  }

  function renderProducts() {
    const products = state.products;
    const root = $('shop-products');
    root.replaceChildren(...products.map(productCard));
    $('shop-results-count').textContent = number.format(products.length) + ' محصول در این صفحه';
    $('shop-status').hidden = products.length > 0;
    root.hidden = products.length === 0;
    $('shop-load-more').hidden = !state.hasMore;
    if (!products.length) {
      status(state.query.trim()
        ? 'با این عبارت محصولی پیدا نشد.'
        : state.category
          ? 'در این دسته‌بندی هنوز محصول فعالی ثبت نشده است.'
          : 'در حال حاضر محصول فعالی برای نمایش وجود ندارد.');
    }
  }

  async function loadProducts(reset) {
    if (state.loading && !reset) return;
    state.loading = true;
    const request = ++state.request;
    if (reset) {
      state.cursor = null; state.hasMore = false; state.products = [];
      $('shop-results-count').textContent = 'در حال دریافت…';
      status('در حال دریافت محصولات…');
    }
    const searchQuery = state.query.trim();
    const params = new URLSearchParams({limit:searchQuery ? '100' : '24'});
    if (state.category) params.set('category', state.category);
    if (searchQuery) params.set('q', searchQuery);
    params.set('sort', state.sort);
    params.set('availability', state.availability);
    if (state.cursor) params.set('cursor', state.cursor);
    try {
      const payload = await get('/api/products?' + params.toString());
      if (request !== state.request) return;
      const products = Array.isArray(payload.products) ? payload.products : [];
      const serverSearchApplied = !searchQuery || payload.search_query === searchQuery;
      if (searchQuery && !serverSearchApplied) {
        let allProducts = reset ? products : state.products.concat(products);
        let nextCursor = typeof payload.next_cursor === 'string' ? payload.next_cursor : null;
        let hasMore = payload.has_more === true && Boolean(nextCursor);
        let pageCount = 0;
        while (hasMore && pageCount < 100) {
          const pageParams = new URLSearchParams({limit:'100', cursor:nextCursor, sort:state.sort, availability:state.availability});
          if (state.category) pageParams.set('category', state.category);
          const nextPayload = await get('/api/products?' + pageParams.toString());
          if (request !== state.request) return;
          const nextProducts = Array.isArray(nextPayload.products) ? nextPayload.products : [];
          allProducts = allProducts.concat(nextProducts);
          nextCursor = typeof nextPayload.next_cursor === 'string' ? nextPayload.next_cursor : null;
          hasMore = nextPayload.has_more === true && Boolean(nextCursor);
          pageCount += 1;
        }
        const needle = searchQuery.toLocaleLowerCase('fa');
        state.products = allProducts.filter(product => matchesSearch(product, needle));
        state.cursor = null;
        state.hasMore = false;
      } else {
        state.products = reset ? products : state.products.concat(products);
        state.cursor = typeof payload.next_cursor === 'string' ? payload.next_cursor : null;
        state.hasMore = payload.has_more === true && Boolean(state.cursor);
      }
      renderProducts();
    } catch (error) {
      if (request !== state.request) return;
      status(error.message === 'service_unavailable'
        ? 'سرویس فهرست محصولات در حال حاضر پاسخ‌گو نیست. کمی بعد دوباره تلاش کنید.'
        : 'دریافت محصولات موقتاً ممکن نیست. اتصال را بررسی و دوباره تلاش کنید.');
      $('shop-results-count').textContent = 'اطلاعات در دسترس نیست';
      $('shop-load-more').hidden = true;
      const retry = document.createElement('button');
      retry.type = 'button'; retry.className = 'shop-category-btn'; retry.textContent = 'تلاش دوباره';
      retry.addEventListener('click', () => loadProducts(true));
      $('shop-status').append(' ', retry);
    } finally {
      if (request === state.request) state.loading = false;
    }
  }

  $('shop-search').addEventListener('input', event => {
    state.query = event.target.value || '';
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(() => loadProducts(true), 280);
  });
  $('shop-load-more').addEventListener('click', () => { if (!state.loading && state.hasMore) loadProducts(false); });
  const availabilityControl = $('shop-availability');
  if (availabilityControl) availabilityControl.addEventListener('change', event => {
    state.availability = event.target.checked ? 'available' : 'all';
    loadProducts(true);
  });
  const sortControl = $('shop-sort');
  if (sortControl) sortControl.addEventListener('change', event => {
    const nextSort = event.target.value;
    if (nextSort !== 'newest' && nextSort !== 'oldest') return;
    if (state.sort === nextSort) return;
    state.sort = nextSort;
    loadProducts(true);
  });

  async function init() {
    try {
      const payload = await get('/api/categories');
      renderCategories(Array.isArray(payload.categories) ? payload.categories : []);
    } catch {
      $('shop-categories').textContent = 'دریافت دسته‌بندی‌ها موقتاً ممکن نیست.';
    }
    await loadProducts(true);
  }
  init();
})();
