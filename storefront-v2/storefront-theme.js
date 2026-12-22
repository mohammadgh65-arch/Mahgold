(function () {
  'use strict';
  var key = 'mahgold_v2_skin';
  var skins = ['default', 'rose', 'burgundy', 'emerald', 'purple', 'navy', 'champagne'];
  var classes = skins.map(function (name) { return 'skin-' + name; });
  function normalize(value) { return skins.indexOf(value) >= 0 ? value : 'default'; }
  function apply(value) {
    var selected = normalize(value);
    document.body.classList.remove.apply(document.body.classList, classes);
    document.body.classList.add('skin-' + selected);
    var switcher = document.querySelector('.skin-switcher');
    if (switcher) switcher.querySelectorAll('[data-skin]').forEach(function (button) {
      button.classList.toggle('active', button.dataset.skin === selected);
    });
    return selected;
  }
  function installHeaderState() {
    var header = document.querySelector('#header');
    if (!header) return;
    var ticking = false;
    function update() {
      header.classList.remove('hide');
      header.classList.toggle('scrolled', Math.max(0, window.scrollY) > 8);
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
  var saved = 'default';
  try { saved = normalize(window.localStorage.getItem(key)); } catch (_) {}
  apply(saved);
  installHeaderState();
  window.MahgoldTheme = Object.freeze({
    set: function (value) {
      var selected = apply(value);
      try { window.localStorage.setItem(key, selected); } catch (_) {}
      return selected;
    },
    get: function () {
      try { return normalize(window.localStorage.getItem(key)); } catch (_) { return 'default'; }
    }
  });
})();