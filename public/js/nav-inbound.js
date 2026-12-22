/**
 * Bell → Inbound: form/ad leads, missed calls, voicemails, texts and emails waiting on a reply.
 */
(function () {
  if (window.__navInboundBound) return;
  var POLL_MS = 60000;
  var ICONS = {
    form: '<path stroke-linecap="round" stroke-linejoin="round" d="M9 12h6M9 16h4M7 3h10a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/>',
    missed_call: '<path stroke-linecap="round" stroke-linejoin="round" d="M16 3l5 5m0-5l-5 5M5 4h3l2 5-2.5 1.5a11 11 0 0 0 5 5L14 13l5 2v3a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
    voicemail: '<circle cx="6.5" cy="12" r="3.5"/><circle cx="17.5" cy="12" r="3.5"/><path stroke-linecap="round" d="M6.5 15.5h11"/>',
    sms: '<path stroke-linecap="round" stroke-linejoin="round" d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z"/>',
    email: '<path stroke-linecap="round" stroke-linejoin="round" d="M4 6h16v12H4zM4 7l8 6 8-6"/>',
  };
  var TONES = {
    form: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300',
    missed_call: 'bg-rose-100 text-rose-700 dark:bg-rose-500/10 dark:text-rose-300',
    voicemail: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300',
    sms: 'bg-sky-100 text-sky-700 dark:bg-sky-500/10 dark:text-sky-300',
    email: 'bg-violet-50 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300',
  };

  var section, list, count, badge, dropdown, ghlToggle, ghlStatus, tabs;
  var seen = null;
  var loading = false;
  var ghlPaused = false;
  var inboundItems = [];
  var activeTab = 'all';
  var TABS = [
    { id: 'email', label: 'Email' },
    { id: 'sms', label: 'SMS' },
    { id: 'calls', label: 'Calls' },
    { id: 'forms', label: 'Forms' },
    { id: 'searches', label: 'Searches' },
    { id: 'other', label: 'Other' },
  ];

  function channelOf(type, kind) {
    var t = String(type || '');
    if (t === 'email') return 'email';
    if (t === 'sms') return 'sms';
    if (t === 'missed_call' || t === 'voicemail' || t === 'call') return 'calls';
    if (t === 'form') return 'forms';
    if (kind === 'search' || t === 'search' || t === 'search_failed') return 'searches';
    return 'other';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function ago(iso) {
    var ms = Date.now() - Date.parse(iso || '');
    if (!isFinite(ms)) return '';
    var m = Math.max(0, Math.round(ms / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    var h = Math.round(m / 60);
    if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  function moneyModeHref(it) {
    var key = String((it && (it.short || it.leadKey)) || '').replace(/^lead:/i, '').trim();
    if (!key) return (it && (it.focusHref || it.openHref)) || '/focus';
    if (typeof window.__adhelloMoneyModeLeadUrl === 'function') {
      try { return window.__adhelloMoneyModeLeadUrl(key); } catch (e) { /* fall through */ }
    }
    return (it && it.focusHref) || ('/focus?lead=' + encodeURIComponent(key));
  }

  function rowHtml(it) {
    var href = moneyModeHref(it);
    var meta = esc(it.typeLabel) +
      (it.label ? ' · ' + esc(it.label) : '') +
      (it.count > 1 ? ' · ' + it.count + ' events' : '');
    return (
      '<li class="px-4 py-3 flex items-start gap-3 border-t border-brand-border dark:border-white/5 first:border-0" data-nav-inbound-row="' + esc(it.leadKey) + '" data-nav-inbound-type="' + esc(it.type) + '">' +
      '<span class="shrink-0 mt-0.5 grid place-items-center w-8 h-8 rounded-xl ' + (TONES[it.type] || TONES.sms) + '" aria-hidden="true">' +
      '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8">' + (ICONS[it.type] || ICONS.sms) + '</svg></span>' +
      '<div class="min-w-0 flex-1">' +
      '<div class="flex items-baseline gap-2">' +
      '<a href="' + esc(href) + '" class="text-[12px] font-bold text-brand-dark dark:text-white hover:text-brand-yellow truncate min-w-0">' + esc(it.title) + '</a>' +
      '<span class="ml-auto text-[10px] font-bold text-brand-muted whitespace-nowrap tabular-nums">' + esc(ago(it.at)) + '</span></div>' +
      '<p class="text-[10px] font-bold text-brand-muted truncate">' + meta + '</p>' +
      (it.preview ? '<p class="text-[11px] text-brand-dark dark:text-slate-300 mt-0.5 line-clamp-2">' + esc(it.preview) + '</p>' : '') +
      '<div class="mt-1.5 flex items-center gap-1">' +
      '<a href="' + esc(href) + '" class="btn-pill btn-primary px-3 py-1 text-[9px] font-black uppercase tracking-widest">Open</a>' +
      '<button type="button" class="text-[9px] font-black uppercase tracking-widest text-brand-muted hover:text-brand-yellow px-2 py-1" data-nav-inbound-done="' + esc(it.leadKey) + '">Done</button>' +
      '</div></div></li>'
    );
  }

  function setCount(n) {
    if (count) count.textContent = String(n);
    if (badge) {
      badge.textContent = n > 99 ? '99+' : String(n);
      badge.classList.toggle('hidden', !n);
    }
    if (section) section.classList.toggle('hidden', !n);
    if (dropdown) dropdown.classList.toggle('has-inbound', !!n);
  }

  function announceNew(items) {
    var ids = items.map(function (it) { return it.leadKey + '|' + it.at; });
    if (seen && typeof window.showAppToast === 'function') {
      var fresh = items.filter(function (it, i) { return !seen[ids[i]]; });
      if (fresh.length === 1) {
        window.showAppToast(fresh[0].typeLabel + ': ' + fresh[0].title, { variant: 'info', duration: 7000 });
      } else if (fresh.length > 1) {
        window.showAppToast(fresh.length + ' new inbound items — open the bell to reply.', { variant: 'info', duration: 7000 });
      }
    }
    seen = {};
    ids.forEach(function (id) { seen[id] = true; });
  }

  function recentRows() {
    return Array.prototype.slice.call(document.querySelectorAll('#notificationList [data-notif-type], #notificationList [data-notif-kind]'));
  }

  function tabCounts() {
    var counts = { email: 0, sms: 0, calls: 0, forms: 0, searches: 0, other: 0 };
    inboundItems.forEach(function (it) {
      counts[channelOf(it.type)] += 1;
    });
    recentRows().forEach(function (row) {
      var ch = channelOf(row.getAttribute('data-notif-type'), row.getAttribute('data-notif-kind'));
      if (ch === 'searches' || ch === 'other') counts[ch] += 1;
    });
    return counts;
  }

  function renderTabs() {
    if (!tabs) return;
    var counts = tabCounts();
    var present = TABS.filter(function (t) { return counts[t.id] > 0; });
    if (!present.length) {
      tabs.innerHTML = '';
      tabs.classList.add('hidden');
      activeTab = 'all';
      applyTab();
      return;
    }
    if (activeTab !== 'all' && !counts[activeTab]) activeTab = 'all';
    var buttons = [{ id: 'all', label: 'All' }].concat(present);
    tabs.innerHTML = buttons
      .map(function (t) {
        var on = activeTab === t.id;
        var n = t.id === 'all' ? inboundItems.length + counts.searches + counts.other : counts[t.id];
        return (
          '<button type="button" role="tab" data-nav-notif-tab="' +
          t.id +
          '" aria-selected="' +
          (on ? 'true' : 'false') +
          '" class="rounded-full px-2.5 py-1 text-[9px] font-black uppercase tracking-widest ' +
          (on
            ? 'bg-brand-yellow text-brand-dark'
            : 'text-brand-muted hover:text-brand-dark dark:hover:text-white') +
          '">' +
          t.label +
          ' <span class="tabular-nums opacity-70">' +
          n +
          '</span></button>'
        );
      })
      .join('');
    tabs.classList.remove('hidden');
    applyTab();
  }

  function applyTab() {
    var rows = list ? list.querySelectorAll('[data-nav-inbound-row]') : [];
    var visibleInbound = 0;
    Array.prototype.forEach.call(rows, function (row) {
      var show = activeTab === 'all' || channelOf(row.getAttribute('data-nav-inbound-type')) === activeTab;
      row.classList.toggle('hidden', !show);
      if (show) visibleInbound += 1;
    });
    if (section) section.classList.toggle('hidden', !visibleInbound);
    if (count) count.textContent = String(visibleInbound);
    recentRows().forEach(function (row) {
      var ch = channelOf(row.getAttribute('data-notif-type'), row.getAttribute('data-notif-kind'));
      var show = activeTab === 'all' || ch === activeTab;
      // Inbound emails and texts already have their own rows. Hide the duplicate recent copy.
      if (ch === 'email' || ch === 'sms' || ch === 'calls' || ch === 'forms') show = false;
      row.classList.toggle('hidden', !show);
    });
  }

  function render(items) {
    inboundItems = Array.isArray(items) ? items : [];
    if (list) list.innerHTML = inboundItems.map(rowHtml).join('');
    setCount(inboundItems.length);
    renderTabs();
  }

  function renderGhlToggle(paused) {
    ghlPaused = !!paused;
    if (ghlToggle) {
      ghlToggle.textContent = ghlPaused ? 'Paused' : 'On';
      ghlToggle.setAttribute('aria-pressed', ghlPaused ? 'false' : 'true');
      ghlToggle.title = ghlPaused
        ? 'Resume GHL call and text notifications'
        : 'Pause GHL call and text notifications';
      ghlToggle.classList.toggle('text-brand-muted', ghlPaused);
      ghlToggle.classList.toggle('border-dashed', ghlPaused);
    }
    if (ghlStatus) {
      ghlStatus.textContent = ghlPaused
        ? 'Paused — missed calls and texts will not alert this account.'
        : 'Missed calls and texts alert this device.';
    }
  }

  function setGhlPaused(paused) {
    if (ghlToggle) ghlToggle.disabled = true;
    return fetch('/notifications/ghl-alerts', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ paused: !!paused }),
    })
      .then(function (r) { return r.json().catch(function () { return {}; }); })
      .then(function (data) {
        if (!data || !data.success) throw new Error((data && data.error) || 'Could not update.');
        renderGhlToggle(!!data.ghlNotificationsPaused);
        return refresh(true);
      })
      .catch(function (err) {
        renderGhlToggle(ghlPaused);
        if (ghlStatus) ghlStatus.textContent = (err && err.message) || 'Could not update GHL alerts.';
      })
      .then(function () {
        if (ghlToggle) ghlToggle.disabled = false;
      });
  }

  function refresh(force) {
    if (loading || (!force && document.visibilityState === 'hidden')) return;
    loading = true;
    fetch('/notifications/inbound', { credentials: 'same-origin', headers: { Accept: 'application/json' } })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (data) {
        if (!data || !Array.isArray(data.items)) return;
        if (typeof data.ghlNotificationsPaused === 'boolean') {
          renderGhlToggle(data.ghlNotificationsPaused);
        }
        announceNew(data.items);
        render(data.items);
      })
      .catch(function () {})
      .then(function () { loading = false; });
  }

  function markDone(btn) {
    var key = btn.getAttribute('data-nav-inbound-done');
    btn.disabled = true;
    fetch('/today/inbound/done', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({ leadKey: key }),
    })
      .then(function (r) {
        if (!r.ok) throw new Error('failed');
        var row = btn.closest('[data-nav-inbound-row]');
        if (row) row.remove();
        setCount(list ? list.querySelectorAll('[data-nav-inbound-row]').length : 0);
      })
      .catch(function () {
        btn.disabled = false;
        btn.textContent = 'Retry';
      });
  }

  function init() {
    section = document.getElementById('navInboundSection');
    list = document.getElementById('navInboundList');
    ghlToggle = document.getElementById('navGhlAlertsToggle');
    ghlStatus = document.getElementById('navGhlAlertsStatus');
    if (!section || !list) return;
    window.__navInboundBound = true;
    count = document.getElementById('navInboundCount');
    badge = document.getElementById('navInboundBadge');
    dropdown = document.getElementById('notificationDropdown');
    tabs = document.getElementById('navNotificationTabs');

    if (tabs) {
      tabs.addEventListener('click', function (e) {
        var btn = e.target.closest('[data-nav-notif-tab]');
        if (!btn) return;
        e.preventDefault();
        e.stopPropagation();
        activeTab = btn.getAttribute('data-nav-notif-tab') || 'all';
        renderTabs();
      });
    }

    section.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-nav-inbound-done]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      markDone(btn);
    });
    if (ghlToggle) {
      ghlToggle.addEventListener('click', function (e) {
        e.preventDefault();
        e.stopPropagation();
        setGhlPaused(!ghlPaused);
      });
    }
    document.addEventListener('adhello:nav-popover', function (e) {
      if (e.detail && e.detail.id === 'notifications') refresh();
    });
    document.addEventListener('adhello:notifications-reviewed', function () {
      render([]);
      refresh(true);
    });
    document.addEventListener('adhello:bell-recent-rendered', function () {
      renderTabs();
    });
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refresh();
    });
    setInterval(refresh, POLL_MS);
    setTimeout(refresh, 800);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
