(() => {
  'use strict';
  const target = document.getElementById('contact-details');
  if (!target) return;

  const safeText = value => typeof value === 'string' ? value.trim() : '';
  const normalizePhone = value => {
    const persian = '۰۱۲۳۴۵۶۷۸۹';
    const arabic = '٠١٢٣٤٥٦٧٨٩';
    const normalized = String(value || '').replace(/[۰-۹٠-٩]/g, digit => {
      const index = persian.indexOf(digit);
      return String(index >= 0 ? index : arabic.indexOf(digit));
    });
    const compact = normalized.replace(/[^0-9+]/g, '');
    return /^\+?[0-9]{7,15}$/.test(compact) ? compact : '';
  };

  fetch('/api/site-content', { credentials:'same-origin', headers:{ Accept:'application/json' }, cache:'no-store' })
    .then(response => {
      if (!response.ok) throw new Error('request_failed');
      return response.json();
    })
    .then(payload => {
      const content = payload && payload.ok === true && payload.content &&
        typeof payload.content === 'object' && !Array.isArray(payload.content) ? payload.content : {};
      const phone = safeText(content.phone);
      const address = safeText(content.address);
      target.replaceChildren();

      if (phone) {
        const phoneLink = normalizePhone(phone);
        target.append(document.createTextNode('تلفن: '));
        if (phoneLink) {
          const link = document.createElement('a');
          link.href = 'tel:' + phoneLink;
          link.textContent = phone;
          link.setAttribute('aria-label', 'تماس تلفنی با مه‌گلد');
          target.append(link);
        } else {
          target.append(document.createTextNode(phone));
        }
      }

      if (phone && address) target.append(document.createTextNode(' · '));
      if (address) {
        const addressText = document.createElement('span');
        addressText.textContent = 'نشانی: ' + address;
        target.append(addressText);
      }

      if (!phone && !address) {
        target.textContent = 'اطلاعات تماس در حال حاضر در پنل فروشگاه ثبت نشده است.';
      }
    })
    .catch(() => {
      target.textContent = 'دریافت اطلاعات تماس در حال حاضر ممکن نیست. لطفاً بعداً دوباره تلاش کنید.';
    });
})();
