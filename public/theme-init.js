/* Runs before CSS paints on the login page: match the theme picked in the app.
   External file because the CSP forbids inline scripts. */
(function () {
  'use strict';
  try {
    var prefs = JSON.parse(localStorage.getItem('codex-webui-prefs-v1') || '{}');
    if (prefs.theme === 'light') document.documentElement.dataset.theme = 'light';
  } catch (error) {}
})();
