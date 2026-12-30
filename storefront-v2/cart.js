(() => {
  'use strict';
  const KEY = 'mahgold_v2_cart';
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('fa-IR');
  const money = value => number.format(Math.round(Number(value))) + ' تومان';
  const safe = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const validId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const read = () => { try { const value = JSON.parse(localStorage.getItem(KEY) || '[]'); return Array.isArray(value) ? value.filter(item => item && validId(item.id) && Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0).map(item => ({id:item.id,quantity:Math.min(99,Number(item.quantity))})) : []; } catch { return []; } };
  const write = items => { localStorage.setItem(KEY, JSON.stringify(items)); syncCartCount(items); };
  const syncCartCount = items => document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(items.reduce((sum,item) => sum + item.quantity,0)));
  const status = message => { $('cart-status').hidden = false; $('cart-status').textContent = message; $('cart-layout').hidden = true; };
  let loadVersion = 0;
  async function fetchProduct(id) {
    const response = await fetch('/api/products/' + encodeURIComponent(id), {credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('request_failed');
    const payload = await response.json();
    return payload && payload.ok && payload.product && payload.product.id === id ? payload.product : null;
  }
  function render(items, products) {
    const root = $('cart-items'); root.replaceChildren();
    let total = 0, hasInquiry = false;
    items.forEach(item => {
      const product = products.get(item.id);
      if (!product || Number(product.stock) <= 0) return;
      const priceValue = Number(product.price_toman);
      const hasPrice = Number.isFinite(priceValue) && priceValue > 0;
      const priceApproved = product.pricing_mode === 'auto' ||
        (product.pricing_mode === 'manual' && product.pricing_verified === true);
      const verified = hasPrice && priceApproved;
      const unit = verified ? priceValue : null;
      if (!verified) hasInquiry = true; else total += unit * item.quantity;
      const image = product.image_url ? '<img class="cart-item-image" src="' + safe(product.image_url) + '" alt="' + safe(product.name) + '" loading="lazy">' : '<div class="cart-item-image" aria-hidden="true"></div>';
      const card = document.createElement('article');
      card.className = 'cart-item';
      card.innerHTML = image + '<div><h2>' + safe(product.name) + '</h2><div class="cart-item-meta">وزن: ' + safe(product.weight_grams ?? '—') + ' گرم · عیار: ' + safe(product.karat ?? '—') + '</div><div class="cart-item-price">' + (verified ? money(unit) : 'نیازمند استعلام قیمت') + '</div><div class="cart-item-actions"><button type="button" class="cart-qty-btn" data-action="minus" aria-label="کاهش تعداد">−</button><span class="cart-qty">' + number.format(item.quantity) + '</span><button type="button" class="cart-qty-btn" data-action="plus" aria-label="افزایش تعداد" ' + (item.quantity >= Number(product.stock) ? 'disabled' : '') + '>+</button><button type="button" class="cart-remove" data-action="remove">حذف</button></div></div><strong class="cart-item-price">' + (verified ? money(unit * item.quantity) : 'استعلام') + '</strong>';
      card.querySelectorAll('button').forEach(button => button.addEventListener('click', () => change(item.id, button.dataset.action, product.stock)));
      root.append(card);
    });
    $('cart-total').textContent = money(total);
    $('cart-status').hidden = true; $('cart-layout').hidden = false;
    if (!root.children.length) status('سبد خرید شما خالی است یا محصولات انتخاب‌شده دیگر موجود نیستند.');
    else if (hasInquiry) { const note=document.createElement('p');note.className='cart-disclaimer';note.textContent='حداقل یک محصول برای نمایش قیمت نهایی نیازمند استعلام است.';root.append(note); }
  }
  function change(id, action, stock) {
    const items = read(), item = items.find(row => row.id === id);
    if (!item) return;
    if (action === 'remove') items.splice(items.indexOf(item),1);
    if (action === 'minus') item.quantity = Math.max(1,item.quantity - 1);
    if (action === 'plus') item.quantity = Math.min(Number(stock) || 1,item.quantity + 1);
    write(items); load();
  }
  async function load() {
    const version = ++loadVersion;
    const items = read(); write(items);
    if (!items.length) { $('cart-items').replaceChildren(); $('cart-total').textContent = money(0); status('سبد شما خالیه'); return; }
    status('در حال دریافت دوباره اطلاعات و قیمت محصولات…');
    try {
      const results = await Promise.all(items.map(item => fetchProduct(item.id)));
      if (version !== loadVersion) return;
      const latestItems = read();
      if (!latestItems.length) { $('cart-items').replaceChildren(); $('cart-total').textContent = money(0); status('سبد شما خالیه'); return; }
      const products = new Map(items.map((item,index) => [item.id,results[index]]));
      const available = latestItems.filter(item => { const p=products.get(item.id); return p && Number(p.stock)>0; });
      if (available.length !== latestItems.length) write(available);
      if (!available.length) { $('cart-items').replaceChildren(); $('cart-total').textContent = money(0); status('سبد شما خالیه'); return; }
      render(available,products);
    } catch { if (version === loadVersion) status('دریافت اطلاعات سبد خرید ممکن نشد. اتصال را بررسی و دوباره صفحه را بارگذاری کنید.'); }
  }
  window.addEventListener('storage',event => { if(event.key===KEY) load(); });
  load();
})();