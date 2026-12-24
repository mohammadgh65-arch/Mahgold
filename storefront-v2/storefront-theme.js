(function () {
  'use strict';
  var key = 'mahgold_v2_skin';
  var themes = {
    default: {gold:'#e6a0a9',goldLight:'#ffd4d7',bandMain:'#8e2944',bandDark:'#260b18',base:'#6f1934',mid:'#c34c68',hi:'#ffe0df',low:'#310b1c',shadow:'rgba(30,5,16,.42)'},
    rose: {gold:'#f0a6b8',goldLight:'#ffd9e2',bandMain:'#9d4967',bandDark:'#2e1022',base:'#7b294b',mid:'#d97898',hi:'#ffe7ee',low:'#351022',shadow:'rgba(30,8,22,.4)'},
    burgundy: {gold:'#c59be9',goldLight:'#ead6ff',bandMain:'#68418b',bandDark:'#1b102d',base:'#4a286e',mid:'#9d70ca',hi:'#f2e5ff',low:'#211033',shadow:'rgba(15,7,28,.44)'},
    emerald: {gold:'#8ed8c0',goldLight:'#d0fff0',bandMain:'#236d68',bandDark:'#092b2b',base:'#155653',mid:'#4ca99a',hi:'#d9fff3',low:'#082e30',shadow:'rgba(4,22,25,.42)'},
    purple: {gold:'#9fc8ff',goldLight:'#d8eaff',bandMain:'#315b9b',bandDark:'#0b1835',base:'#1d3f79',mid:'#5487ca',hi:'#e5f1ff',low:'#0b1b3d',shadow:'rgba(4,12,32,.44)'},
    navy: {gold:'#e9cf9b',goldLight:'#fff0c8',bandMain:'#806344',bandDark:'#241a12',base:'#6e4d2d',mid:'#c4a06a',hi:'#fff2d6',low:'#392615',shadow:'rgba(28,18,8,.4)'}
  };
  var names = Object.keys(themes);
  var classes = names.map(function (name) { return 'skin-' + name; });

  function normalize(value) {
    return Object.prototype.hasOwnProperty.call(themes, value) ? value : 'default';
  }

  function apply(value) {
    var selected = normalize(value);
    var theme = themes[selected];
    var root = document.body;

    root.classList.remove.apply(root.classList, classes);
    root.classList.add('skin-' + selected);

    root.style.setProperty('--gold', theme.gold);
    root.style.setProperty('--gold-light', theme.goldLight);
    root.style.setProperty('--band-main', theme.bandMain);
    root.style.setProperty('--band-dark', theme.bandDark);
    root.style.setProperty('--metal-base', theme.base);
    root.style.setProperty('--metal-mid', theme.mid);
    root.style.setProperty('--metal-hi', theme.hi);
    root.style.setProperty('--metal-low', theme.low);
    root.style.setProperty('--metal-shadow', theme.shadow);
    root.style.setProperty('--metal-gradient', 'linear-gradient(112deg,' + theme.low + ' 0%,' + theme.base + ' 22%,' + theme.hi + ' 43%,' + theme.mid + ' 58%,' + theme.hi + ' 72%,' + theme.low + ' 100%)');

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
    catch (_) { return 'default'; }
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
        header.style.setProperty('background-color', 'var(--band-dark)', 'important');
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

    window.addEventListener('scroll', requestUpdate, { passive:true });
    window.addEventListener('pageshow', update);
    window.addEventListener('resize', update, { passive:true });
    update();
  }

  installHeaderState();

  window.MahgoldTheme = Object.freeze({
    set: set,
    get: savedFromStorage,
    list: function () { return names.slice(); }
  });
})();