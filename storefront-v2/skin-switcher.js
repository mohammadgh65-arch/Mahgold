(() => {
  'use strict';

  let switcher = document.querySelector('.skin-switcher');
  if (!switcher) {
    switcher = document.createElement('aside');
    switcher.className = 'skin-switcher';
    switcher.setAttribute('aria-label', 'انتخاب پالت رنگ فروشگاه');
    switcher.innerHTML =
      '<div class="skin-label">SKIN</div>' +
      '<button type="button" class="skin-dot" data-skin="burgundy" aria-label="انتخاب رنگ Burgundy" title="Burgundy" aria-pressed="false"><span class="skin-swatch swatch-burgundy"></span></button>' +
      '<button type="button" class="skin-dot" data-skin="amethyst" aria-label="انتخاب رنگ Amethyst" title="Amethyst" aria-pressed="false"><span class="skin-swatch swatch-amethyst"></span></button>' +
      '<button type="button" class="skin-dot" data-skin="rose" aria-label="انتخاب رنگ Rose" title="Rose" aria-pressed="false"><span class="skin-swatch swatch-rose"></span></button>' +
      '<button type="button" class="skin-dot" data-skin="sapphire" aria-label="انتخاب رنگ Sapphire" title="Sapphire" aria-pressed="false"><span class="skin-swatch swatch-sapphire"></span></button>' +
      '<button type="button" class="skin-dot" data-skin="emerald" aria-label="انتخاب رنگ Emerald" title="Emerald" aria-pressed="false"><span class="skin-swatch swatch-emerald"></span></button>' +
      '<button type="button" class="skin-dot" data-skin="noir-gold" aria-label="انتخاب رنگ Noir Gold" title="Noir Gold" aria-pressed="false"><span class="skin-swatch swatch-noir-gold"></span></button>';
    document.body.appendChild(switcher);
  }

  let options = switcher.querySelector('.skin-options');
  if (!options) {
    options = document.createElement('div');
    options.className = 'skin-options';
    Array.from(switcher.children).forEach(child => options.appendChild(child));
    switcher.appendChild(options);
  }

  let toggle = switcher.querySelector('.skin-toggle');
  if (!toggle) {
    toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'skin-toggle';
    toggle.setAttribute('aria-label', 'باز کردن انتخاب رنگ فروشگاه');
    toggle.setAttribute('aria-expanded', 'false');
    toggle.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3.2a8.8 8.8 0 1 0 0 17.6h1.1a2.1 2.1 0 0 0 1.4-3.65 1.35 1.35 0 0 1 .92-2.35h1.1A4.3 4.3 0 0 0 20.8 10.5C20.8 6.46 16.86 3.2 12 3.2Z" fill="none" stroke="currentColor" stroke-width="1.55"/><circle cx="7.7" cy="10" r="1.15" fill="currentColor"/><circle cx="10.8" cy="7.1" r="1.15" fill="currentColor"/><circle cx="15" cy="7.8" r="1.15" fill="currentColor"/><circle cx="16.5" cy="11.5" r="1.15" fill="currentColor"/></svg>';
    switcher.insertBefore(toggle, options);
  }

  const close = () => {
    switcher.classList.remove('is-open');
    toggle.setAttribute('aria-expanded', 'false');
  };
  const open = () => {
    switcher.classList.add('is-open');
    toggle.setAttribute('aria-expanded', 'true');
  };

  toggle.addEventListener('click', () => {
    if (switcher.classList.contains('is-open')) close();
    else open();
  });
  switcher.addEventListener('click', event => {
    const dot = event.target.closest('[data-skin]');
    if (!dot) return;
    if (window.MahgoldTheme && typeof window.MahgoldTheme.set === 'function') {
      window.MahgoldTheme.set(dot.dataset.skin);
    }
    close();
  });
  document.addEventListener('pointerdown', event => {
    if (!switcher.contains(event.target)) close();
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') close();
  });

  if (window.MahgoldTheme && typeof window.MahgoldTheme.set === 'function') {
    window.MahgoldTheme.set(window.MahgoldTheme.get());
  }
})();