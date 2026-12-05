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
  // iOS Safari ignores user-scalable/maximum-scale and does not apply
  // touch-action to double-tap zoom, so block both gestures ourselves.
  var TAP_WINDOW = 350;
  var TAP_SLOP = 40;
  var lastTap = 0;
  var lastX = 0;
  var lastY = 0;

  function isInteractive(el) {
    return !!(el && el.closest && el.closest('button, a, input, textarea, select, label, [role="button"], [contenteditable="true"]'));
  }

  document.addEventListener('touchstart', function (event) {
    if (event.touches.length > 1) {
      event.preventDefault();
      return;
    }
    var touch = event.touches[0];
    var now = Date.now();
    var near = Math.abs(touch.clientX - lastX) < TAP_SLOP && Math.abs(touch.clientY - lastY) < TAP_SLOP;
    if (!isInteractive(event.target) && near && now - lastTap < TAP_WINDOW) {
      event.preventDefault();
      lastTap = 0;
      return;
    }
    lastTap = now;
    lastX = touch.clientX;
    lastY = touch.clientY;
  }, { passive: false, capture: true });

  ['gesturestart', 'gesturechange', 'gestureend'].forEach(function (name) {
    document.addEventListener(name, function (event) { event.preventDefault(); }, { passive: false });
  });

  sync();
  window.addEventListener('resize', sync);
  window.addEventListener('orientationchange', sync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', sync);
    window.visualViewport.addEventListener('scroll', sync);
  }
})();
