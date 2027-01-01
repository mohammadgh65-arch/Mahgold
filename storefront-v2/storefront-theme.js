(function () {
  'use strict';
  var key = 'mahgold_v2_skin';
  var skins = ['burgundy', 'amethyst', 'rose', 'sapphire', 'emerald', 'noir-gold'];
  var classes = skins.map(function (name) { return 'skin-' + name; });

  function normalize(value) {
    return skins.indexOf(value) >= 0 ? value : 'burgundy';
  }

  function apply(value) {
    var selected = normalize(value);
    document.body.classList.remove.apply(document.body.classList, classes);
    document.body.classList.remove('skin-default');
    document.body.classList.add('skin-' + selected);
    if (selected === 'burgundy') document.body.classList.add('skin-default');

    var switcher = document.querySelector('.skin-switcher');
    if (switcher) {
      switcher.querySelectorAll('[data-skin]').forEach(function (button) {
        var active = button.dataset.skin === selected;
        button.classList.toggle('active', active);
        button.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    return selected;
  }

  function savedFromStorage() {
    try { return normalize(window.localStorage.getItem(key)); }
    catch (_) { return 'burgundy'; }
  }

  function set(value) {
    var selected = apply(value);
    try { window.localStorage.setItem(key, selected); } catch (_) {}
    return selected;
  }

  apply(savedFromStorage());

  window.addEventListener('storage', function (event) {
    if (event.key === key) apply(event.newValue);
  });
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
        header.style.setProperty('background-color', 'color-mix(in srgb,var(--band-dark) 78%,transparent)', 'important');
        header.style.setProperty('background-image', 'none', 'important');
        header.style.setProperty('backdrop-filter', 'blur(16px) saturate(155%)', 'important');
        header.style.setProperty('-webkit-backdrop-filter', 'blur(16px) saturate(155%)', 'important');
        header.style.setProperty('border-bottom-color', 'color-mix(in srgb,var(--metal-mid) 62%,transparent)', 'important');
        header.style.setProperty('box-shadow', '0 8px 30px rgba(0,0,0,.34)', 'important');
      } else {
        header.style.setProperty('background-color', 'transparent', 'important');
        header.style.setProperty('background-image', 'none', 'important');
        header.style.setProperty('backdrop-filter', 'none', 'important');
        header.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
        header.style.setProperty('border-bottom-color', 'transparent', 'important');
        header.style.setProperty('box-shadow', 'none', 'important');
      }
      ticking = false;
    }
    function requestUpdate() {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(update);
    }
    window.addEventListener('scroll', requestUpdate, { passive: true });
    window.addEventListener('pageshow', update);
    window.addEventListener('resize', update, { passive: true });
    update();
  }

  installHeaderState();
  window.MahgoldTheme = Object.freeze({
    set: set,
    get: savedFromStorage,
    list: function () { return skins.slice(); }
  });
})();