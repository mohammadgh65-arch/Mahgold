'use strict';

(() => {
  const CONTENT_ENDPOINT = '/api/site-content';
  const SECTION_ID = 'mahgold-special-offers';
  const STYLE_ID = 'mahgold-content-bridge-style';
  let latestContent = null;
  let renderQueued = false;

  // Install before the React module initializes Supabase. Legacy site-content
  // reads are fulfilled from the independent API and never reach Supabase.
  const nativeFetch = window.fetch.bind(window);
  const independentContent = nativeFetch(CONTENT_ENDPOINT, {
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: 'application/json' }
  }).then(async response => {
    if (!response.ok) throw new Error('site_content_unavailable');
    const payload = await response.json();
    if (!payload || payload.ok !== true || !payload.content ||
        typeof payload.content !== 'object' || Array.isArray(payload.content)) {
      throw new Error('invalid_site_content_response');
    }
    return payload;
  });

  window.fetch = function(input, init) {
    let requestUrl = '';
    try {
      requestUrl = new URL(typeof input === 'string' || input instanceof URL ? input : input.url,
        window.location.origin).href;
    } catch (_) {}
    if (requestUrl) {
      const parsed = new URL(requestUrl);
      if (parsed.hostname.endsWith('.supabase.co') &&
          parsed.pathname === '/rest/v1/site_content') {
        return independentContent.then(payload => new Response(
          JSON.stringify({ content: payload.content }),
          { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        )).catch(() => new Response(
          JSON.stringify({ message: 'Independent site content is unavailable' }),
          { status: 503, headers: { 'Content-Type': 'application/json; charset=utf-8' } }
        ));
      }
    }
    return nativeFetch(input, init);
  };

  function safeImageUrl(value) {
    if (typeof value !== 'string' || value.length > 2048) return '';
    try {
      const url = new URL(value, window.location.origin);
      if (url.protocol !== 'https:' && url.origin !== window.location.origin) return '';
      if (url.origin === window.location.origin &&
          !/^\/media\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i.test(url.pathname)) return '';
      return url.href;
    } catch (_) { return ''; }
  }

  function text(value, max = 240) {
    return typeof value === 'string' ? value.trim().slice(0, max) : '';
  }

  function addStyles() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = `
      #${SECTION_ID}{max-width:1280px;margin:0 auto;padding:24px 16px 30px}
      #${SECTION_ID} .mso-head{display:flex;align-items:end;justify-content:space-between;gap:12px;margin-bottom:16px}
      #${SECTION_ID} .mso-kicker{font-size:10px;letter-spacing:2px;color:#98783f}
      #${SECTION_ID} h2{margin:5px 0 0;font-size:clamp(20px,3vw,28px);font-weight:600;color:var(--foreground,#242018)}
      #${SECTION_ID} .mso-grid{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:14px}
      #${SECTION_ID} .mso-card{display:block;min-width:0;overflow:hidden;border:1px solid rgba(201,164,94,.42);border-radius:16px;background:var(--card,#fff);color:inherit;text-decoration:none;box-shadow:0 8px 24px rgba(30,24,12,.06);transition:transform .2s ease,box-shadow .2s ease}
      #${SECTION_ID} .mso-card:hover{transform:translateY(-3px);box-shadow:0 14px 30px rgba(30,24,12,.1)}
      #${SECTION_ID} .mso-image{display:block;width:100%;aspect-ratio:4/3;object-fit:cover;background:#f1eee7}
      #${SECTION_ID} .mso-copy{display:block;padding:12px 13px 15px}
      #${SECTION_ID} .mso-title{display:block;font-size:14px;font-weight:700;line-height:1.8}
      #${SECTION_ID} .mso-description{display:block;margin-top:3px;color:var(--muted-foreground,#777);font-size:11px;line-height:1.9}
      @media(max-width:900px){#${SECTION_ID} .mso-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
      @media(max-width:560px){#${SECTION_ID}{padding:18px 14px 22px}#${SECTION_ID} .mso-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}#${SECTION_ID} .mso-card{border-radius:12px}#${SECTION_ID} .mso-copy{padding:9px 10px 12px}}
      @media(prefers-reduced-motion:reduce){#${SECTION_ID} .mso-card{transition:none}}
    `;
    document.head.append(style);
  }

  function buildCard(offer) {
    const imageUrl = safeImageUrl(offer.image || offer.image_url);
    if (!imageUrl) return null;
    const hrefValue = text(offer.href || offer.url, 2048);
    let href = '';
    if (hrefValue) {
      try {
        const parsed = new URL(hrefValue, window.location.origin);
        if (parsed.protocol === 'https:' || parsed.origin === window.location.origin) href = parsed.href;
      } catch (_) {}
    }
    const card = document.createElement(href ? 'a' : 'article');
    card.className = 'mso-card';
    if (href) {
      card.href = href;
      if (new URL(href).origin !== window.location.origin) {
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
      }
    }
    const image = document.createElement('img');
    image.className = 'mso-image';
    image.src = imageUrl;
    image.alt = text(offer.alt || offer.title, 160);
    image.loading = 'lazy';
    image.decoding = 'async';
    image.addEventListener('error', () => { card.remove(); }, { once: true });
    const copy = document.createElement('span');
    copy.className = 'mso-copy';
    const title = document.createElement('span');
    title.className = 'mso-title';
    title.textContent = text(offer.title || offer.name, 120);
    const description = document.createElement('span');
    description.className = 'mso-description';
    description.textContent = text(offer.description, 240);
    copy.append(title);
    if (description.textContent) copy.append(description);
    card.append(image, copy);
    return card;
  }

  function renderOffers() {
    const anchor = document.getElementById('categories');
    if (!anchor || !anchor.parentNode || !latestContent) return;
    const offers = Array.isArray(latestContent.special_offers)
      ? latestContent.special_offers
      : Array.isArray(latestContent.offers) ? latestContent.offers : [];
    const active = offers.filter(item => item && item.active !== false).slice(0, 10);
    const section = document.getElementById(SECTION_ID);
    if (!active.length) {
      if (section) section.remove();
      return;
    }
    const fingerprint = JSON.stringify(active);
    if (section && section.dataset.fingerprint === fingerprint) return;
    const next = document.createElement('section');
    next.id = SECTION_ID;
    next.dataset.fingerprint = fingerprint;
    next.setAttribute('aria-label', 'پیشنهادهای ویژه مه‌گلد');
    const header = document.createElement('div');
    header.className = 'mso-head';
    const heading = document.createElement('div');
    const kicker = document.createElement('div');
    kicker.className = 'mso-kicker';
    kicker.textContent = 'MAHGOLD SELECTED';
    const title = document.createElement('h2');
    title.textContent = 'پیشنهادهای ویژه';
    heading.append(kicker, title);
    header.append(heading);
    const grid = document.createElement('div');
    grid.className = 'mso-grid';
    for (const offer of active) {
      const card = buildCard(offer);
      if (card) grid.append(card);
    }
    if (!grid.children.length) return;
    next.append(header, grid);
    const previous = document.getElementById(SECTION_ID);
    if (previous) previous.replaceWith(next);
    else anchor.parentNode.insertBefore(next, anchor);
  }

  async function loadContent() {
    try {
      const payload = await independentContent;
      latestContent = payload.content;
      renderOffers();
    } catch (error) {
      console.warn('Mahgold independent site content is not available:', error.message);
    }
  }

  function scheduleRender() {
    if (renderQueued) return;
    renderQueued = true;
    window.requestAnimationFrame(() => {
      renderQueued = false;
      renderOffers();
    });
  }

  // The SPA can replace sections during navigation or state updates; keep the
  // offers section attached without taking ownership of React-managed nodes.
  const observer = new MutationObserver(scheduleRender);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  addStyles();
  loadContent();
})();
