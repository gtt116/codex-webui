/* Size the shell to the visible viewport. Offset pinning is enabled only
   while a text field has focus, so normal scrolling cannot move the app. */
(function () {
  'use strict';
  var syncScheduled = false;
  var textEntryFocused = false;

  function isTextEntry(el) {
    return !!(el && (
      el.tagName === 'INPUT'
      || el.tagName === 'TEXTAREA'
      || el.isContentEditable
    ));
  }

  function sync() {
    var vv = window.visualViewport;
    var h = Math.round((vv && vv.height) || window.innerHeight || 0);
    var w = Math.round((vv && vv.width) || window.innerWidth || 0);
    var top = textEntryFocused ? Math.round((vv && vv.offsetTop) || 0) : 0;
    var left = textEntryFocused ? Math.round((vv && vv.offsetLeft) || 0) : 0;
    var style = document.documentElement.style;
    if (h > 0) style.setProperty('--app-height', h + 'px');
    if (w > 0) style.setProperty('--app-width', w + 'px');
    style.setProperty('--app-top', top + 'px');
    style.setProperty('--app-left', left + 'px');
  }

  function scheduleSync() {
    if (syncScheduled) return;
    syncScheduled = true;
    requestAnimationFrame(() => {
      syncScheduled = false;
      sync();
    });
  }

  document.addEventListener('focusin', (event) => {
    textEntryFocused = isTextEntry(event.target);
    scheduleSync();
  });
  document.addEventListener('focusout', () => {
    textEntryFocused = false;
    scheduleSync();
  });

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
  window.addEventListener('resize', scheduleSync);
  window.addEventListener('orientationchange', scheduleSync);
  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', scheduleSync);
    window.visualViewport.addEventListener('scroll', function () {
      if (textEntryFocused) scheduleSync();
    });
  }
})();
