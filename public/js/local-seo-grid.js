(function () {
  if (window.__lseoGridInit) return;
  window.__lseoGridInit = true;

  function rankColor(rank) {
    if (rank == null || !isFinite(rank) || rank <= 0) return '#94a3b8';
    if (rank <= 3) return '#16a34a';
    if (rank <= 10) return '#ca8a04';
    if (rank <= 20) return '#f59e0b';
    return '#ef4444';
  }

  function readJson(res) {
    return res.text().then(function (text) {
      try { return JSON.parse(text); } catch (e) { return { success: false, error: 'That request returned a page instead of data.' }; }
    });
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body || {}),
    }).then(readJson).then(function (data) {
      if (!data || !data.success) throw new Error((data && data.error) || 'Request failed');
      return data;
    });
  }

  function status(msg) {
    var el = document.getElementById('dseoStatus');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('hidden', !msg);
  }

  function mountResults() {
    var root = document.getElementById('dseoLocalResults');
    if (!root || !window.AdhelloOsmMap) return;
    var grid = {};
    try { grid = JSON.parse(root.getAttribute('data-grid') || '{}'); } catch (e) { grid = {}; }
    var keywords = Array.isArray(grid.keywords) ? grid.keywords : [];
    var points = Array.isArray(grid.points) ? grid.points : [];
    if (!keywords.length || !points.length) return;
    var keyword = keywords[0];
    var selected = 0;
    var bar = document.getElementById('dseoLocalKeywordBar');
    var avgEl = document.getElementById('dseoLocalAvg');
    var topEl = document.getElementById('dseoLocalTop3');
    var foundEl = document.getElementById('dseoLocalFound');
    var list = document.getElementById('dseoLocalPlaceList');
    var markers = [];
    var mapApi = null;
    var fitted = false;

    function stats() {
      var ranks = [];
      points.forEach(function (point) {
        var rank = point.ranks ? Number(point.ranks[keyword]) : NaN;
        if (isFinite(rank) && rank > 0) ranks.push(rank);
      });
      var avg = ranks.length ? Math.round((ranks.reduce(function (s, n) { return s + n; }, 0) / ranks.length) * 10) / 10 : null;
      var top3 = ranks.filter(function (n) { return n <= 3; }).length;
      var share = points.length ? Math.round((top3 / points.length) * 100) : 0;
      if (avgEl) avgEl.textContent = avg == null ? '—' : String(avg);
      if (topEl) topEl.textContent = share + '%';
      if (foundEl) foundEl.textContent = ranks.length + ' / ' + points.length;
    }

    function showPlaces(index) {
      selected = index;
      var point = points[index] || {};
      var places = point.places && point.places[keyword] ? point.places[keyword] : [];
      if (!list) return;
      list.innerHTML = '';
      if (!places.length) {
        var empty = document.createElement('li');
        empty.textContent = 'No businesses stored for this pin.';
        list.appendChild(empty);
      }
      places.forEach(function (place) {
        var li = document.createElement('li');
        if (place.you) li.className = 'is-you';
        var name = document.createElement('span');
        name.textContent = place.title || 'Business';
        var rank = document.createElement('span');
        rank.textContent = place.rank != null ? String(place.rank) : '—';
        li.appendChild(name);
        li.appendChild(rank);
        list.appendChild(li);
      });
      markers.forEach(function (marker, i) {
        var icon = marker.getElement && marker.getElement();
        if (icon) icon.classList.toggle('is-on', i === index);
      });
    }

    function paint() {
      if (!mapApi || !window.L) return;
      markers.forEach(function (marker) { mapApi.map.removeLayer(marker); });
      markers = [];
      var bounds = [];
      points.forEach(function (point, index) {
        var rank = point.ranks ? Number(point.ranks[keyword]) : NaN;
        var label = isFinite(rank) && rank > 0 ? String(rank) : '–';
        var icon = window.L.divIcon({
          className: 'lseo-divicon',
          html: '<div class="lseo-pin' + (index === selected ? ' is-on' : '') + '" style="background:' + rankColor(rank) + '">' + label + '</div>',
          iconSize: [22, 22],
          iconAnchor: [11, 11],
        });
        var marker = window.L.marker([point.lat, point.lng], { icon: icon }).addTo(mapApi.map);
        marker.on('click', function () { showPlaces(index); paint(); });
        markers.push(marker);
        bounds.push([point.lat, point.lng]);
      });
      if (!fitted && bounds.length) {
        fitted = true;
        mapApi.map.fitBounds(bounds, { padding: [24, 24] });
      }
    }

    if (bar) {
      keywords.forEach(function (word) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.textContent = word;
        btn.setAttribute('role', 'tab');
        btn.addEventListener('click', function () {
          keyword = word;
          Array.prototype.forEach.call(bar.children, function (child) {
            child.classList.toggle('is-on', child === btn);
          });
          stats();
          showPlaces(selected);
          paint();
        });
        bar.appendChild(btn);
      });
      if (bar.firstChild) bar.firstChild.classList.add('is-on');
    }
    document.querySelectorAll('[data-lseo-keyword]').forEach(function (row) {
      row.style.cursor = 'pointer';
      row.addEventListener('click', function () {
        var word = row.getAttribute('data-lseo-keyword');
        if (!word || !bar) return;
        Array.prototype.forEach.call(bar.children, function (child) {
          if (child.textContent === word) child.click();
        });
      });
    });
    stats();
    window.AdhelloOsmMap.mount(document.getElementById('dseoLocalMap'), {
      lat: Number(grid.lat),
      lng: Number(grid.lng),
      zoom: 11,
    }).then(function (api) {
      mapApi = api;
      if (!mapApi) return;
      showPlaces(Math.floor(points.length / 2));
      paint();
    });
  }

  function mountStudio() {
    var card = document.getElementById('dseoLocalBusiness');
    if (!card) return;
    var presets = [];
    try { presets = JSON.parse(card.getAttribute('data-presets') || '[]'); } catch (e) { presets = []; }
    var picked = null;
    var listing = null;
    var presetId = (presets[1] && presets[1].id) || (presets[0] && presets[0].id) || 'town';
    var center = null;
    var setupMap = null;
    var preview = [];

    var nameInput = document.getElementById('dseoLocalName');
    var cityInput = document.getElementById('dseoLocalCitySearch');
    var menu = document.getElementById('dseoLocalCityMenu');
    var findStep = document.getElementById('dseoLocalStepFind');
    var setupStep = document.getElementById('dseoLocalStepSetup');
    var keywordList = document.getElementById('dseoLocalKeywordList');
    var areas = document.getElementById('dseoLocalAreas');

    function hideMenu() {
      if (menu) menu.classList.add('hidden');
      if (cityInput) cityInput.setAttribute('aria-expanded', 'false');
    }

    function choose(row) {
      picked = row;
      if (cityInput) cityInput.value = row.label || row.locationName || '';
      hideMenu();
    }

    var timer = null;
    if (cityInput) {
      cityInput.addEventListener('input', function () {
        picked = null;
        var q = cityInput.value.trim();
        if (timer) clearTimeout(timer);
        if (q.length < 2) { hideMenu(); return; }
        timer = setTimeout(function () {
          fetch('/local-seo/locations?q=' + encodeURIComponent(q), { headers: { Accept: 'application/json' }, credentials: 'same-origin' })
            .then(readJson)
            .then(function (data) {
              if (!menu) return;
              menu.innerHTML = '';
              var rows = data && data.locations ? data.locations : [];
              if (!rows.length) {
                hideMenu();
                if (data && data.error) status(data.error);
                return;
              }
              rows.forEach(function (row) {
                var btn = document.createElement('button');
                btn.type = 'button';
                btn.className = 'lseo-city-item';
                btn.setAttribute('role', 'option');
                var label = document.createElement('span');
                label.textContent = row.label || row.locationName;
                var type = document.createElement('span');
                type.className = 'lseo-city-type';
                type.textContent = row.locationType || '';
                btn.appendChild(label);
                btn.appendChild(type);
                btn.addEventListener('click', function () { choose(row); });
                menu.appendChild(btn);
              });
              menu.classList.remove('hidden');
              cityInput.setAttribute('aria-expanded', 'true');
            })
            .catch(function () { status('City search failed.'); });
        }, 250);
      });
    }

    function keywords() {
      if (!keywordList) return [];
      return Array.prototype.map.call(keywordList.querySelectorAll('input'), function (input) {
        return input.value.trim();
      }).filter(Boolean).slice(0, 20);
    }

    function renderKeywordCount() {
      var count = document.getElementById('dseoLocalKwCount');
      if (count) count.textContent = keywords().length + ' of 20';
      renderCost();
    }

    function addKeyword(value) {
      if (!keywordList || keywordList.children.length >= 20) return;
      var row = document.createElement('div');
      row.className = 'lseo-kwrow';
      var input = document.createElement('input');
      input.className = 'dseo-field';
      input.value = value || '';
      input.placeholder = 'Keyword';
      input.addEventListener('input', renderKeywordCount);
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'dseo-btn ghost';
      remove.textContent = '×';
      remove.addEventListener('click', function () {
        row.remove();
        renderKeywordCount();
      });
      row.appendChild(input);
      row.appendChild(remove);
      keywordList.appendChild(row);
      renderKeywordCount();
    }

    function preset() {
      for (var i = 0; i < presets.length; i += 1) {
        if (presets[i].id === presetId) return presets[i];
      }
      return presets[0] || { id: 'town', widthMi: 2.5, size: 3, label: 'Town', detail: '2.5 mi wide · 9 points' };
    }

    function gridPoints(lat, lng, spec) {
      var size = spec.size === 5 ? 5 : 3;
      var half = Number(spec.widthMi) / 2;
      var milesPerLng = Math.max(1, 69 * Math.cos(lat * Math.PI / 180));
      var points = [];
      for (var r = 0; r < size; r += 1) {
        for (var c = 0; c < size; c += 1) {
          var fy = (r / (size - 1)) * 2 - 1;
          var fx = (c / (size - 1)) * 2 - 1;
          points.push([lat + (fy * half) / 69, lng + (fx * half) / milesPerLng]);
        }
      }
      return points;
    }

    function drawPreview() {
      if (!setupMap || !center || !window.L) return;
      preview.forEach(function (layer) { setupMap.map.removeLayer(layer); });
      preview = [];
      var spec = preset();
      gridPoints(center.lat, center.lng, spec).forEach(function (pair) {
        preview.push(window.L.circleMarker(pair, {
          radius: 6,
          color: '#111827',
          weight: 1,
          fillColor: '#ca8a04',
          fillOpacity: 1,
        }).addTo(setupMap.map));
      });
      renderCost();
    }

    function renderCost() {
      var el = document.getElementById('dseoLocalCost');
      var spec = preset();
      var points = (spec.size === 5 ? 25 : 9);
      var count = Math.max(keywords().length, 0);
      if (el) el.textContent = 'Each check runs ' + count + ' keywords × ' + points + ' points = ' + (count * points) + ' searches.';
    }

    function renderAreas() {
      if (!areas) return;
      areas.innerHTML = '';
      presets.forEach(function (item) {
        var btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lseo-area' + (item.id === presetId ? ' is-on' : '');
        var title = document.createElement('b');
        title.textContent = item.label;
        var detail = document.createElement('span');
        detail.textContent = item.detail;
        btn.appendChild(title);
        btn.appendChild(detail);
        btn.addEventListener('click', function () {
          presetId = item.id;
          renderAreas();
          drawPreview();
        });
        areas.appendChild(btn);
      });
    }

    document.getElementById('dseoLocalAddKeyword').addEventListener('click', function () { addKeyword(''); });
    addKeyword('');
    addKeyword('');
    renderAreas();

    document.getElementById('dseoLocalContinue').addEventListener('click', function () {
      var businessName = nameInput ? nameInput.value.trim() : '';
      if (!businessName) { status('Enter a business name.'); return; }
      if (!picked || !picked.locationName) { status('Pick a city from the list.'); return; }
      status('Finding the Google listing…');
      post('/local-seo/find-business', {
        businessName: businessName,
        locationName: picked.locationName,
      }).then(function (data) {
        listing = data.business;
        center = { lat: Number(listing.lat), lng: Number(listing.lng) };
        var line = document.getElementById('dseoLocalListing');
        if (line) line.textContent = (listing.businessName || businessName) + (listing.address ? ' · ' + listing.address : '');
        findStep.classList.add('hidden');
        setupStep.classList.remove('hidden');
        status('');
        return window.AdhelloOsmMap.mount(document.getElementById('dseoLocalSetupMap'), {
          lat: center.lat,
          lng: center.lng,
          zoom: 12,
        });
      }).then(function (api) {
        setupMap = api;
        if (!setupMap || !window.L) return;
        var marker = window.L.marker([center.lat, center.lng], { draggable: true }).addTo(setupMap.map);
        marker.on('dragend', function () {
          var ll = marker.getLatLng();
          center = { lat: ll.lat, lng: ll.lng };
          drawPreview();
        });
        drawPreview();
      }).catch(function (err) { status(err.message); });
    });

    document.getElementById('dseoLocalCancel').addEventListener('click', function () {
      card.classList.add('hidden');
      setupStep.classList.add('hidden');
      findStep.classList.remove('hidden');
    });

    document.getElementById('dseoLocalSave').addEventListener('click', function () {
      var words = keywords();
      if (!words.length) { status('Add at least one keyword.'); return; }
      if (!listing || !picked || !center) { status('Find the listing first.'); return; }
      var button = document.getElementById('dseoLocalSave');
      var cancelBtn = document.getElementById('dseoLocalCancel');
      var progressEl = document.getElementById('dseoLocalSaveProgress');
      var businessLabel = listing.businessName || 'business';
      function showSave(text) {
        status(text);
        if (progressEl) {
          progressEl.textContent = text || '';
          progressEl.classList.toggle('hidden', !text);
        }
      }
      button.disabled = true;
      if (cancelBtn) cancelBtn.disabled = true;
      button.textContent = 'Saving…';
      showSave('Saving ' + businessLabel + '…');
      post('/local-seo/grid', {
        businessName: listing.businessName,
        locationName: picked.locationName,
        locationCode: picked.locationCode,
        address: listing.address,
        lat: listing.lat,
        lng: listing.lng,
        centerLat: center.lat,
        centerLng: center.lng,
        placeId: listing.placeId,
        cid: listing.cid,
        keywords: words,
        preset: presetId,
      }).then(function () {
        return new Promise(function (resolve, reject) {
          var misses = 0;
          var tries = 0;
          function tick() {
            fetch('/local-seo/sync/progress', { headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'same-origin' })
              .then(readJson)
              .then(function (data) {
                var progress = data.syncProgress || {};
                if (progress.error) throw new Error(progress.error);
                if (progress.label) showSave(progress.label);
                if (progress.percent != null && progress.active) {
                  button.textContent = 'Saving… ' + progress.percent + '%';
                }
                if (!progress.active) return resolve();
                tries += 1;
                if (tries > 240) return resolve();
                setTimeout(tick, 2000);
              })
              .catch(function (err) {
                misses += 1;
                if (misses > 8) return reject(err);
                setTimeout(tick, 2000);
              });
          }
          setTimeout(tick, 800);
        });
      }).then(function () {
        window.location.reload();
      }).catch(function (err) {
        button.disabled = false;
        button.textContent = 'Save business';
        if (cancelBtn) cancelBtn.disabled = false;
        showSave('');
        status(err.message);
      });
    });

    document.querySelectorAll('#dseoAddBusiness').forEach(function (btn) {
      btn.addEventListener('click', function () {
        card.classList.remove('hidden');
        if (nameInput) nameInput.focus();
      });
    });
  }

  function boot() {
    mountResults();
    mountStudio();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
