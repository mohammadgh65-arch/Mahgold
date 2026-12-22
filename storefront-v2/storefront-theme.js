(function () {
  'use strict';
  var key = 'mahgold_v2_skin';
  var skins = ['default', 'rose', 'burgundy', 'emerald', 'purple', 'navy', 'champagne'];
  var classes = skins.filter(function (name) { return name !== 'default'; }).map(function (name) { return 'skin-' + name; });
  function normalize(value) { return skins.indexOf(value) >= 0 ? value : 'default'; }
  function apply(value) {
    var selected = normalize(value);
    document.body.classList.remove.apply(document.body.classList, classes);
    if (selected !== 'default') document.body.classList.add('skin-' + selected);
    var switcher = document.querySelector('.skin-switcher');
    if (switcher) switcher.querySelectorAll('[data-skin]').forEach(function (button) {
      button.classList.toggle('active', button.dataset.skin === selected);
    });
    return selected;
  }
  var saved = 'default';
  try { saved = normalize(window.localStorage.getItem(key)); } catch (_) {}
  apply(saved);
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