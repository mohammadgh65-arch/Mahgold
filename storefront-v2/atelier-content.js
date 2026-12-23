'use strict';
(() => {
  function apply(rawContent) {
    const atelier = rawContent && rawContent.atelier &&
      typeof rawContent.atelier === 'object' && !Array.isArray(rawContent.atelier)
      ? rawContent.atelier : null;
    if (!atelier) return;

    document.querySelectorAll('.atelier').forEach(section => {
      const eyebrow = section.querySelector('.section-eyebrow');
      if (eyebrow && typeof atelier.eyebrow === 'string') eyebrow.textContent = atelier.eyebrow;

      const title = section.querySelector('.atelier-title');
      if (title) {
        const subtitle = title.querySelector('span');
        const titleText = typeof atelier.title === 'string' ? atelier.title : '';
        const textNode = Array.from(title.childNodes).find(node => node.nodeType === Node.TEXT_NODE);
        if (textNode) textNode.nodeValue = titleText;
        else title.insertBefore(document.createTextNode(titleText), subtitle || title.firstChild);
        if (subtitle && typeof atelier.subtitle === 'string') subtitle.textContent = atelier.subtitle;
      }

      const description = section.querySelector('.atelier-desc');
      if (description && typeof atelier.description === 'string') description.textContent = atelier.description;

      const steps = Array.isArray(atelier.steps) ? atelier.steps : [];
      section.querySelectorAll('.steps .step').forEach((step, index) => {
        const data = steps[index];
        if (!data || typeof data !== 'object' || Array.isArray(data)) return;
        const heading = step.querySelector('h2,h3');
        const detail = step.querySelector('p');
        if (heading && typeof data.title === 'string') heading.textContent = data.title;
        if (detail && typeof data.description === 'string') detail.textContent = data.description;
      });
    });
  }

  async function load() {
    try {
      const response = await fetch('/api/site-content', {
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
      if (!response.ok) return;
      const payload = await response.json();
      if (payload && payload.ok === true) apply(payload.content);
    } catch (_) {
      // Keep the existing static copy visible if the independent API is unavailable.
    }
  }

  window.MahgoldAtelierContent = Object.freeze({ apply, load });
  if (document.body.classList.contains('atelier-page')) load();
})();
