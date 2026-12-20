/**
 * Parse a fetch Response as JSON without surfacing raw parser errors. Render's restart page,
 * a login redirect, or any HTML reply otherwise shows up in Safari as
 * "The string did not match the expected pattern."
 * Resolves to { ok, j } where j.error explains what happened when the body was not JSON.
 */
function readJsonReply(r) {
  return r.text().then(function (txt) {
    try {
      return { ok: r.ok, j: txt ? JSON.parse(txt) : {} };
    } catch (_) {
      var msg;
      if (r.status >= 502 && r.status <= 504) {
        msg = 'AdHello is restarting after an update. Wait a minute, then try again.';
      } else if (r.status === 401 || r.status === 403 || (r.redirected && /\/login/.test(r.url || ''))) {
        msg = 'Your session expired. Refresh the page and sign in again.';
      } else {
        msg = 'The server sent an unexpected reply (' + r.status + '). Refresh the page and try again.';
      }
      return { ok: false, j: { success: false, error: msg } };
    }
  });
}

(function () {
  var mobileMenu = document.getElementById('mobileMenu');
  var mobileMenuPanel = mobileMenu ? mobileMenu.querySelector('div.absolute.inset-y-0.left-0') : null;
  var mobileMenuBtn = document.getElementById('mobileMenuBtn');
  var closeMobileMenuBtn = document.getElementById('closeMobileMenu');

  function openMobileMenu() {
    if (!mobileMenu || !mobileMenuPanel) return;
    // Clear stuck leave-nav frost / progress so they cannot block the hamburger.
    try { if (typeof hideNavLoading === 'function') hideNavLoading(); } catch (_) {}
    try { if (typeof hideNavProgress === 'function') hideNavProgress(); } catch (_) {}
    document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'mobile-menu' } }));
    // Force a cheap paint path (no blur) in case a stale stylesheet still has backdrop-filter.
    mobileMenu.style.setProperty('backdrop-filter', 'none', 'important');
    mobileMenu.style.setProperty('-webkit-backdrop-filter', 'none', 'important');
    mobileMenu.style.removeProperty('opacity');
    mobileMenu.style.removeProperty('transition');
    mobileMenuPanel.style.removeProperty('transform');
    mobileMenuPanel.style.removeProperty('transition');
    mobileMenu.classList.remove('hidden', 'pointer-events-none', 'opacity-0');
    mobileMenu.classList.add('opacity-100');
    mobileMenuPanel.classList.remove('-translate-x-full');
    document.body.classList.add('overflow-hidden');
  }

  function closeMobileMenu(opts) {
    if (!mobileMenu || !mobileMenuPanel) return;
    var instant = !!(opts && opts.instant);
    if (instant) {
      mobileMenu.style.setProperty('transition', 'none', 'important');
      mobileMenuPanel.style.setProperty('transition', 'none', 'important');
    }
    mobileMenu.classList.add('opacity-0');
    mobileMenu.classList.add('pointer-events-none');
    mobileMenu.classList.add('hidden');
    mobileMenuPanel.classList.add('-translate-x-full');
    document.body.classList.remove('overflow-hidden');
    if (instant) {
      // Restore transitions after this frame so the next open still animates.
      requestAnimationFrame(function () {
        mobileMenu.style.removeProperty('transition');
        mobileMenuPanel.style.removeProperty('transition');
      });
      return;
    }
    setTimeout(function () {
      if (mobileMenu.classList.contains('opacity-0')) mobileMenu.classList.add('hidden');
    }, 160);
  }

  // Real AdHello app icon inline (data URI). Same mark as Flooring chrome.
  // Must not hit the network — iOS aborts mid-nav image fetches and left an empty/
  // solid yellow square when we tried SVG fill-only or remote <img> src.
  var NAV_LOADING_ICON_SRC = 'data:image/png;base64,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';

  function ensureNavLoadingEl() {
    var el = document.getElementById('adhelloNavLoading');
    if (el && el.querySelector('img.adhello-nav-loader-icon')) {
      // Keep portal class so desktop sidebar grid does not shove this off-center.
      el.classList.add('app-body-portal');
      return el;
    }
    if (el) el.remove();
    el = document.createElement('div');
    el.id = 'adhelloNavLoading';
    // app-body-portal: desktop body.app-with-sidebar crushes other body children into
    // grid-column 2 / height:0 — without this the loader sits off-center in the content pane.
    el.className = 'app-body-portal';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-label', 'Loading');
    el.innerHTML =
      '<div class="adhello-nav-loader">' +
        '<svg class="adhello-nav-loader-ring" viewBox="0 0 80 80" aria-hidden="true">' +
          '<circle class="adhello-nav-loader-track" cx="40" cy="40" r="34" fill="none" />' +
          '<circle class="adhello-nav-loader-arc" cx="40" cy="40" r="34" fill="none" />' +
        '</svg>' +
        '<img class="adhello-nav-loader-icon" src="' + NAV_LOADING_ICON_SRC +
          '" alt="" width="48" height="48" decoding="sync" />' +
        '<button type="button" class="adhello-nav-loader-retry hidden" id="adhelloNavLoadingRetry">Still loading — tap to retry</button>' +
      '</div>';
    // Tap frost to dismiss if nav stalled (overlay must receive pointer events when on).
    // During a real leave, early taps must NOT clear the frost — iOS already discarded the
    // outgoing page, so dismissing reveals a pure white void until HTML arrives.
    el.addEventListener('click', function (ev) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.target && ev.target.id === 'adhelloNavLoadingRetry') {
        var pending = showNavLoading._pendingHref || '';
        hideNavLoading();
        try {
          // Retry must finish the hop the user clicked — reload() alone left them
          // stuck on the outgoing page (desktop "Still loading" trap).
          if (pending && pending !== window.location.href) {
            window.location.assign(pending);
          } else {
            window.location.reload();
          }
        } catch (e) { /* ignore */ }
        return;
      }
      if (showNavLoading._leaving) {
        var started = showNavLoading._shownAt || 0;
        // Desktop: allow dismiss sooner. iOS needs a longer lock to avoid white void.
        // Light SEO hops: shorter lock — frost was trapping Reviews/Q&A for too long.
        var pending = showNavLoading._pendingHref || '';
        var light = false;
        try {
          light = /\/(business-reviews|seo-qa|directory-seo|directory|local-seo|backlinks|seo-gap|reports|analytics|engagement)(\/|$)/.test(
            pending ? new URL(pending, window.location.origin).pathname : '',
          ) || /\/prospecting\/?(?:\?.*(?:tab=folders)|$)/.test(
            pending || '',
          );
        } catch (_) { light = false; }
        var lockMs = light
          ? (showNavLoading._isCoarsePointer === false ? 900 : 2000)
          : (showNavLoading._isCoarsePointer === false ? 2500 : 8000);
        if (Date.now() - started < lockMs) return;
      }
      hideNavLoading();
    });
    document.body.appendChild(el);
    return el;
  }

  function hideNavLoading() {
    clearTimeout(hideNavLoading._failSafe);
    hideNavLoading._failSafe = null;
    showNavLoading._leaving = false;
    showNavLoading._shownAt = 0;
    showNavLoading._pendingHref = '';
    document.documentElement.classList.remove('adhello-nav-loading');
    var el = document.getElementById('adhelloNavLoading');
    if (el) {
      el.classList.remove('is-on', 'is-stalled');
      var retry = el.querySelector('#adhelloNavLoadingRetry');
      if (retry) retry.classList.add('hidden');
    }
  }

  function isLikelyDesktopNav() {
    try {
      if (window.matchMedia && window.matchMedia('(max-width: 767px)').matches) return false;
      if (/iPhone|iPad|iPod/i.test(String(navigator.userAgent || ''))) return false;
    } catch (_) { /* ignore */ }
    return true;
  }

  /**
   * Full-page frosted loader (same as sidebar page changes).
   * @param {number|{failSafeMs?:number,untilPageShow?:boolean,href?:string}|null} [opts]
   *   - default / number / `{ failSafeMs }`: in-page work (short failsafe, default 3.5s)
   *   - `{ untilPageShow: true }`: real document navigation — keep frost until the next
   *     pageshow/load. After a short stall, desktop clears; iOS offers Retry.
   */
  function showNavLoading(opts) {
    document.documentElement.classList.add('adhello-nav-loading');
    var el = ensureNavLoadingEl();
    el.classList.remove('is-stalled');
    var retryBtn = el.querySelector('#adhelloNavLoadingRetry');
    if (retryBtn) retryBtn.classList.add('hidden');
    void el.offsetWidth;
    el.classList.add('is-on');
    clearTimeout(hideNavLoading._failSafe);
    var untilPageShow = !!(opts && typeof opts === 'object' && opts.untilPageShow);
    showNavLoading._leaving = untilPageShow;
    showNavLoading._shownAt = Date.now();
    showNavLoading._isCoarsePointer = !isLikelyDesktopNav();
    if (opts && typeof opts === 'object' && opts.href) {
      try {
        showNavLoading._pendingHref = new URL(String(opts.href), window.location.origin).href;
      } catch (_) {
        showNavLoading._pendingHref = String(opts.href || '');
      }
    }
    var desktopLeave = untilPageShow && isLikelyDesktopNav();
    var ms = 3500;
    var pendingHref = '';
    try {
      pendingHref = String((opts && opts.href) || showNavLoading._pendingHref || '');
    } catch (_) {
      pendingHref = '';
    }
    var lightDest = false;
    try {
      var pathOnly = pendingHref ? new URL(pendingHref, window.location.origin).pathname : '';
      lightDest = /\/(business-reviews|seo-qa|directory-seo|directory|local-seo|backlinks|seo-gap|reports|analytics|engagement)(\/|$)/.test(pathOnly)
        || /tab=folders/.test(pendingHref || '');
    } catch (_) {
      lightDest = false;
    }
    if (untilPageShow) {
      // Prefer frost until pageshow. Early peel (737) looked like "nothing opens";
      // never-clear stall (740) trapped the whole app behind the overlay.
      // Reviews/Q&A/Directory must not sit behind frost for many seconds — that looked
      // like "nothing works" even when HTML/hydrate was only briefly busy.
      if (lightDest) ms = desktopLeave ? 2200 : 3500;
      else ms = desktopLeave ? 8000 : 12000;
    } else if (typeof opts === 'number' && opts > 0) {
      ms = opts;
    } else if (opts && typeof opts.failSafeMs === 'number' && opts.failSafeMs > 0) {
      ms = opts.failSafeMs;
    }
    // Cap runaway overlays.
    if (untilPageShow) {
      ms = Math.min(ms, desktopLeave ? (lightDest ? 3500 : 12000) : (lightDest ? 5000 : 18000));
    } else if (!opts || (typeof opts !== 'number' && !(opts && opts.failSafeMs))) {
      ms = Math.min(ms, 3500);
    } else {
      ms = Math.min(ms, 120000);
    }
    // Leave-nav stall: show Retry only. Never auto location.assign/reload — that
    // aborted in-flight HTML for Today/Pipeline/Folders and forced manual refresh.
    hideNavLoading._failSafe = setTimeout(function () {
      if (untilPageShow && showNavLoading._leaving) {
        var stallEl = document.getElementById('adhelloNavLoading');
        if (stallEl) {
          stallEl.classList.add('is-stalled');
          var btn = stallEl.querySelector('#adhelloNavLoadingRetry');
          if (btn) btn.classList.remove('hidden');
          return;
        }
      }
      hideNavLoading();
    }, ms);
  }

  window.showNavLoading = showNavLoading;
  window.hideNavLoading = hideNavLoading;

  // Boot / restore: never leave a stuck frost from bfcache or a prior hop.
  hideNavLoading();

  function ensureNavProgressEl() {
    var el = document.getElementById('adhelloNavProgress');
    if (el) return el;
    el = document.createElement('div');
    el.id = 'adhelloNavProgress';
    el.className = 'app-body-portal';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    el.setAttribute('aria-hidden', 'true');
    el.innerHTML =
      '<div class="adhello-nav-progress-bar" aria-hidden="true"></div>' +
      '<button type="button" class="adhello-nav-progress-retry hidden" id="adhelloNavProgressRetry">Still opening — tap to retry</button>';
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) {
      retry.addEventListener('click', function (ev) {
        ev.preventDefault();
        ev.stopPropagation();
        var pending = showNavProgress._pendingHref || '';
        hideNavProgress();
        if (pending) {
          try { window.location.assign(pending); } catch (_) { window.location.href = pending; }
        } else {
          try { window.location.reload(); } catch (_) {}
        }
      });
    }
    document.body.appendChild(el);
    return el;
  }

  function hideNavProgress() {
    clearTimeout(hideNavProgress._stall);
    hideNavProgress._stall = null;
    showNavProgress._pendingHref = '';
    var el = document.getElementById('adhelloNavProgress');
    if (!el) return;
    el.classList.remove('is-on', 'is-stalled');
    el.setAttribute('aria-hidden', 'true');
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) retry.classList.add('hidden');
  }

  /** Thin top progress for light hops — never covers the screen or steals taps. */
  function showNavProgress(href) {
    var el = ensureNavProgressEl();
    hideNavLoading();
    try {
      showNavProgress._pendingHref = href
        ? new URL(String(href), window.location.origin).href
        : '';
    } catch (_) {
      showNavProgress._pendingHref = String(href || '');
    }
    el.classList.add('is-on');
    el.classList.remove('is-stalled');
    el.setAttribute('aria-hidden', 'false');
    var retry = el.querySelector('#adhelloNavProgressRetry');
    if (retry) retry.classList.add('hidden');
    clearTimeout(hideNavProgress._stall);
    // Mobile: surface Retry sooner — without auto-assign (that aborted in-flight HTML).
    var stallMs = isLikelyDesktopNav() ? 4500 : 2800;
    hideNavProgress._stall = setTimeout(function () {
      var bar = document.getElementById('adhelloNavProgress');
      if (!bar || !bar.classList.contains('is-on')) return;
      bar.classList.add('is-stalled');
      var btn = bar.querySelector('#adhelloNavProgressRetry');
      if (btn) btn.classList.remove('hidden');
    }, stallMs);
  }

  /** Real evidence for menu hops: click → pageshow / hydrate (not code-review guesses). */
  var NAV_TIMING_KEY = 'adhelloNavTimingPending';
  function markNavLeave(href) {
    try {
      var leaveUrl = href ? new URL(href, window.location.origin) : null;
      var payload = {
        t0: Date.now(),
        from: window.location.pathname + window.location.search,
        to: leaveUrl ? leaveUrl.pathname + leaveUrl.search : String(href || ''),
        coarse: !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches),
        version: (document.documentElement && document.documentElement.getAttribute('data-app-version')) || '',
      };
      sessionStorage.setItem(NAV_TIMING_KEY, JSON.stringify(payload));
    } catch (_) {}
  }
  function postNavTiming(body) {
    try {
      var json = JSON.stringify(body || {});
      if (navigator.sendBeacon) {
        var blob = new Blob([json], { type: 'application/json' });
        navigator.sendBeacon('/nav-timing.json', blob);
        return;
      }
      fetch('/nav-timing.json', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: json,
        keepalive: true,
      }).catch(function () {});
    } catch (_) {}
  }
  function reportNavPageshow() {
    var raw = null;
    try {
      raw = sessionStorage.getItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (!raw) return;
    var pending = null;
    try {
      pending = JSON.parse(raw);
    } catch (_) {
      pending = null;
    }
    if (!pending || !pending.t0) return;
    var pageshowMs = Date.now() - Number(pending.t0);
    var path = window.location.pathname + window.location.search;
    try {
      pending.pageshowAt = Date.now();
      pending.clickToPageshowMs = pageshowMs;
      pending.path = path;
      sessionStorage.setItem(NAV_TIMING_KEY, JSON.stringify(pending));
    } catch (_) {}
    postNavTiming({
      path: path,
      from: pending.from || '',
      version: pending.version || '',
      clickToPageshowMs: pageshowMs,
      coarse: !!pending.coarse,
    });
    if (window.location.search.indexOf('navDebug=1') >= 0) {
      try {
        console.info('[nav-timing] pageshow', path, pageshowMs + 'ms');
      } catch (_) {}
    }
  }
  function reportNavHydrate() {
    var raw = null;
    try {
      raw = sessionStorage.getItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (!raw) return;
    var pending = null;
    try {
      pending = JSON.parse(raw);
    } catch (_) {
      pending = null;
    }
    if (!pending || !pending.t0) return;
    var hydrateMs = Date.now() - Number(pending.t0);
    var path = window.location.pathname + window.location.search;
    postNavTiming({
      path: path,
      from: pending.from || '',
      version: pending.version || '',
      clickToPageshowMs: pending.clickToPageshowMs != null ? pending.clickToPageshowMs : null,
      clickToHydrateMs: hydrateMs,
      coarse: !!pending.coarse,
    });
    try {
      sessionStorage.removeItem(NAV_TIMING_KEY);
    } catch (_) {}
    if (window.location.search.indexOf('navDebug=1') >= 0) {
      try {
        console.info('[nav-timing] hydrate', path, hydrateMs + 'ms');
      } catch (_) {}
    }
  }
  window.addEventListener('adhello:inbox-hydrated', reportNavHydrate);
  // Pages without hydrate still clear the pending mark after a short settle.
  window.setTimeout(function () {
    try {
      var raw = sessionStorage.getItem(NAV_TIMING_KEY);
      if (!raw) return;
      var pending = JSON.parse(raw);
      if (pending && pending.pageshowAt && Date.now() - pending.pageshowAt > 8000) {
        sessionStorage.removeItem(NAV_TIMING_KEY);
      }
    } catch (_) {}
  }, 9000);

  function clearNavOverlaysForLeave(href) {
    closeMobileMenu({ instant: true });
    var panel = document.getElementById('mobilePanel');
    if (panel) {
      panel.classList.add('hidden', 'opacity-0', 'pointer-events-none');
      panel.style.display = 'none';
      panel.style.pointerEvents = 'none';
    }
    document.body.classList.remove('overflow-hidden');
    document.documentElement.classList.remove('ws-settings-navigating');
    markNavLeave(href || '');
    // In-app same-origin hops: thin progress only (never full-screen frost).
    // Frost trapped taps (760) and skip-lists left gaps (history/sequences/sales).
    // Keep frost only for auth/logout/external leaves.
    var useProgress = false;
    try {
      var leaveUrl = href ? new URL(href, window.location.origin) : null;
      var leavePath = leaveUrl ? leaveUrl.pathname : '';
      var sameOrigin = !!(leaveUrl && leaveUrl.origin === window.location.origin);
      var isAuthLeave = /\/(login|logout|signup|auth|oauth)(\/|$)/i.test(leavePath);
      useProgress = sameOrigin && !isAuthLeave && leavePath.charAt(0) === '/';
    } catch (_) {
      useProgress = false;
    }
    if (useProgress) {
      hideNavLoading();
      showNavProgress(href || '');
      return;
    }
    hideNavProgress();
    // Frost stays until next pageshow — do not preventDefault (browser owns nav).
    // Stall shows Retry only (never auto-assign).
    showNavLoading({ untilPageShow: true, href: href || '' });
  }

  if (mobileMenuBtn) {
    mobileMenuBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      openMobileMenu();
    });
  }
  if (closeMobileMenuBtn) {
    closeMobileMenuBtn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      closeMobileMenu();
    });
  }
  if (mobileMenu) {
    mobileMenu.addEventListener('click', function (e) {
      if (e.target === mobileMenu) closeMobileMenu();
    });
    mobileMenu.querySelectorAll('a,button').forEach(function (el) {
      if (el.id === 'closeMobileMenu' || el.id === 'mobileMenuBtn') return;
      if (el.id === 'wsSwitcherBtn' || el.closest('#wsSwitcherMenu')) return;
      if (el.classList && el.classList.contains('theme-toggle-btn')) return;
      if (el.hasAttribute('data-sidebar-new-toggle')) return;
      if (el.hasAttribute('data-get-app-share')) return;
      el.addEventListener('click', function (ev) {
        var href = el.getAttribute && el.getAttribute('href');
        var leaving = el.tagName === 'A' && href && href.charAt(0) !== '#' && !el.hasAttribute('download')
          && !(ev.metaKey || ev.ctrlKey || ev.shiftKey || ev.altKey || el.target === '_blank');
        if (leaving) {
          // Instantly hiding the drawer (clearNavOverlaysForLeave) cancels iOS's
          // default <a> navigation. preventDefault + immediate assign is the only
          // reliable hop — a delayed 5s assign (pre-777) aborted slow HTML; no
          // assign (777) left Reviews/Q&A stuck on the outgoing page.
          ev.preventDefault();
          var abs = href;
          try {
            abs = new URL(href, window.location.origin).href;
          } catch (_) {
            abs = href;
          }
          clearTimeout(clearNavOverlaysForLeave._menuNavWatch);
          clearNavOverlaysForLeave._menuNavWatch = null;
          clearNavOverlaysForLeave(abs);
          try {
            window.location.assign(abs);
          } catch (_) {
            window.location.href = abs;
          }
        } else closeMobileMenu();
      });
    });
  }

  // In-app nav: close overlays + show progress; do not preventDefault (breaks iOS nav).
  document.addEventListener('click', function (e) {
    var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
    if (!a) return;
    if (e.defaultPrevented) return;
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
    if (a.hasAttribute('download') || a.hasAttribute('data-no-nav-progress')) return;
    var href = a.getAttribute('href') || '';
    if (!href || href.charAt(0) === '#' || href.indexOf('javascript:') === 0) return;
    try {
      var u = new URL(href, window.location.origin);
      if (u.origin !== window.location.origin) return;
      if (u.pathname === window.location.pathname && u.search === window.location.search && u.hash) return;
      clearNavOverlaysForLeave(u.href);
    } catch (_) {
      return;
    }
  }, true);

  window.addEventListener('pageshow', function () {
    hideNavLoading();
    hideNavProgress();
    closeMobileMenu({ instant: true });
    clearTimeout(clearNavOverlaysForLeave._menuNavWatch);
    clearNavOverlaysForLeave._menuNavWatch = null;
    reportNavPageshow();
  });
  window.addEventListener('load', function () {
    hideNavLoading();
    hideNavProgress();
  });
  window.hideNavProgress = hideNavProgress;
  window.showNavProgress = showNavProgress;
  window.reportNavHydrate = reportNavHydrate;
  // Do not clear frost on tab focus while a leave nav is in flight — that revealed
  // the iOS white void under the spinner (blank screen after 1.0.673).
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && !showNavLoading._leaving) hideNavLoading();
  });
  // In-app link clicks that never leave (preventDefault later) used to leave the frost up.
  // The capture listener paints the infinite progress bar before that preventDefault.
  // Leaving the bar up looked like a refresh, and Retry then location.reload()'d.
  // Mobile menu hops preventDefault and assign — keep their bar.
  document.addEventListener(
    'click',
    function (e) {
      if (!e.defaultPrevented) return;
      var el = document.getElementById('adhelloNavLoading');
      if (el && el.classList.contains('is-on')) hideNavLoading();
      var t = e.target;
      var menuHop = t && t.closest && t.closest('#mobileMenu a[href]');
      if (!menuHop) hideNavProgress();
    },
    false
  );

  // Get the app / Share → native share or copy. Never navigate to /today as a fallback.
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('[data-get-app-share]');
    if (!btn) return;

    var standalone =
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true;
    var shareOnly = btn.getAttribute('data-get-app-share') === 'only' ||
      !!btn.getAttribute('data-get-app-share-url');

    // Installed PWA + sidebar "Get the app" → open the install page (already on device).
    if (standalone && !shareOnly) return;

    e.preventDefault();
    e.stopPropagation();
    closeMobileMenu();

    var title = btn.getAttribute('data-get-app-share-title')
      || (document.querySelector('.sidebar-ws-text .truncate') || {}).textContent
      || 'AdHello';
    var shareUrl = btn.getAttribute('data-get-app-share-url') || '';
    if (!shareUrl) {
      var href = btn.getAttribute('href') || '';
      if (href && href.charAt(0) === '/' && href.indexOf('/get-app') !== 0) {
        shareUrl = window.location.origin + href;
      } else if (href && /^https?:\/\//i.test(href)) {
        shareUrl = href;
      }
    }
    if (!shareUrl) shareUrl = window.location.origin + '/today';

    var invite = btn.getAttribute('data-get-app-share-text')
      || 'Here is a link to view and save your reviews app!';
    invite = String(invite).trim() || 'Here is a link to view and save your reviews app!';
    // Clipboard / SMS body: invite + URL. Share sheet also gets title + url for OG unfurl.
    var shareBody = invite + '\n' + shareUrl;

    var payload = {
      title: String(title).trim() || 'AdHello',
      text: shareBody,
      url: shareUrl,
    };

    function copiedFlash() {
      var prev = btn.getAttribute('data-share-label') || btn.textContent;
      if (!btn.getAttribute('data-share-label')) btn.setAttribute('data-share-label', prev);
      var label = btn.querySelector('[data-get-app-share-label]') || btn;
      if (label !== btn && label.textContent) label.textContent = 'Invite copied';
      else if (btn.tagName === 'BUTTON' || btn.getAttribute('role') === 'button') btn.textContent = 'Invite copied';
      setTimeout(function () {
        var original = btn.getAttribute('data-share-label');
        if (!original) return;
        if (label !== btn && label.tagName) label.textContent = original;
        else if (btn.tagName === 'BUTTON' || btn.getAttribute('role') === 'button') btn.textContent = original;
      }, 2000);
    }

    function copyFallback() {
      var done = function () { copiedFlash(); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        return navigator.clipboard.writeText(shareBody).then(done).catch(function () {
          window.prompt('Copy invite', shareBody);
        });
      }
      window.prompt('Copy invite', shareBody);
      return Promise.resolve();
    }

    if (typeof navigator.share === 'function') {
      navigator.share(payload).catch(function (err) {
        // AbortError = user cancelled; other failures → copy so we never dump them on Today.
        if (err && err.name === 'AbortError') return;
        copyFallback();
      });
      return;
    }
    copyFallback();
  });

  // Swipe right anywhere to pull the menu open, swipe left to push it closed (like the X app).
  // The panel follows the finger; release past ~35% or with a flick to finish.
  if (mobileMenu && mobileMenuPanel && window.matchMedia) {
    var phoneMq = window.matchMedia('(max-width: 767px)');
    var NO_SWIPE = 'input, textarea, select, [contenteditable="true"], canvas, video, [role="dialog"], [role="slider"], ' +
      '.leaflet-container, .gm-style, [data-no-swipe-nav]';
    // iOS Safari / Chrome use a swipe from the left edge for "back". Claiming touches that start in this
    // strip (preventDefault on touchstart) keeps that swipe for the menu; taps and vertical drags in the
    // strip are replayed by hand below.
    var EDGE_PX = 30;
    var drag = null;

    function scrollParent(el) {
      for (var n = el; n && n !== document.body && n !== document.documentElement; n = n.parentElement) {
        if (n.scrollHeight > n.clientHeight + 1) {
          var oy = window.getComputedStyle(n).overflowY;
          if (oy === 'auto' || oy === 'scroll') return n;
        }
      }
      return document.scrollingElement || document.documentElement;
    }

    function isOpen() {
      return !mobileMenu.classList.contains('hidden') && !mobileMenu.classList.contains('opacity-0');
    }

    function inHorizontalScroller(el) {
      for (var n = el; n && n !== document.body; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth + 1) {
          var ox = window.getComputedStyle(n).overflowX;
          if (ox === 'auto' || ox === 'scroll') return true;
        }
      }
      return false;
    }

    function setDragPosition(offset) {
      var w = drag.width;
      var x = Math.max(-w, Math.min(0, offset));
      mobileMenuPanel.style.transform = 'translateX(' + x + 'px)';
      mobileMenu.style.opacity = String(1 + x / w);
    }

    function clearDragStyles() {
      mobileMenuPanel.style.transition = '';
      mobileMenuPanel.style.transform = '';
      mobileMenu.style.transition = '';
      mobileMenu.style.opacity = '';
    }

    document.addEventListener('touchstart', function (e) {
      drag = null;
      if (!phoneMq.matches || e.touches.length !== 1) return;
      var t = e.touches[0];
      var open = isOpen();
      var target = e.target;
      var edge = false;
      // Never claim touches that start on controls — open or closed.
      // The hamburger lives in the left EDGE_PX strip; claiming it + preventDefault
      // ate the click (menu would not open). Same for nav links when the drawer is open.
      if (target && target.closest) {
        if (target.closest('a[href], button, summary, label, input, textarea, select, [role="button"]')) {
          return;
        }
      }
      if (open) {
        // Drawer open: only swipe-close from the dimmed backdrop. Pan gestures that
        // start on the panel (padding between links) called preventDefault and ate
        // the next Reviews/Q&A tap — menu stayed open with the row stuck :active.
        if (!(target === mobileMenu || (target && target.id === 'mobileMenu'))) {
          return;
        }
      } else {
        // Stale overflow lock (aborted swipe) with menu closed blocked re-open.
        if (document.body.classList.contains('overflow-hidden')) {
          if (mobileMenu.classList.contains('hidden')) {
            document.body.classList.remove('overflow-hidden');
          } else {
            return;
          }
        }
        if (target.closest && target.closest(NO_SWIPE)) return;
        edge = t.clientX <= EDGE_PX;
        if (!edge && inHorizontalScroller(target)) return;
      }
      drag = { x0: t.clientX, y0: t.clientY, t0: Date.now(), open: open, active: false, dead: false, edge: edge, target: target, width: mobileMenuPanel.offsetWidth || 288 };
      if (edge && e.cancelable) {
        e.preventDefault();
        drag.scroller = scrollParent(target);
        drag.scrollTop0 = drag.scroller.scrollTop;
      }
    }, { passive: false });

    document.addEventListener('touchmove', function (e) {
      if (!drag) return;
      var t = e.touches[0];
      var dx = t.clientX - drag.x0;
      var dy = t.clientY - drag.y0;
      if (drag.dead) {
        if (drag.scroller) drag.scroller.scrollTop = drag.scrollTop0 - dy;
        return;
      }
      if (!drag.active) {
        if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
        var wantsOpen = !drag.open && dx > 0;
        var wantsClose = drag.open && dx < 0;
        if (Math.abs(dx) < Math.abs(dy) * 1.2 || !(wantsOpen || wantsClose)) {
          drag.dead = true;
          drag.moved = true;
          return;
        }
        drag.active = true;
        drag.x0 = t.clientX;
        mobileMenuPanel.style.transition = 'none';
        mobileMenu.style.transition = 'none';
        if (!drag.open) {
          document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'mobile-menu' } }));
          mobileMenu.style.opacity = '0';
          mobileMenu.classList.remove('hidden', 'pointer-events-none');
          document.body.classList.add('overflow-hidden');
        }
        dx = 0;
      }
      e.preventDefault();
      drag.lastDx = dx;
      drag.lastT = Date.now();
      setDragPosition(drag.open ? dx : dx - drag.width);
    }, { passive: false });

    function endDrag(e) {
      if (!drag || !drag.active) {
        // A tap in the claimed edge strip lost its native click; replay it.
        if (drag && drag.edge && !drag.moved && e && e.type === 'touchend' && drag.target) {
          var tapTarget = drag.target.nodeType === 1 ? drag.target : drag.target.parentElement;
          if (tapTarget) {
            if (typeof tapTarget.focus === 'function') tapTarget.focus();
            tapTarget.click();
          }
        }
        drag = null;
        return;
      }
      var dx = drag.lastDx || 0;
      var velocity = dx / Math.max(1, (drag.lastT || Date.now()) - drag.t0);
      var travelled = Math.abs(dx) / drag.width;
      var finish = travelled > 0.35 || Math.abs(velocity) > 0.5;
      var shouldOpen = drag.open ? !finish : finish;
      // Let the transition run from the dragged position to the final one.
      void mobileMenuPanel.offsetWidth;
      clearDragStyles();
      if (shouldOpen) openMobileMenu();
      else closeMobileMenu();
      drag = null;
    }

    document.addEventListener('touchend', endDrag, { passive: true });
    document.addEventListener('touchcancel', endDrag, { passive: true });
  }
})();
(function () {
  var btn = document.getElementById('userMenuBtn');
  var panel = document.getElementById('userMenuPanel');
  function closeMenu() {
    if (!panel || !btn) return;
    panel.classList.add('hidden');
    btn.setAttribute('aria-expanded', 'false');
  }
  if (btn && panel) {
    btn.addEventListener('click', function (e) {
      e.stopPropagation();
      panel.classList.toggle('hidden');
      var isOpen = !panel.classList.contains('hidden');
      btn.setAttribute('aria-expanded', isOpen.toString());
      if (isOpen) {
        document.dispatchEvent(new CustomEvent('adhello:nav-popover', { detail: { id: 'user-menu' } }));
      }
    });
    document.addEventListener('click', closeMenu);
    document.addEventListener('adhello:nav-popover', function (e) {
      if (!e.detail || e.detail.id !== 'user-menu') closeMenu();
    });
    panel.addEventListener('click', function (e) { e.stopPropagation(); });
  }
})();

(function () {
  function setSidebarNewOpen(wrap, open) {
    var toggle = wrap.querySelector('[data-sidebar-new-toggle]');
    var menu = wrap.querySelector('.sidebar-new-menu');
    if (!toggle || !menu) return;
    menu.hidden = !open;
    wrap.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  }
  document.addEventListener('click', function (e) {
    var toggle = e.target.closest('[data-sidebar-new-toggle]');
    document.querySelectorAll('[data-sidebar-new]').forEach(function (wrap) {
      if (toggle && wrap.contains(toggle)) setSidebarNewOpen(wrap, !wrap.classList.contains('is-open'));
      else setSidebarNewOpen(wrap, false);
    });
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    document.querySelectorAll('[data-sidebar-new].is-open').forEach(function (wrap) { setSidebarNewOpen(wrap, false); });
  });

  var mlModal = document.getElementById('manualLeadModal');
  var mlOpen = document.getElementById('manualLeadOpen');
  var mlOpenM = document.getElementById('manualLeadOpenMobile');
  var mlOpenSidebar = document.getElementById('manualLeadOpenSidebar');
  var mlClose = document.getElementById('manualLeadClose');
  var mlCancel = document.getElementById('manualLeadCancel');
  var mlBackdrop = document.getElementById('manualLeadBackdrop');
  var mlForm = document.getElementById('manualLeadForm');
  var mlErr = document.getElementById('manualLeadError');
  var mlPushWrap = document.getElementById('manualLeadPushWrap');
  var mlPushList = document.getElementById('manualLeadPushList');
  var mlPushEmpty = document.getElementById('manualLeadPushEmpty');
  var mlPushLoading = document.getElementById('manualLeadPushLoading');
  var mlPushDenied = document.getElementById('manualLeadPushDenied');
  var mlPushPackages = [];
  var mlPushTeammates = [];
  var mlSubmitBtn = document.getElementById('manualLeadSubmit');

  function selectedManualPushPackageIds() {
    var ids = [];
    if (!mlPushList) return ids;
    mlPushList.querySelectorAll('input[name="pushPackageIds"]:checked').forEach(function (cb) {
      var id = String(cb.value || '').trim();
      if (id) ids.push(id);
    });
    return ids;
  }

  function selectedManualPushMemberIds() {
    var ids = [];
    if (!mlPushList) return ids;
    mlPushList.querySelectorAll('input[name="pushMemberIds"]:checked').forEach(function (cb) {
      var id = String(cb.value || '').trim();
      if (id) ids.push(id);
    });
    return ids;
  }

  function selectedManualPushCount() {
    return selectedManualPushPackageIds().length + selectedManualPushMemberIds().length;
  }

  function syncManualLeadSubmitLabel() {
    if (!mlSubmitBtn || mlSubmitBtn.disabled) return;
    var n = selectedManualPushCount();
    mlSubmitBtn.textContent = n ? ('Save & send to ' + n + ' teammate' + (n === 1 ? '' : 's')) : 'Save to pipeline';
  }

  function resetManualLeadPushUi() {
    if (mlPushList) {
      mlPushList.querySelectorAll('input[type="checkbox"]').forEach(function (cb) { cb.checked = false; });
    }
    syncManualLeadSubmitLabel();
  }

  function escapeHtml(s) {
    return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
  }

  function renderManualLeadPushTargets(packages, teammates) {
    mlPushPackages = Array.isArray(packages) ? packages : [];
    mlPushTeammates = Array.isArray(teammates) ? teammates : [];
    if (!mlPushWrap) return;
    mlPushWrap.setAttribute('data-manual-push-loaded', '1');
    if (mlPushLoading) mlPushLoading.classList.add('hidden');
    if (mlPushDenied) mlPushDenied.classList.add('hidden');
    if (!mlPushList) return;
    if (!mlPushPackages.length && !mlPushTeammates.length) {
      mlPushList.innerHTML = '';
      mlPushList.classList.add('hidden');
      if (mlPushEmpty) mlPushEmpty.classList.remove('hidden');
      syncManualLeadSubmitLabel();
      return;
    }
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    var html = '';
    if (mlPushTeammates.length) {
      html += '<p class="sm:col-span-2 text-[10px] font-black uppercase tracking-widest text-brand-muted">Workspace team (free referral)</p>';
      html += mlPushTeammates.map(function (tm) {
        var id = String(tm.id || '');
        var name = String(tm.name || tm.email || 'Teammate');
        var role = tm.role ? ' · ' + String(tm.role).toUpperCase() : '';
        var email = tm.email ? ' · ' + String(tm.email) : '';
        return '<label class="inline-flex items-start gap-2 rounded-xl border border-brand-border/60 dark:border-white/10 bg-white dark:bg-slate-900/60 px-3 py-2.5 text-sm font-semibold text-brand-dark dark:text-white cursor-pointer">'
          + '<input type="checkbox" name="pushMemberIds" value="' + escapeHtml(id) + '" class="mt-0.5 accent-brand-yellow" />'
          + '<span>' + escapeHtml(name) + '<span class="text-brand-muted">' + escapeHtml(role + email) + '</span></span>'
          + '</label>';
      }).join('');
    }
    if (mlPushPackages.length) {
      html += '<p class="sm:col-span-2 text-[10px] font-black uppercase tracking-widest text-brand-muted mt-1">Appointment packages</p>';
      html += mlPushPackages.map(function (pkg) {
        var id = String(pkg.id || '');
        var name = String(pkg.businessName || 'Contractor');
        var trade = pkg.trade ? ' · ' + String(pkg.trade) : '';
        return '<label class="inline-flex items-start gap-2 rounded-xl border border-brand-border/60 dark:border-white/10 bg-white dark:bg-slate-900/60 px-3 py-2.5 text-sm font-semibold text-brand-dark dark:text-white cursor-pointer">'
          + '<input type="checkbox" name="pushPackageIds" value="' + escapeHtml(id) + '" class="mt-0.5 accent-brand-yellow" />'
          + '<span>' + escapeHtml(name) + '<span class="text-brand-muted">' + escapeHtml(trade) + '</span></span>'
          + '</label>';
      }).join('');
    }
    mlPushList.innerHTML = html;
    mlPushList.classList.remove('hidden');
    mlPushList.querySelectorAll('input[type="checkbox"]').forEach(function (cb) {
      cb.addEventListener('change', syncManualLeadSubmitLabel);
    });
    syncManualLeadSubmitLabel();
  }

  function showManualLeadPushDenied() {
    if (mlPushLoading) mlPushLoading.classList.add('hidden');
    if (mlPushList) { mlPushList.innerHTML = ''; mlPushList.classList.add('hidden'); }
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    if (mlPushDenied) mlPushDenied.classList.remove('hidden');
    if (mlPushWrap) mlPushWrap.setAttribute('data-manual-push-loaded', '1');
  }

  function loadManualLeadPushTargets() {
    if (!mlPushWrap) return;
    if (mlPushWrap.getAttribute('data-manual-push-loaded') === '1') return;
    if (mlPushLoading) mlPushLoading.classList.remove('hidden');
    if (mlPushDenied) mlPushDenied.classList.add('hidden');
    if (mlPushEmpty) mlPushEmpty.classList.add('hidden');
    fetch('/appointments/appointment-packages/push-targets', { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
      .then(function (r) { return readJsonReply(r); })
      .then(function (_ref) {
        var ok = _ref.ok;
        var data = _ref.j;
        if (!ok || !data || !data.success) {
          showManualLeadPushDenied();
          return;
        }
        renderManualLeadPushTargets(data.packages || [], data.teammates || []);
      })
      .catch(function () {
        showManualLeadPushDenied();
      });
  }

  function loadManualLeadUploadFolders() {
    var select = document.getElementById('manualLeadUploadFolder');
    if (!select) return;
    var preferred = '';
    try { preferred = String(new URLSearchParams(window.location.search).get('folderKey') || '').trim(); } catch (_) { preferred = ''; }
    fetch('/prospecting/folders-inbox.json', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (res) { return res.json(); })
      .then(function (data) {
        var folders = data && Array.isArray(data.folders) ? data.folders : [];
        if (!folders.length) return;
        select.innerHTML = '';
        folders.forEach(function (folder) {
          if (!folder || !folder.key) return;
          var option = document.createElement('option');
          option.value = folder.key;
          option.textContent = folder.name || 'Folder';
          select.appendChild(option);
        });
        if (preferred && Array.prototype.some.call(select.options, function (opt) { return opt.value === preferred; })) {
          select.value = preferred;
        } else {
          var businesses = folders.find(function (folder) { return folder && folder.isPipelineDefault && String(folder.name || '') === 'Businesses'; });
          if (businesses && businesses.key) select.value = businesses.key;
        }
      })
      .catch(function () { /* keep the Businesses fallback option */ });
  }

  function openManualLead() {
    if (!mlModal) return;
    mlModal.classList.remove('hidden');
    mlModal.classList.add('flex');
    mlModal.setAttribute('aria-hidden', 'false');
    if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
    loadManualLeadUploadFolders();
    var mobileMenu = document.getElementById('mobileMenu');
    if (mobileMenu && !mobileMenu.classList.contains('hidden')) {
      mobileMenu.classList.add('hidden', 'opacity-0', 'pointer-events-none');
    }
    loadManualLeadPushTargets();
    var t = document.getElementById('manualTitle');
    if (t) setTimeout(function () { t.focus(); }, 100);
  }
  function closeManualLead() {
    if (!mlModal) return;
    mlModal.classList.add('hidden');
    mlModal.classList.remove('flex');
    mlModal.setAttribute('aria-hidden', 'true');
    if (mlForm) mlForm.reset();
    resetManualLeadPushUi();
    if (mlFileInput) { mlFileInput.value = ''; mlFileInput.disabled = false; if (mlFileName) { mlFileName.textContent = ''; mlFileName.classList.add('hidden'); } }
    if (mlUploadSubmit) { mlUploadSubmit.disabled = true; mlUploadSubmit.textContent = 'Upload & import'; }
    var mlUploadIcon = document.getElementById('manualLeadUploadIcon');
    var mlUploadSpinner = document.getElementById('manualLeadUploadSpinner');
    var mlUploadLoadingLabel = document.getElementById('manualLeadUploadLoadingLabel');
    var mlUploadIdleCopy = document.getElementById('manualLeadUploadIdleCopy');
    var mlUploadChooseLabel = document.getElementById('manualLeadUploadChooseLabel');
    if (mlUploadIcon) mlUploadIcon.classList.remove('hidden');
    if (mlUploadSpinner) mlUploadSpinner.classList.add('hidden');
    if (mlUploadLoadingLabel) mlUploadLoadingLabel.classList.add('hidden');
    if (mlUploadIdleCopy) mlUploadIdleCopy.classList.remove('hidden');
    if (mlUploadChooseLabel) mlUploadChooseLabel.classList.remove('hidden');
    switchManualLeadTab('single');
  }
  if (mlOpen) mlOpen.addEventListener('click', openManualLead);
  if (mlOpenM) mlOpenM.addEventListener('click', openManualLead);
  if (mlOpenSidebar) mlOpenSidebar.addEventListener('click', openManualLead);
  if (mlClose) mlClose.addEventListener('click', closeManualLead);
  if (mlCancel) mlCancel.addEventListener('click', closeManualLead);
  if (mlBackdrop) mlBackdrop.addEventListener('click', closeManualLead);
  if (mlForm) {
    mlForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
      var fd = new FormData(mlForm);
      var title = (fd.get('title') || '').toString().trim();
      if (!title) return;
      var websiteRaw = (fd.get('website') || '').toString().trim();
      if (websiteRaw && !/^https?:\/\//i.test(websiteRaw)) {
        websiteRaw = 'https://' + websiteRaw.replace(/^\/+/, '');
      }
      var payload = {
        title: title,
        email: (fd.get('email') || '').toString().trim() || undefined,
        phone: (fd.get('phone') || '').toString().trim() || undefined,
        website: websiteRaw || undefined,
        city: (fd.get('city') || '').toString().trim() || undefined,
        state: (fd.get('state') || '').toString().trim() || undefined,
        address: (fd.get('address') || '').toString().trim() || undefined,
        note: (fd.get('note') || '').toString().trim() || undefined,
        source: 'manual',
      };
      var oppBoard = document.getElementById('oppBoard');
      if (oppBoard) {
        payload.opportunityPipelineId = oppBoard.getAttribute('data-pipeline-id') || '';
        payload.opportunityStageId = oppBoard.getAttribute('data-first-stage-id') || '';
      }
      var pushPackageIds = selectedManualPushPackageIds();
      var pushMemberIds = selectedManualPushMemberIds();
      var pushCount = pushPackageIds.length + pushMemberIds.length;
      var btn = document.getElementById('manualLeadSubmit');
      if (btn) { btn.disabled = true; btn.textContent = pushCount ? 'Saving & sending…' : 'Saving…'; }
      if (pushMemberIds.length && !payload.phone && !payload.email) {
        if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
        if (mlErr) {
          mlErr.textContent = 'Add a phone or email before sending a free referral to teammates.';
          mlErr.classList.remove('hidden');
        }
        return;
      }
      fetch('/leads/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (_ref) {
          var ok = _ref.ok;
          var data = _ref.j;
          if (!(ok && data && data.success)) {
            if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
            if (mlErr) {
              mlErr.textContent = (data && data.error) ? data.error : 'Could not save lead.';
              mlErr.classList.remove('hidden');
            }
            return null;
          }
          if (!pushCount) return { data: data, pushed: null, teammatePushed: null };
          var leadPayload = {
            name: title,
            phone: payload.phone || null,
            email: payload.email || null,
            preview: payload.note || null,
            leadKey: data.key || null,
            city: payload.city || null,
            address: payload.address || null,
          };
          var packagePromise = pushPackageIds.length
            ? fetch('/appointments/appointment-packages/deliver-lead-bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(Object.assign({}, leadPayload, {
                  packageIds: pushPackageIds,
                  formName: 'Added from workspace',
                  source: 'agency',
                })),
              }).then(function (r2) { return readJsonReply(r2); })
            : Promise.resolve(null);
          var teammatePromise = pushMemberIds.length
            ? fetch('/appointments/appointment-packages/deliver-teammate-bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
                body: JSON.stringify(Object.assign({}, leadPayload, {
                  memberIds: pushMemberIds,
                })),
              }).then(function (r3) { return readJsonReply(r3); })
            : Promise.resolve(null);
          return Promise.all([packagePromise, teammatePromise]).then(function (parts) {
            return { data: data, pushed: parts[0], teammatePushed: parts[1] };
          });
        })
        .then(function (result) {
          if (!result) return;
          if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
          var data = result.data;
          var pushed = result.pushed;
          var teammatePushed = result.teammatePushed;
          var packageFail = pushed && !(pushed.ok && pushed.j && pushed.j.success);
          var teammateFail = teammatePushed && !(teammatePushed.ok && teammatePushed.j && teammatePushed.j.success);
          if (packageFail || teammateFail) {
            var errMsg = (teammateFail && teammatePushed.j && teammatePushed.j.error)
              || (packageFail && pushed.j && pushed.j.error)
              || 'Could not send to teammates.';
            if (mlErr) {
              mlErr.textContent = 'Saved to pipeline, but send failed: ' + errMsg;
              mlErr.classList.remove('hidden');
            }
            return;
          }
          closeManualLead();
          var pipelineId = (data && data.pipelineId) || (oppBoard && oppBoard.getAttribute('data-pipeline-id')) || '';
          var here = window.location.pathname || '';
          var stay = here.indexOf('/today') === 0 || here.indexOf('/opportunities') === 0;
          var nextPath = stay ? here : '/opportunities';
          var q = pipelineId ? ('?pipeline=' + encodeURIComponent(pipelineId)) : '';
          var sentCount = ((pushed && pushed.j && pushed.j.count) || 0) + ((teammatePushed && teammatePushed.j && teammatePushed.j.count) || 0);
          if (sentCount) {
            q += (q ? '&' : '?') + 'pushed=' + encodeURIComponent(String(sentCount));
          }
          window.location.href = nextPath + q;
        })
        .catch(function () {
          if (btn) { btn.disabled = false; syncManualLeadSubmitLabel(); }
          if (mlErr) {
            mlErr.textContent = 'Network error. Try again.';
            mlErr.classList.remove('hidden');
          }
        });
    });
  }

  // Tab switching
  var mlTabSingle = document.getElementById('manualLeadTabSingle');
  var mlTabUpload = document.getElementById('manualLeadTabUpload');
  var mlSingleTab = document.getElementById('manualLeadSingleTab');
  var mlUploadTab = document.getElementById('manualLeadUploadTab');
  var mlSubtitle = document.getElementById('manualLeadSubtitle');

  function switchManualLeadTab(tab) {
    var isUpload = (tab === 'upload');
    [mlSingleTab, mlUploadTab].forEach(function (el) { if (el) el.classList.add('hidden'); });
    if (isUpload && mlUploadTab) mlUploadTab.classList.remove('hidden');
    if (!isUpload && mlSingleTab) mlSingleTab.classList.remove('hidden');
    if (mlTabSingle) {
      mlTabSingle.classList.toggle('bg-white', !isUpload);
      mlTabSingle.classList.toggle('dark:bg-slate-900', !isUpload);
      mlTabSingle.classList.toggle('shadow-sm', !isUpload);
      mlTabSingle.classList.toggle('text-brand-dark', !isUpload);
      mlTabSingle.classList.toggle('dark:text-white', !isUpload);
      mlTabSingle.classList.toggle('text-brand-muted', isUpload);
      mlTabSingle.classList.toggle('dark:text-slate-400', isUpload);
      mlTabSingle.setAttribute('aria-selected', isUpload ? 'false' : 'true');
    }
    if (mlTabUpload) {
      mlTabUpload.classList.toggle('bg-white', isUpload);
      mlTabUpload.classList.toggle('dark:bg-slate-900', isUpload);
      mlTabUpload.classList.toggle('shadow-sm', isUpload);
      mlTabUpload.classList.toggle('text-brand-dark', isUpload);
      mlTabUpload.classList.toggle('dark:text-white', isUpload);
      mlTabUpload.classList.toggle('text-brand-muted', !isUpload);
      mlTabUpload.classList.toggle('dark:text-slate-400', !isUpload);
      mlTabUpload.setAttribute('aria-selected', isUpload ? 'true' : 'false');
    }
    if (mlSubtitle) {
      mlSubtitle.textContent = isUpload
        ? 'Drop a CSV or Excel file with business names, phones, emails, and addresses.'
        : 'For referrals, events, or anyone you met offline — same pipeline as scraped leads.';
    }
    if (mlErr) { mlErr.classList.add('hidden'); mlErr.textContent = ''; }
    var mlUploadErr = document.getElementById('manualLeadUploadError');
    if (mlUploadErr) { mlUploadErr.classList.add('hidden'); mlUploadErr.textContent = ''; }
  }

  if (mlTabSingle) mlTabSingle.addEventListener('click', function () { switchManualLeadTab('single'); });
  if (mlTabUpload) mlTabUpload.addEventListener('click', function () { switchManualLeadTab('upload'); });

  // Upload file input handling
  var mlFileInput = document.getElementById('manualLeadFileInput');
  var mlFileName = document.getElementById('manualLeadFileName');
  var mlUploadSubmit = document.getElementById('manualLeadUploadSubmit');
  var mlUploadForm = document.getElementById('manualLeadUploadForm');

  if (mlFileInput && mlUploadSubmit) {
    mlFileInput.addEventListener('change', function () {
      var file = mlFileInput.files && mlFileInput.files[0];
      if (file) {
        if (mlFileName) { mlFileName.textContent = file.name; mlFileName.classList.remove('hidden'); }
        mlUploadSubmit.disabled = false;
        mlUploadSubmit.classList.remove('bg-brand-yellow/40', 'text-slate-400', 'dark:text-slate-600', 'cursor-not-allowed');
        mlUploadSubmit.classList.add('bg-brand-yellow', 'text-slate-900', 'cursor-pointer', 'hover:brightness-105');
        mlUploadSubmit.style.pointerEvents = 'auto';
      } else {
        if (mlFileName) { mlFileName.textContent = ''; mlFileName.classList.add('hidden'); }
        mlUploadSubmit.disabled = true;
        mlUploadSubmit.classList.add('bg-brand-yellow/40', 'text-slate-400', 'dark:text-slate-600', 'cursor-not-allowed');
        mlUploadSubmit.classList.remove('bg-brand-yellow', 'text-slate-900', 'cursor-pointer', 'hover:brightness-105');
        mlUploadSubmit.style.pointerEvents = 'none';
      }
    });
  }

  if (mlUploadForm) {
    var mlUploadIcon = document.getElementById('manualLeadUploadIcon');
    var mlUploadSpinner = document.getElementById('manualLeadUploadSpinner');
    var mlUploadLoadingLabel = document.getElementById('manualLeadUploadLoadingLabel');
    var mlUploadIdleCopy = document.getElementById('manualLeadUploadIdleCopy');
    var mlUploadChooseLabel = document.getElementById('manualLeadUploadChooseLabel');

    function setManualLeadUploadLoading(isLoading) {
      if (mlUploadIcon) mlUploadIcon.classList.toggle('hidden', isLoading);
      if (mlUploadSpinner) mlUploadSpinner.classList.toggle('hidden', !isLoading);
      if (mlUploadLoadingLabel) mlUploadLoadingLabel.classList.toggle('hidden', !isLoading);
      if (mlUploadIdleCopy) mlUploadIdleCopy.classList.toggle('hidden', isLoading);
      if (mlUploadChooseLabel) mlUploadChooseLabel.classList.toggle('hidden', isLoading);
      if (mlFileName && isLoading) mlFileName.classList.add('hidden');
      if (mlFileInput) mlFileInput.disabled = isLoading;
    }

    mlUploadForm.addEventListener('submit', function (e) {
      e.preventDefault();
      var file = mlFileInput && mlFileInput.files && mlFileInput.files[0];
      if (!file) return;
      var mlUploadErr = document.getElementById('manualLeadUploadError');
      if (mlUploadErr) { mlUploadErr.classList.add('hidden'); mlUploadErr.textContent = ''; }
      setManualLeadUploadLoading(true);
      if (mlUploadSubmit) { mlUploadSubmit.disabled = true; mlUploadSubmit.textContent = 'Importing…'; }
      var fd = new FormData();
      fd.append('csvfile', file);
      var folderSelect = document.getElementById('manualLeadUploadFolder');
      var folderKey = folderSelect ? String(folderSelect.value || '').trim() : '';
      if (!folderKey) {
        try { folderKey = String(new URLSearchParams(window.location.search).get('folderKey') || '').trim(); } catch (_) { folderKey = ''; }
      }
      if (folderKey) fd.append('folderKey', folderKey);
      fetch('/leads/import', {
        method: 'POST',
        headers: { Accept: 'application/json' },
        body: fd,
      })
        .then(function (r) { return readJsonReply(r); })
        .then(function (_ref) {
          var ok = _ref.ok;
          var data = _ref.j;
          setManualLeadUploadLoading(false);
          if (mlUploadSubmit) { mlUploadSubmit.disabled = false; mlUploadSubmit.textContent = 'Upload & import'; }
          if (ok && data.success) {
            closeManualLead();
            window.location.href = '/prospecting?tab=pipeline&origin=csv&includeFoldered=1&source=all&imported=' + (data.imported || 0) + '&created=' + (data.created || 0) + '&updated=' + (data.updated || 0) + '&skipped=' + (data.skipped || 0) + '&failed=' + (data.failed || 0) + (data.folderKey ? '&folderKey=' + encodeURIComponent(data.folderKey) : '') + (data.realEstateImport ? '&realEstate=1' : '');
            return;
          }
          if (mlFileName && file) {
            mlFileName.textContent = file.name;
            mlFileName.classList.remove('hidden');
          }
          if (mlUploadErr) {
            mlUploadErr.textContent = (data && data.error) ? data.error : 'Import failed. Check file format.';
            mlUploadErr.classList.remove('hidden');
          }
        })
        .catch(function () {
          setManualLeadUploadLoading(false);
          if (mlUploadSubmit) { mlUploadSubmit.disabled = false; mlUploadSubmit.textContent = 'Upload & import'; }
          if (mlFileName && file) {
            mlFileName.textContent = file.name;
            mlFileName.classList.remove('hidden');
          }
          if (mlUploadErr) {
            mlUploadErr.textContent = 'Network error. Try again.';
            mlUploadErr.classList.remove('hidden');
          }
        });
    });
  }

  // Wire up upload cancel
  var mlUploadCancel = document.getElementById('manualLeadUploadCancel');
  if (mlUploadCancel) mlUploadCancel.addEventListener('click', closeManualLead);

  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape' || !mlModal || mlModal.classList.contains('hidden')) return;
    closeManualLead();
  });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var afm = document.getElementById('callRoutingWalkthroughModal');
    if (afm && !afm.classList.contains('hidden')) {
      if (typeof window.closeCallRoutingWalkthrough === 'function') window.closeCallRoutingWalkthrough();
      else if (typeof window.closeAgentFirstSetupWizard === 'function') window.closeAgentFirstSetupWizard();
      return;
    }
  });
})();
