/* Runs before CSS paints: match the stored theme preference (including auto).
   External file because the CSP forbids inline scripts. */
(function () {
  'use strict';
  try {
    var prefs = JSON.parse(localStorage.getItem('codex-webui-prefs-v1') || '{}');
    var query = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    var apply = function () {
      var theme = prefs.theme === 'auto'
        ? (query && query.matches ? 'light' : 'dark')
        : (prefs.theme === 'light' ? 'light' : 'dark');
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f5f8' : '#0b0c0e');
    };
    apply();
    if (prefs.theme === 'auto' && query) {
      if (query.addEventListener) query.addEventListener('change', apply);
      else if (query.addListener) query.addListener(apply);
    }
  } catch (error) {}
})();
