(function () {
  var modal = document.getElementById('instantlyExportModal');
  if (!modal) return;
  var loadingEl = document.getElementById('instantlyExportLoading');
  var formEl = document.getElementById('instantlyExportForm');
  var selectEl = document.getElementById('instantlyDestination');
  var errorEl = document.getElementById('instantlyExportError');
  var statusEl = document.getElementById('instantlyExportStatus');
  var progressWrap = document.getElementById('instantlyExportProgressWrap');
  var progressBar = document.getElementById('instantlyExportProgressBar');
  var submitBtn = document.getElementById('instantlyExportSubmit');
  var pendingKeys = [];
  var sending = false;
  var inFlight = null;
  var DEST_TIMEOUT_MS = 30000;
  var SEND_TIMEOUT_MS = 90000;
  var BATCH_SIZE = 100;

  function selectedKeys() {
    if (typeof window.__getSelectedLeadKeysForBulk === 'function') {
      var keys = window.__getSelectedLeadKeysForBulk() || [];
      return keys.map(function (key) { return String(key || '').trim(); }).filter(Boolean);
    }
    var found = [];
    document.querySelectorAll('.result-row input[type="checkbox"]:checked, .lead-select:checked').forEach(function (box) {
      var row = box.closest('tr') || box.closest('[data-lead-key]');
      var key = (row && row.getAttribute('data-lead-key')) || box.value || '';
      key = String(key || '').trim();
      if (key && found.indexOf(key) === -1) found.push(key);
    });
    return found;
  }

  function feedback(message, ok) {
    var el = document.getElementById('bulkSaveFeedback');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden', 'text-emerald-300', 'text-rose-300', 'text-white/80');
    el.classList.add(ok ? 'text-emerald-300' : 'text-rose-300');
  }

  function showError(message) {
    if (!errorEl) return;
    errorEl.textContent = message || '';
    errorEl.classList.toggle('hidden', !message);
  }

  function showStatus(message) {
    if (statusEl) statusEl.textContent = message || '';
    if (progressWrap) progressWrap.classList.toggle('hidden', !message);
  }

  function setProgress(done, total, uploaded) {
    var safeTotal = Math.max(0, Number(total) || 0);
    var safeDone = Math.max(0, Math.min(safeTotal, Number(done) || 0));
    var safeUploaded = Math.max(0, Number(uploaded) || 0);
    var line = 'Transferred ' + safeDone + ' of ' + safeTotal + ' · ' + safeUploaded + ' uploaded';
    showStatus(line);
    feedback(line, true);
    if (progressBar) {
      var pct = safeTotal ? Math.round((safeDone / safeTotal) * 100) : 0;
      progressBar.style.width = pct + '%';
    }
  }

  function setCloseDisabled(on) {
    modal.querySelectorAll('button.js-instantly-close').forEach(function (btn) {
      btn.disabled = !!on;
    });
  }

  function setSending(on) {
    sending = !!on;
    if (submitBtn) {
      submitBtn.disabled = !!on || (selectEl && !selectEl.value);
      submitBtn.textContent = on ? 'Sending…' : 'Send';
    }
    if (selectEl) selectEl.disabled = !!on;
    setCloseDisabled(on);
    if (on) setProgress(0, pendingKeys.length, 0);
    else showStatus('');
  }

  function abortInFlight() {
    if (inFlight) {
      try { inFlight.abort(); } catch (_) { /* ignore */ }
      inFlight = null;
    }
  }

  function closeModal(force) {
    if (sending && !force) return;
    abortInFlight();
    sending = false;
    modal.classList.add('hidden');
    pendingKeys = [];
    if (submitBtn) {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Send';
    }
    if (selectEl) selectEl.disabled = false;
    setCloseDisabled(false);
    showStatus('');
    showError('');
    if (progressBar) progressBar.style.width = '0%';
  }

  function openModal() {
    modal.classList.remove('hidden');
  }

  function option(value, label) {
    var node = document.createElement('option');
    node.value = value;
    node.textContent = label;
    return node;
  }

  function fillDestinations(data) {
    selectEl.innerHTML = '';
    var campaigns = (data && data.campaigns) || [];
    var lists = (data && data.lists) || [];
    if (!campaigns.length && !lists.length) {
      selectEl.appendChild(option('', 'No campaigns or lists yet'));
      if (submitBtn) submitBtn.disabled = true;
      return;
    }
    if (campaigns.length) {
      var campaignGroup = document.createElement('optgroup');
      campaignGroup.label = 'Campaigns';
      campaigns.forEach(function (row) {
        var status = row.status ? ' · ' + row.status : '';
        campaignGroup.appendChild(option('campaign:' + row.id, row.name + status));
      });
      selectEl.appendChild(campaignGroup);
    }
    if (lists.length) {
      var listGroup = document.createElement('optgroup');
      listGroup.label = 'Lists';
      lists.forEach(function (row) {
        listGroup.appendChild(option('list:' + row.id, row.name));
      });
      selectEl.appendChild(listGroup);
    }
    if (submitBtn) submitBtn.disabled = false;
  }

  function fetchJson(url, opts, timeoutMs) {
    abortInFlight();
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    inFlight = controller;
    var timer = null;
    var timedOut = false;
    if (controller) {
      timer = setTimeout(function () {
        timedOut = true;
        controller.abort();
      }, timeoutMs);
    }
    var init = Object.assign({ credentials: 'same-origin' }, opts || {});
    init.headers = Object.assign({ Accept: 'application/json' }, (opts && opts.headers) || {});
    if (controller) init.signal = controller.signal;
    return fetch(url, init)
      .then(function (res) {
        return res.json().then(function (data) {
          return { ok: res.ok, data: data || {} };
        }).catch(function () {
          var timedOutHttp = res.status === 502 || res.status === 503 || res.status === 504;
          return {
            ok: false,
            data: {
              error: timedOutHttp
                ? 'Instantly send timed out. Try again with fewer leads.'
                : 'Instantly send failed (' + res.status + '). Try again.',
            },
          };
        });
      })
      .catch(function (err) {
        if (timedOut || (err && err.name === 'AbortError')) {
          return { ok: false, aborted: true, data: { error: 'This is taking too long. Try again.' } };
        }
        return { ok: false, data: { error: 'Could not reach Instantly.' } };
      })
      .then(function (result) {
        if (timer) clearTimeout(timer);
        if (inFlight === controller) inFlight = null;
        return result;
      });
  }

  function loadDestinations() {
    loadingEl.classList.remove('hidden');
    loadingEl.textContent = 'Loading campaigns…';
    formEl.classList.add('hidden');
    showError('');
    showStatus('');
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Send';
    }
    fetchJson('/leads/instantly/destinations', {}, DEST_TIMEOUT_MS).then(function (result) {
      loadingEl.classList.add('hidden');
      if (!result.ok || !result.data.success) {
        loadingEl.classList.remove('hidden');
        loadingEl.textContent = (result.data && result.data.error) || 'Could not reach Instantly.';
        return;
      }
      if (!result.data.configured) {
        loadingEl.classList.remove('hidden');
        loadingEl.innerHTML = 'Add an Instantly API key under <a class="underline text-sky-300" href="/workspace/integrations#instantly-integration">Workspace → Integrations</a>.';
        return;
      }
      formEl.classList.remove('hidden');
      fillDestinations(result.data);
    });
  }

  function sendBatches(kind, id) {
    var total = pendingKeys.length;
    var offset = 0;
    var uploaded = 0;
    var skipped = 0;
    var dupes = 0;
    var invalid = 0;
    var blocked = 0;
    var remainingInPlan = null;

    function finishOk() {
      var msg = 'Transferred ' + total + ' of ' + total + ' · ' + uploaded + ' uploaded';
      if (dupes) msg += ' · ' + dupes + ' already in Instantly';
      if (skipped) msg += ' · ' + skipped + ' skipped (no email)';
      if (invalid) msg += ' · ' + invalid + ' invalid email';
      if (blocked) msg += ' · ' + blocked + ' blocked';
      if (!uploaded && !dupes) {
        var fail = 'Instantly uploaded 0 of ' + total;
        if (skipped) fail += ' · ' + skipped + ' skipped (no email)';
        if (invalid) fail += ' · ' + invalid + ' invalid email';
        if (blocked) fail += ' · ' + blocked + ' blocked';
        if (remainingInPlan === 0) fail += ' · Instantly plan has 0 uploads left';
        feedback(fail + '. Try again.', false);
      } else {
        feedback(msg, uploaded > 0 || dupes > 0);
      }
      setSending(false);
      closeModal(true);
    }

    function next() {
      if (offset >= total) {
        finishOk();
        return Promise.resolve();
      }
      var slice = pendingKeys.slice(offset, offset + BATCH_SIZE);
      setProgress(offset, total, uploaded);
      var body = { leadKeys: slice };
      if (kind === 'campaign') body.campaignId = id;
      else body.listId = id;
      return fetchJson('/leads/instantly/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(body),
      }, SEND_TIMEOUT_MS).then(function (result) {
        if (!result.ok || !result.data.success) {
          setSending(false);
          setProgress(offset, total, uploaded);
          feedback(
            ((result.data && result.data.error) || 'Instantly export failed.') +
              (offset ? ' Transferred ' + offset + ' of ' + total + '.' : ''),
            false,
          );
          var err = (result.data && result.data.error) || 'Instantly export failed.';
          if (offset) err += ' Transferred ' + offset + ' of ' + total + ' before this stopped.';
          showError(err);
          return;
        }
        uploaded += Number(result.data.uploaded) || 0;
        skipped += Number(result.data.skippedNoEmail) || 0;
        dupes += Number(result.data.duplicated) || 0;
        invalid += Number(result.data.invalidEmail) || 0;
        blocked += Number(result.data.inBlocklist) || 0;
        if (result.data.remainingInPlan != null && result.data.remainingInPlan !== '') {
          remainingInPlan = Number(result.data.remainingInPlan);
        }
        offset += slice.length;
        setProgress(offset, total, uploaded);
        return next();
      });
    }

    return next();
  }

  document.addEventListener('click', function (event) {
    var openBtn = event.target.closest('.js-bulk-instantly');
    if (openBtn) {
      event.preventDefault();
      pendingKeys = selectedKeys();
      if (!pendingKeys.length) {
        feedback('Select at least one lead.', false);
        return;
      }
      openModal();
      loadDestinations();
      return;
    }
    if (event.target.closest('.js-instantly-close') || event.target === modal) closeModal();
  });

  document.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && !modal.classList.contains('hidden')) closeModal();
  });

  if (submitBtn) {
    submitBtn.addEventListener('click', function () {
      if (sending) return;
      var value = selectEl ? String(selectEl.value || '') : '';
      var splitAt = value.indexOf(':');
      var kind = splitAt > 0 ? value.slice(0, splitAt) : '';
      var id = splitAt > 0 ? value.slice(splitAt + 1) : '';
      if ((kind !== 'campaign' && kind !== 'list') || !id) {
        showError('Choose a campaign or list.');
        return;
      }
      if (!pendingKeys.length) {
        showError('Select at least one lead.');
        return;
      }
      showError('');
      setSending(true);
      sendBatches(kind, id);
    });
  }
})();
