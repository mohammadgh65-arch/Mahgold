(() => {
  'use strict';
  const target = document.getElementById('contact-details');
  if (!target) return;
  const safeText = value => typeof value === 'string' ? value.trim() : '';
  fetch('/api/site-content', {credentials:'same-origin',headers:{Accept:'application/json'},cache:'no-store'})
    .then(response => { if (!response.ok) throw new Error('request_failed'); return response.json(); })
    .then(payload => {
      const content = payload && payload.ok === true && payload.content && typeof payload.content === 'object' ? payload.content : {};
      const details = [safeText(content.phone),safeText(content.address)].filter(Boolean);
      target.textContent = details.length ? details.join(' · ') : 'اطلاعات تماس در حال حاضر در پنل فروشگاه ثبت نشده است.';
    })
    .catch(() => { target.textContent = 'دریافت اطلاعات تماس در حال حاضر ممکن نیست. لطفاً بعداً دوباره تلاش کنید.'; });
})();
