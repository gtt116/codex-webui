/* Runs before CSS paints: match the stored theme preference (default auto).
   External file because the CSP forbids inline scripts. */
(function () {
  'use strict';
  try {
    var prefs = JSON.parse(localStorage.getItem('codex-webui-prefs-v1') || '{}');
    var query = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    var fixed = prefs.theme === 'light' || prefs.theme === 'dark' ? prefs.theme : null;
    var apply = function () {
      var theme = fixed || (query && query.matches ? 'light' : 'dark');
      document.documentElement.dataset.theme = theme;
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', theme === 'light' ? '#f4f5f8' : '#0b0c0e');
    };
    apply();
    if (!fixed && query) {
      if (query.addEventListener) query.addEventListener('change', apply);
      else if (query.addListener) query.addListener(apply);
    }
  } catch (error) {}
})();
