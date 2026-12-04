/**
 * Nav frost + service worker guards for iOS blank / false-offline / slow hops.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');

describe('adhelloNavLoading stuck-spinner guard', () => {
  it('captures pointer events when on and keeps frost during leave nav', () => {
    const css = fs.readFileSync(path.join(root, 'public/css/custom.css'), 'utf8');
    assert.match(css, /#adhelloNavLoading\.is-on[\s\S]*pointer-events:\s*auto\s*!important/);
    assert.match(css, /body\.app-with-sidebar\s*>\s*#adhelloNavLoading\.is-on/);

    const js = fs.readFileSync(path.join(root, 'public/js/navbar-shell.js'), 'utf8');
    assert.match(js, /untilPageShow/);
    assert.match(js, /untilPageShow:\s*true/);
    assert.match(js, /_pendingHref/);
    assert.match(js, /isLikelyDesktopNav/);
    // In-app same-origin hops: thin pointer-events:none progress (never frost).
    assert.match(js, /function clearNavOverlaysForLeave/);
    assert.match(js, /useProgress/);
    assert.match(js, /showNavProgress\(href/);
    assert.match(js, /function showNavProgress/);
    assert.match(js, /adhelloNavProgress/);
    assert.match(js, /isAuthLeave/);
    assert.match(js, /Never claim touches that start on controls/i);
    assert.match(js, /hamburger lives in the left EDGE_PX/);
    assert.match(js, /only swipe-close from the dimmed backdrop/i);
    assert.match(js, /_menuNavWatch/);
    assert.match(js, /Stale overflow lock/);
    assert.match(js, /adhelloNavLoadingRetry/);
    // Cancelled clicks must drop the infinite progress bar (Retry was reloading).
    assert.match(js, /if \(!menuHop\) hideNavProgress\(\)/);
    assert.match(js, /adhelloNavProgressRetry/);
    assert.match(js, /is-stalled/);
    assert.match(js, /showNavLoading\._leaving/);
    // Manual Retry still assigns — automatic stall frost / delayed menu watchdog must not.
    assert.match(js, /adhelloNavLoadingRetry[\s\S]*location\.assign\(pending\)/);
    // Mobile menu: hide cancels iOS default nav — immediate assign (not delayed).
    assert.match(js, /cancels iOS/);
    assert.match(js, /window\.location\.assign\(abs\)/);
    assert.doesNotMatch(
      js,
      /_menuNavWatch = setTimeout\(function \(\) \{\s*if \(window\.location\.href === from\)/,
    );
    assert.doesNotMatch(
      js,
      /hideNavLoading\._failSafe = setTimeout\(function \(\) \{\s*var pending = showNavLoading\._pendingHref/,
    );
    assert.match(css, /#adhelloNavProgress/);
    assert.match(css, /#adhelloNavProgress[\s\S]*pointer-events:\s*none\s*!important/);
  });

  it('service worker never intercepts HTML and cache-firsts shell assets', () => {
    const sw = fs.readFileSync(path.join(root, 'public/sw.js'), 'utf8');
    // Trailing comma after CACHE_VERSION made the SW a SyntaxError since 1.0.742.
    assert.match(sw, /const CACHE_VERSION = 'adhello-pwa-v1\.0\.\d+';/);
    assert.doesNotMatch(sw, /const CACHE_VERSION = '[^']+',\s*\nconst SHELL/);
    assert.match(sw, /adhello-pwa-v1\.0\.\d+/);
    assert.doesNotMatch(sw, /AbortController/);
    assert.match(sw, /req\.mode === 'navigate'\) return/);
    assert.match(sw, /accept\.includes\('text\/html'\)\) return/);
    assert.doesNotMatch(sw, /mode === 'navigate'[\s\S]{0,200}respondWith/);
    // Versioned assets must not network-first (that re-downloaded CSS/JS every hop).
    assert.doesNotMatch(sw, /versioned\s*\?\s*fetch\(req\)/);
    assert.match(sw, /caches\.match\(req\)/);
    assert.match(sw, /cached \|\| fetching/);
    // Claiming open clients made iOS reload the page that was just tapped.
    assert.doesNotMatch(sw, /clients\.claim\(/);
    assert.match(sw, /assetContentTypeOk/);
    assert.match(sw, /text\/html/);
  });

  it('pwa-register throttles SW update checks', () => {
    const js = fs.readFileSync(path.join(root, 'public/js/pwa-register.js'), 'utf8');
    assert.match(js, /adhello-sw-checked/);
    assert.match(js, /5 \* 60 \* 1000/);
    assert.doesNotMatch(js, /CLEAR_CACHES/);
    // Once per tab — posting SKIP_WAITING on every load reloaded iOS mid-hop.
    assert.match(js, /adhello-sw-skip/);
    assert.doesNotMatch(js, /controllerchange/);
    assert.doesNotMatch(js, /location\.reload/);
  });
});
