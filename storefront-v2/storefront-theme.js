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

  function installPaletteControls() {
    var switcher = getSwitcher();

    if (!switcher) return;

    var toggle = switcher.querySelector('.skin-toggle');
    var options = switcher.querySelector('.skin-options');

    if (!toggle || !options) return;

    // The palette always starts closed.
    closePalette();

    toggle.addEventListener('click', function () {
      togglePalette();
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
