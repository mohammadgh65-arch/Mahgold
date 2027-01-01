(() => {
  'use strict';
  const KEY = 'mahgold_v2_cart';
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('fa-IR');
  const money = value => number.format(Math.round(Number(value))) + ' تومان';
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const validId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const safeImage = value => {
    const raw = String(value || '').trim();
    if (!raw || raw.startsWith('//')) return '';
    try {
      const url = new URL(raw, window.location.origin);
      if (!['https:', 'http:'].includes(url.protocol)) return '';
      if (url.origin !== window.location.origin && url.protocol !== 'https:') return '';
      return url.href;
    } catch { return ''; }
  };
  const read = () => {
    try {
      const value = JSON.parse(localStorage.getItem(KEY) || '[]');
      if (!Array.isArray(value)) return [];
      const merged = new Map();
      value.forEach(item => {
        if (!item || !validId(item.id)) return;
        const quantity = Number(item.quantity);
        if (!Number.isInteger(quantity) || quantity <= 0) return;
        const ringSize=item.ring_size===undefined||item.ring_size===null?null:Number(item.ring_size);
        if(ringSize!==null&&(!Number.isInteger(ringSize)||ringSize<41||ringSize>76))return;
        const key=item.id+'|'+(ringSize===null?'':ringSize);
        const current=merged.get(key)||{id:item.id,quantity:0,...(ringSize===null?{}:{ring_size:ringSize})};
        current.quantity=Math.min(99,current.quantity+quantity);merged.set(key,current);
      });
      return [...merged.values()];
    } catch { return []; }
  };
  const syncCartCount = items => document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(items.reduce((sum,item) => sum + item.quantity,0)));
  const write = items => {
    const serialized = JSON.stringify(items);
    if (localStorage.getItem(KEY) !== serialized) localStorage.setItem(KEY, serialized);
    syncCartCount(items);
  };
  const status = (message, empty = false) => {
    const node = $('cart-status');
    node.hidden = false;
    node.classList.toggle('cart-empty-panel', empty);
    node.replaceChildren();
    if (empty) {
      const icon = document.createElement('span');
      icon.className = 'cart-empty-icon';
      icon.setAttribute('aria-hidden', 'true');
      const text = document.createElement('span');
      text.className = 'cart-empty-message';
      text.textContent = message;
      node.append(icon, text);
    } else {
      node.textContent = message;
    }
    $('cart-layout').hidden = true;
  };
  const stockOf = product => {
    const raw = product?.stock;
    if (raw === null || raw === undefined || (typeof raw === 'string' && raw.trim() === '')) return null;
    const value = Number(raw);
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : null;
  };
  let loadSequence = 0;
  let loadInFlight = false;
  let loadAgain = false;
  let hasRenderedCart = false;
  async function fetchProduct(id) {
    const response = await fetch('/api/products/' + encodeURIComponent(id), {credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('request_failed');
    const payload = await response.json();
    return payload && payload.ok && payload.product && payload.product.id === id ? payload.product : null;
  }
  function render(items, products) {
    const root = $('cart-items'); root.replaceChildren();
    $('cart-status').classList.remove('cart-empty-panel');
    let total = 0, hasInquiry = false;
    items.forEach(item => {
      const product = products.get(item.id);
      if (!product) return;
      const stock = stockOf(product);
      if (stock === 0) return;
      const verified = ['auto', 'manual'].includes(product.pricing_mode) && product.pricing_status === 'verified' && product.pricing_verified === true && Number.isFinite(Number(product.price_toman)) && Number(product.price_toman) > 0;
      const unit = verified ? Number(product.price_toman) : null;
      if (!verified) hasInquiry = true; else total += unit * item.quantity;
      const imageUrl = safeImage(product.image_url);
      const image = imageUrl
        ? '<img class="cart-item-image" src="' + safe(imageUrl) + '" alt="' + safe(product.name) + '" loading="lazy">'
        : '<div class="cart-item-image" aria-hidden="true"></div>';
      const totalForProduct=items.filter(row=>row.id===item.id).reduce((sum,row)=>sum+row.quantity,0);
      const canIncrease = stock !== null && totalForProduct < stock && item.quantity < 99;
      const card = document.createElement('article');
      card.className = 'cart-item';
      card.innerHTML = image + '<div><h2>' + safe(product.name) + '</h2>' + (item.ring_size ? '<div class="cart-item-meta">سایز انگشتر: ' + number.format(item.ring_size) + '</div>' : '') + '<div class="cart-item-meta">وزن: ' + safe(product.weight_grams ?? '—') + ' گرم · عیار: ' + safe(product.karat ?? '—') + '</div><div class="cart-item-price">' + (verified ? money(unit) : 'نیازمند استعلام قیمت') + '</div><div class="cart-item-actions"><button type="button" class="cart-qty-btn" data-action="minus" aria-label="کاهش تعداد" ' + (item.quantity <= 1 ? 'disabled' : '') + '>−</button><span class="cart-qty" aria-live="polite">' + number.format(item.quantity) + '</span><button type="button" class="cart-qty-btn" data-action="plus" aria-label="افزایش تعداد" ' + (!canIncrease ? 'disabled' : '') + '>+</button><button type="button" class="cart-remove" data-action="remove">حذف</button></div></div><strong class="cart-item-price">' + (verified ? money(unit * item.quantity) : 'استعلام') + '</strong>';
      card.querySelectorAll('button').forEach(button => button.addEventListener('click', () => change(item.id, item.ring_size??null, button.dataset.action, stock)));
      root.append(card);
    });
    $('cart-total').textContent = money(total);
    $('cart-status').hidden = true; $('cart-layout').hidden = false;
    hasRenderedCart = true;
    if (!root.children.length) status('سبد خرید شما خالی است یا محصولات انتخاب‌شده دیگر موجود نیستند.', true);
    else if (hasInquiry) { const note=document.createElement('p');note.className='cart-disclaimer';note.textContent='حداقل یک محصول برای نمایش قیمت نهایی نیازمند استعلام است.';root.append(note); }
  }
  function change(id, ringSize, action, stock) {
    const items = read(), item = items.find(row => row.id === id && (row.ring_size??null)===ringSize);
    if (!item) return;
    if (action === 'remove') items.splice(items.indexOf(item),1);
    if (action === 'minus') item.quantity = Math.max(1,item.quantity - 1);
    if (action === 'plus') {
      const totalForProduct=items.filter(row=>row.id===id).reduce((sum,row)=>sum+row.quantity,0);
      if (!Number.isFinite(stock) || stock <= totalForProduct || item.quantity>=99) return;
      item.quantity = Math.min(99,item.quantity + 1);
    }
    write(items); load();
  }
  async function load() {
    if (loadInFlight) { loadAgain = true; return; }
    loadInFlight = true;
    const request = ++loadSequence;
    try {
      const items = read();
      write(items);
      if (!items.length) { status('سبد خرید شما خالی است.', true); return; }
      if (!hasRenderedCart) status('در حال دریافت دوباره اطلاعات و قیمت محصولات…');
      const results = await Promise.all(items.map(item => fetchProduct(item.id)));
      if (request !== loadSequence) return;
      const products = new Map(items.map((item,index) => [item.id,results[index]]));
      const remainingStock=new Map();
      const available = items.flatMap(item => {
        const product = products.get(item.id);
        if (!product) return [];
        const stock = stockOf(product);
        if (item.ring_size!==undefined && item.ring_size!==null) {
          const sizes=Array.isArray(product.attributes?.ring_sizes)?product.attributes.ring_sizes.map(Number):[];
          if(!sizes.includes(Number(item.ring_size)))return [];
        }
        if (stock === 0) return [];
        if (stock === null) return [{ ...item }];
        const remaining=remainingStock.has(item.id)?remainingStock.get(item.id):stock;
        const quantity=Math.min(item.quantity,remaining,99);
        remainingStock.set(item.id,Math.max(0,remaining-quantity));
        return quantity>0?[{...item,quantity}]:[];
      });
      if (JSON.stringify(available) !== JSON.stringify(items)) write(available);
      render(available,products);
    } catch {
      if (request === loadSequence) {
        const message = 'دریافت اطلاعات سبد خرید ممکن نشد. اتصال را بررسی و دوباره تلاش کنید.';
        if (hasRenderedCart) {
          $('cart-status').hidden = false;
          $('cart-status').classList.remove('cart-empty-panel');
          $('cart-status').textContent = message;
          $('cart-layout').hidden = false;
          document.querySelectorAll('#cart-items [data-action="plus"]').forEach(button => { button.disabled = true; });
        } else status(message);
      }
    } finally {
      loadInFlight = false;
      if (loadAgain) {
        loadAgain = false;
        load();
      }
    }
  }
  window.addEventListener('storage',event => { if(event.key===KEY) load(); });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) load();
  });
  window.addEventListener('focus', () => load());
  window.addEventListener('pageshow', () => load());

  // Some browser automation and embedded webviews do not emit a reliable focus event.
  // Detect the transition back to a focused document as a fallback.
  let wasFocused = document.hasFocus();
  const focusPoll = window.setInterval(() => {
    const focused = document.hasFocus();
    if (focused && !wasFocused && !document.hidden) load();
    wasFocused = focused;
  }, 300);

  const refreshTimer = window.setInterval(() => {
    if (!document.hidden) load();
  }, 15000);
  window.addEventListener('pagehide', () => {
    window.clearInterval(refreshTimer);
    window.clearInterval(focusPoll);
  }, { once: true });
  load();
  // Revalidate once shortly after the initial render; the regular refresh cadence remains 15 seconds.
  window.setTimeout(() => { if (!document.hidden) load(); }, 1000);
})();
