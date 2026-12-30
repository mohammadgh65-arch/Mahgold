(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const number = new Intl.NumberFormat('fa-IR');
  const safeUrl = value => {
    try { const url = new URL(String(value || ''), location.origin); return url.origin === location.origin || /^https?:$/.test(url.protocol) ? url.href : ''; }
    catch { return ''; }
  };
  const setText = (id, value) => { $(id).textContent = value == null || value === '' ? '—' : String(value); };
  const formatWeight = value => Number.isFinite(Number(value)) ? number.format(Number(value)) + ' گرم' : '—';
  const formatMoney = value => Number.isFinite(Number(value)) ? number.format(Math.round(Number(value))) + ' تومان' : 'استعلام قیمت';
  const id = new URLSearchParams(location.search).get('id') || '';
  const syncCartCount = () => {
    try {
      const items = JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]');
      const count = Array.isArray(items) ? items.reduce((sum,item) => sum + Math.max(0,Number(item?.quantity)||0),0) : 0;
      document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(count));
    } catch { document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = '۰'); }
  };
  window.addEventListener('storage', event => { if(event.key === 'mahgold_v2_cart') syncCartCount(); });
  syncCartCount();
  const status = $('product-detail-status');
  const showError = message => { status.hidden = false; status.textContent = message; $('product-detail').hidden = true; };
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    showError('شناسه محصول معتبر نیست. از صفحه مجموعه‌ها محصول موردنظر را انتخاب کنید.');
    return;
  }
  async function load() {
    try {
      const response = await fetch('/api/products/' + encodeURIComponent(id), {
        credentials: 'same-origin', headers: { Accept: 'application/json' }, cache: 'no-store'
      });
      if (response.status === 404) throw new Error('not_found');
      if (!response.ok) throw new Error('request_failed');
      const payload = await response.json();
      const product = payload.product;
      if (!payload.ok || !product || product.id !== id) throw new Error('invalid_response');
      document.title = product.name + ' | مه‌گلد';
      setText('product-breadcrumb-name', product.name);
      setText('product-category', product.category);
      setText('product-name', product.name);
      const priceValue = Number(product.price_toman);
      const hasPrice = Number.isFinite(priceValue) && priceValue > 0;
      const priceApproved = product.pricing_mode === 'auto' ||
        (product.pricing_mode === 'manual' && product.pricing_verified === true);
      setText('product-price', hasPrice && priceApproved ? formatMoney(priceValue) : 'استعلام قیمت');
      setText('product-price-note', priceApproved && hasPrice ? 'قیمت محاسبه‌شده بر اساس نرخ روز طلا' : 'قیمت این محصول نیازمند استعلام و تأیید نهایی است.');
      setText('product-weight', formatWeight(product.weight_grams));
      setText('product-karat', product.karat ? number.format(Number(product.karat)) + ' عیار' : '—');
      setText('product-stock', Number(product.stock) > 0 ? 'موجود' : 'ناموجود');
      setText('product-id-short', String(product.id).slice(0, 8).toUpperCase());
      const description = $('product-description');
      description.textContent = String(product.description || '').trim();
      description.hidden = !description.textContent;
      const gallery = Array.isArray(product.gallery_images) ? product.gallery_images : [];
      const candidates = [product.image_url, ...gallery.map(item => typeof item === 'string' ? item : item?.url || item?.image_url)].filter(Boolean);
      const urls = [...new Set(candidates.map(safeUrl).filter(Boolean))];
      const main = $('product-main-image');
      if (urls.length) {
        main.src = urls[0]; main.alt = product.name; main.hidden = false;
        $('product-thumbs').replaceChildren();
        urls.slice(1).forEach((url, index) => {
          const thumb = document.createElement('img');
          thumb.className = 'product-thumb'; thumb.src = url; thumb.alt = product.name + ' - تصویر ' + number.format(index + 2);
          thumb.tabIndex = 0; thumb.setAttribute('role', 'button');
          const select = () => { main.src = url; };
          thumb.addEventListener('click', select);
          thumb.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); select(); } });
          $('product-thumbs').append(thumb);
        });
      } else {
        main.hidden = true;
        $('product-thumbs').textContent = 'تصویری برای این محصول ثبت نشده است.';
      }
      const addButton = document.createElement('button');
      addButton.type = 'button';
      addButton.className = 'btn btn-primary product-add-cart';
      addButton.id = 'add-product-to-cart';
      addButton.textContent = Number(product.stock) > 0 ? 'افزودن به سبد خرید' : 'ناموجود';
      addButton.disabled = !(Number(product.stock) > 0);
      addButton.addEventListener('click', () => {
        const key = 'mahgold_v2_cart';
        let items = [];
        try { const saved = JSON.parse(localStorage.getItem(key) || '[]'); if (Array.isArray(saved)) items = saved; } catch {}
        const existing = items.find(item => item && item.id === product.id);
        if (existing) existing.quantity = Math.min(Number(product.stock), Math.max(1, Number(existing.quantity) || 1) + 1);
        else items.push({ id: product.id, quantity: 1 });
        localStorage.setItem(key, JSON.stringify(items));
        document.querySelectorAll('[data-cart-count]').forEach(node => node.textContent = number.format(items.reduce((sum,item) => sum + Math.max(0,Number(item.quantity)||0),0)));
        const original = addButton.textContent;
        addButton.textContent = 'به سبد خرید اضافه شد';
        window.setTimeout(() => { addButton.textContent = original; }, 1600);
      });
      $('product-description').insertAdjacentElement('afterend', addButton);
      status.hidden = true;
      $('product-detail').hidden = false;
    } catch (error) {
      showError(error.message === 'not_found' ? 'این محصول در دسترس نیست یا از فروشگاه خارج شده است.' : 'دریافت اطلاعات محصول موقتاً ممکن نیست. لطفاً دوباره تلاش کنید.');
    }
  }
  load();
})();
