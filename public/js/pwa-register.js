(function () {
  if (!('serviceWorker' in navigator)) return;
  var swUrl = '/sw.js';
  window.addEventListener('load', function () {
    navigator.serviceWorker
      .register(swUrl)
      .then(function (reg) {
        // Throttle update checks — calling update + skipWaiting on every page
        // re-claimed clients and made hops feel slow.
        var now = Date.now();
        var last = 0;
        try {
          last = parseInt(sessionStorage.getItem('adhello-sw-checked') || '0', 10) || 0;
        } catch (_) {
          /* ignore */
        }
        if (!last || now - last > 5 * 60 * 1000) {
          try {
            sessionStorage.setItem('adhello-sw-checked', String(now));
          } catch (_) {
            /* ignore */
          }
          try {
            reg.update();
          } catch (_) {
            /* ignore */
          }
        }
        if (reg.waiting) {
          // Once per tab. Posting SKIP_WAITING on every page re-activated the
          // worker and iOS reloaded the document that had just been tapped —
          // the screen refreshed instead of opening the page. install() already
          // skipWaiting()s a normal update; this only nudges a worker left
          // waiting by an older script, and only the first time this tab sees it.
          var skipKey = 'adhello-sw-skip';
          var waitingUrl = '';
          try {
            waitingUrl = reg.waiting.scriptURL || '';
          } catch (_) {
            waitingUrl = '';
          }
          var already = '';
          try {
            already = sessionStorage.getItem(skipKey) || '';
          } catch (_) {
            already = '';
          }
          if (waitingUrl && already !== waitingUrl) {
            try {
              sessionStorage.setItem(skipKey, waitingUrl);
            } catch (_) {
              /* ignore */
            }
            try {
              reg.waiting.postMessage({ type: 'SKIP_WAITING' });
            } catch (_) {
              /* ignore */
            }
          }
        }
      })
      .catch(function () {});
  });
})();
