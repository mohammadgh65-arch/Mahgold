(function () {
  'use strict';

  var key = 'mahgold_v2_skin';

  var skins = [
    'burgundy',
    'amethyst',
    'rose',
    'sapphire',
    'emerald',
    'noir-gold'
  ];

  var classes = skins.map(function (name) {
    return 'skin-' + name;
  });

  function normalize(value) {
    return skins.indexOf(value) >= 0
      ? value
      : 'burgundy';
  }

  function getSwitcher() {
    return document.querySelector('.skin-switcher');
  }

  function syncPaletteButtons(selected) {
    var switcher = getSwitcher();

    if (!switcher) return;

    switcher.querySelectorAll('.skin-dot[data-skin]')
      .forEach(function (button) {
        var active = button.dataset.skin === selected;

        button.classList.toggle('active', active);

        button.setAttribute(
          'aria-pressed',
          active ? 'true' : 'false'
        );
      });
  }

  function apply(value) {
    var selected = normalize(value);

    document.body.classList.remove.apply(
      document.body.classList,
      classes
    );

    document.body.classList.remove('skin-default');

    document.body.classList.add('skin-' + selected);

    if (selected === 'burgundy') {
      document.body.classList.add('skin-default');
    }

    syncPaletteButtons(selected);

    return selected;
  }

  function savedFromStorage() {
    try {
      return normalize(
        window.localStorage.getItem(key)
      );
    } catch (_) {
      return 'burgundy';
    }
  }

  function set(value) {
    var selected = apply(value);

    try {
      window.localStorage.setItem(key, selected);
    } catch (_) {}

    return selected;
  }

  function closePalette() {
    var switcher = getSwitcher();

    if (!switcher) return;

    var toggle = switcher.querySelector('.skin-toggle');
    var options = switcher.querySelector('.skin-options');

    switcher.classList.remove('is-open');

    if (options) {
      options.hidden = true;
    }

    if (toggle) {
      toggle.setAttribute('aria-expanded', 'false');
    }
  }

  function openPalette() {
    var switcher = getSwitcher();

    if (!switcher) return;

    var toggle = switcher.querySelector('.skin-toggle');
    var options = switcher.querySelector('.skin-options');

    switcher.classList.add('is-open');

    if (options) {
      options.hidden = false;
    }

    if (toggle) {
      toggle.setAttribute('aria-expanded', 'true');
    }
  }

  function togglePalette() {
    var switcher = getSwitcher();

    if (!switcher) return;

    if (switcher.classList.contains('is-open')) {
      closePalette();
    } else {
      openPalette();
    }
  }

  function ensurePaletteMarkup() {
    var switcher = getSwitcher();

    if (!switcher) {
      switcher = document.createElement('aside');
      switcher.className = 'skin-switcher';
      switcher.setAttribute('aria-label', 'انتخاب پالت رنگ فروشگاه');
    }

    var toggle = switcher.querySelector('.skin-toggle');

    if (!toggle) {
      toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'skin-toggle';
      toggle.setAttribute('aria-label', 'باز کردن پالت رنگ');
      toggle.setAttribute('aria-expanded', 'false');
      toggle.innerHTML =
        '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M12 3.5a8.5 8.5 0 1 0 0 17h1.1a2.2 2.2 0 0 0 1.6-3.7 1.4 1.4 0 0 1 1-2.4h1.1A3.7 3.7 0 0 0 21 10.7C21 6.7 17 3.5 12 3.5Z"/>' +
        '<circle cx="7.5" cy="10" r="1"/><circle cx="10" cy="6.8" r="1"/><circle cx="14.3" cy="6.8" r="1"/><circle cx="17.2" cy="10" r="1"/>' +
        '</svg>';
    }

    var options = switcher.querySelector('.skin-options');

    if (!options) {
      options = document.createElement('div');
      options.className = 'skin-options';
    }

    var existingDots = Array.prototype.slice.call(
      switcher.querySelectorAll('.skin-dot[data-skin]')
    );

    existingDots.forEach(function (button) {
      options.appendChild(button);
    });

    skins.forEach(function (name) {
      var button = options.querySelector(
        '.skin-dot[data-skin="' + name + '"]'
      );

      if (!button) {
        button = document.createElement('button');
        button.type = 'button';
        button.className = 'skin-dot';
        button.dataset.skin = name;
        button.setAttribute('aria-label', 'انتخاب رنگ ' + name);
        button.title = name;

        var swatch = document.createElement('span');
        swatch.className = 'skin-swatch swatch-' + name;
        button.appendChild(swatch);
        options.appendChild(button);
      }
    });

    options.id = 'mahgold-palette-options';
    options.hidden = true;
    toggle.setAttribute('aria-controls', options.id);

    if (toggle.parentNode !== switcher) {
      switcher.insertBefore(toggle, switcher.firstChild);
    } else if (switcher.firstChild !== toggle) {
      switcher.insertBefore(toggle, switcher.firstChild);
    }

    if (options.parentNode !== switcher) {
      switcher.appendChild(options);
    }

    if (!switcher.parentNode) {
      document.body.appendChild(switcher);
    }

    return switcher;
  }

  function installPaletteControls() {
    var switcher = ensurePaletteMarkup();
    var toggle = switcher.querySelector('.skin-toggle');
    var options = switcher.querySelector('.skin-options');

    if (!toggle || !options) return;

    // The palette always starts closed.
    closePalette();

    toggle.addEventListener('click', function (event) {
      event.preventDefault();
      event.stopPropagation();

      var isOpen = !switcher.classList.contains('is-open');
      switcher.classList.toggle('is-open', isOpen);
      options.hidden = !isOpen;
      toggle.setAttribute('aria-expanded', String(isOpen));
    });

    switcher.querySelectorAll('.skin-dot[data-skin]')
      .forEach(function (button) {
        button.addEventListener('click', function () {
          var selected = button.dataset.skin;

          if (skins.indexOf(selected) === -1) return;

          set(selected);
          closePalette();
        });
      });

    document.addEventListener('click', function (event) {
      if (!switcher.contains(event.target)) {
        closePalette();
      }
    });

    document.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') {
        closePalette();
      }
    });
  }
  // Restore the saved palette before user interaction.
  apply(savedFromStorage());

  // Synchronize palette changes from other tabs.
  window.addEventListener('storage', function (event) {
    if (event.key === key) {
      apply(event.newValue);
    }
  });

  // Restore palette state when returning through browser history.
  window.addEventListener('pageshow', function () {
    apply(savedFromStorage());
  });

  function installHeaderState() {
    var header = document.querySelector('#header');

    if (!header) return;

    var ticking = false;

    function update() {
      header.classList.remove('hide');

      var scrolled = Math.max(0, window.scrollY) > 8;

      header.classList.toggle('scrolled', scrolled);

      if (scrolled) {
        header.style.setProperty(
          'background-color',
          'var(--band-dark)',
          'important'
        );

        header.style.setProperty(
          'background-image',
          'none',
          'important'
        );

        header.style.setProperty(
          'backdrop-filter',
          'blur(16px) saturate(155%)',
          'important'
        );

        header.style.setProperty(
          '-webkit-backdrop-filter',
          'blur(16px) saturate(155%)',
          'important'
        );

        header.style.setProperty(
          'border-bottom-color',
          'color-mix(in srgb,var(--metal-mid) 62%,transparent)',
          'important'
        );

        header.style.setProperty(
          'box-shadow',
          '0 8px 30px rgba(0,0,0,.34)',
          'important'
        );
      } else {
        header.style.setProperty(
          'background-color',
          'transparent',
          'important'
        );

        header.style.setProperty(
          'background-image',
          'none',
          'important'
        );

        header.style.setProperty(
          'backdrop-filter',
          'none',
          'important'
        );

        header.style.setProperty(
          '-webkit-backdrop-filter',
          'none',
          'important'
        );

        header.style.setProperty(
          'border-bottom-color',
          'transparent',
          'important'
        );

        header.style.setProperty(
          'box-shadow',
          'none',
          'important'
        );
      }

      ticking = false;
    }

    function requestUpdate() {
      if (ticking) return;

      ticking = true;

      window.requestAnimationFrame(update);
    }

    window.addEventListener(
      'scroll',
      requestUpdate,
      { passive: true }
    );

    window.addEventListener('pageshow', update);

    window.addEventListener(
      'resize',
      requestUpdate,
      { passive: true }
    );

    update();
  }

  installPaletteControls();
  installHeaderState();

  // Preserve the existing public API.
  window.MahgoldTheme = Object.freeze({
    set: set,
    get: savedFromStorage,
    list: function () {
      return skins.slice();
    }
  });
})();
