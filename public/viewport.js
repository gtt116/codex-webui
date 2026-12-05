/* Pin the shell to the visible viewport, including browser keyboard panning. */
(function () {
  'use strict';
  function sync() {
    var vv = window.visualViewport;
    var h = Math.round((vv && vv.height) || window.innerHeight || 0);
    var w = Math.round((vv && vv.width) || window.innerWidth || 0);
    var top = Math.round((vv && vv.offsetTop) || 0);
    var left = Math.round((vv && vv.offsetLeft) || 0);
    var style = document.documentElement.style;
    if (h > 0) style.setProperty('--app-height', h + 'px');
    if (w > 0) style.setProperty('--app-width', w + 'px');
    style.setProperty('--app-top', top + 'px');
    style.setProperty('--app-left', left + 'px');
  }
  // Webviews ignore touch-action for double-tap zoom, so swallow the second
  // tap of a double tap unless it lands on something meant to be tapped twice.
  var lastTap = 0;
  document.addEventListener('touchend', function (event) {
    var now = Date.now();
    var el = event.target;
    var interactive = el && el.closest && el.closest('button, a, input, textarea, select, label, [role="button"]');
    if (!interactive && now - lastTap < 320) event.preventDefault();
    lastTap = now;
  }, { passive: false });

  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', sync);
    window.visualViewport.addEventListener('scroll', sync);
  }
})();
