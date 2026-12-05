/**
 * Find one Google listing, then check Maps rank at every point on the grid.
 * Each point is one Maps search. Callers start this only after the user saves.
 */

const dataForSeo = require('./dataForSeoClient');
const localSeoStore = require('./localSeoStore');
const localSeoJobs = require('./localSeoJobs');
const {
  serpTaskMessage,
  flattenSerpItems,
  findBusinessInMapsItems,
  namesMatch,
  hostKey,
} = require('./localSeoParse');
const {
  presetById,
  GRID_PRESETS,
  buildGridPoints,
  cleanKeywords,
  summarizeGrid,
  coordinateForPoint,
  splitLocationName,
} = require('./localSeoGrid');

function placesAtPoint(items, { businessName, website }) {
  const domain = hostKey(website);
  const out = [];
  const seen = new Set();
  for (const it of Array.isArray(items) ? items : []) {
    const title = String(it.title || '').trim();
    if (!title) continue;
    const rank = Number(it.rank_group != null ? it.rank_group : it.rank_absolute);
    if (!Number.isFinite(rank) || rank <= 0) continue;
    const key = title.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const itemDomain = hostKey(it.domain || it.url || it.website || '');
    const you = namesMatch(businessName, title) || !!(domain && itemDomain && itemDomain === domain);
    out.push({ title: title.slice(0, 80), rank, you });
    if (out.length >= 8) break;
  }
  out.sort((a, b) => a.rank - b.rank);
  return out;
}

function fail(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

async function findLocalBusiness({ businessName, locationName, website, integrationEnv, mapsLive }) {
  const name = String(businessName || '').trim();
  const market = String(locationName || '').trim();
  if (!name) throw fail('Enter a business name.', 'NO_BUSINESS');
  if (!market) throw fail('Pick a city from the list.', 'NO_CITY');
  const maps = mapsLive || ((args) => dataForSeo.googleMapsLive({ ...args, integrationEnv }));
  const json = await maps({
    keyword: name.slice(0, 200),
    locationName: market,
    languageCode: 'en',
    depth: 20,
  });
  const taskError = serpTaskMessage(json);
  if (taskError) throw fail(taskError, 'MAPS_TASK');
  const match = findBusinessInMapsItems(flattenSerpItems(json), {
    businessName: name,
    website,
  });
  if (!match || !Number.isFinite(Number(match.lat)) || !Number.isFinite(Number(match.lng))) {
    throw fail('No Google listing with a map pin matched that name in this city.', 'NO_LISTING');
  }
  const parts = splitLocationName(market);
  return {
    businessName: match.title || name,
    address: match.address || '',
    lat: Number(match.lat),
    lng: Number(match.lng),
    placeId: match.placeId || '',
    cid: match.cid || '',
    category: match.category || '',
    locationName: market,
    city: parts.city,
    state: parts.state,
  };
}

async function report(workspaceId, patch) {
  if (!workspaceId) return;
  try {
    await localSeoStore.patchSyncProgress(workspaceId, patch);
  } catch (_) {
    /* progress is optional */
  }
}

async function runLocalGrid(workspaceId, input, { integrationEnv, mapsLive, persist = true } = {}) {
  const wid = String(workspaceId || '').trim();
  const body = input && typeof input === 'object' ? input : {};
  const preset = presetById(body.preset) || GRID_PRESETS.town;
  const keywords = cleanKeywords(body.keywords);
  const locationName = String(body.locationName || '').trim();
  const businessName = String(body.businessName || '').trim();
  const lat = Number(body.lat);
  const lng = Number(body.lng);
  if (!businessName) throw fail('Enter a business name.', 'NO_BUSINESS');
  if (!locationName) throw fail('Pick a city from the list.', 'NO_CITY');
  if (!keywords.length) throw fail('Add at least one keyword.', 'NO_KEYWORD');
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    throw fail('Set the map center before checking rankings.', 'NO_CENTER');
  }
  const points = buildGridPoints({ lat, lng }, preset);
  const searches = keywords.length * points.length;
  if (searches > 500) throw fail('That grid is too large. Use fewer keywords or a smaller area.', 'TOO_MANY');

  const maps = mapsLive || ((args) => dataForSeo.googleMapsLive({ ...args, integrationEnv }));
  const pointResults = points.map((point) => ({ lat: point.lat, lng: point.lng, ranks: {} }));
  let done = 0;
  const total = Math.max(1, searches);
  for (let ki = 0; ki < keywords.length; ki += 1) {
    const keyword = keywords[ki];
    for (let pi = 0; pi < pointResults.length; pi += 1) {
      const point = pointResults[pi];
      done += 1;
      await report(wid, {
        active: true,
        percent: Math.min(99, Math.round((done / total) * 100)),
        phase: 'grid',
        label: `Maps · ${keyword} · point ${pi + 1} of ${pointResults.length}`,
        error: null,
      });
      try {
        const json = await maps({
          keyword,
          locationCoordinate: coordinateForPoint(point, 500),
          languageCode: 'en',
          depth: 20,
        });
        const taskError = serpTaskMessage(json);
        const items = flattenSerpItems(json);
        const match = taskError
          ? null
          : findBusinessInMapsItems(items, {
              businessName,
              website: body.website,
            });
        point.ranks[keyword] = match && match.rank != null ? match.rank : null;
        if (!point.places) point.places = {};
        point.places[keyword] = taskError ? [] : placesAtPoint(items, { businessName, website: body.website });
        if (taskError) point.error = taskError;
      } catch (err) {
        point.ranks[keyword] = null;
        point.error = err && err.message ? err.message : 'maps failed';
      }
    }
  }

  const parts = splitLocationName(locationName);
  const summary = summarizeGrid(keywords, pointResults);
  const grid = {
    businessName,
    address: String(body.address || '').slice(0, 240),
    lat,
    lng,
    placeId: String(body.placeId || '').slice(0, 120),
    cid: String(body.cid || '').slice(0, 80),
    locationName,
    locationCode: Number(body.locationCode) || null,
    city: parts.city,
    state: parts.state,
    keywords,
    preset: preset.id,
    widthMi: preset.widthMi,
    center: { lat, lng },
    points: pointResults,
    keywordSummary: summary,
    searches,
    checkedAt: new Date().toISOString(),
  };

  if (!persist) return { grid };

  const current = await localSeoStore.load(wid);
  const keywordRanks = summary.map((row) => ({
    keyword: row.keyword,
    mapsRank: row.best,
    localPackRank: null,
    error: row.found ? null : 'Not found in top Maps results for this keyword + market.',
    competitors: [],
  }));
  const previous = current.research && typeof current.research === 'object' ? current.research : {};
  await localSeoStore.save(wid, {
    grid,
    profile: {
      businessName,
      city: parts.city,
      state: parts.state,
      locationName,
      locationCode: Number(body.locationCode) || 2840,
      placeId: grid.placeId,
      cid: grid.cid,
      keywords,
    },
    research: {
      ...previous,
      keywordRanks,
    },
    syncStatus: 'ready',
    lastSyncedAt: grid.checkedAt,
    syncProgress: {
      active: false,
      percent: 100,
      phase: 'done',
      label: 'Ready',
      error: null,
      startedAt: null,
    },
  });
  return { grid };
}

async function startLocalGridAsync(workspaceId, input, { integrationEnv, mapsLive } = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) throw fail('workspaceId required', 'NO_WORKSPACE');
  const current = await localSeoStore.load(wid);
  if (!localSeoJobs.tryStart(wid)) {
    return {
      started: false,
      alreadyRunning: true,
      syncProgress: current.syncProgress || localSeoStore.emptySyncProgress(),
    };
  }
  const startedAt = new Date().toISOString();
  const businessName = String(input && input.businessName || '').trim();
  const locationName = String(input && input.locationName || '').trim();
  const parts = splitLocationName(locationName);
  const saveLabel = `Saving ${businessName || 'business'}…`;
  try {
    await localSeoStore.save(wid, {
      syncStatus: 'syncing',
      profile: {
        businessName,
        city: parts.city,
        state: parts.state,
        locationName,
        locationCode: Number(input && input.locationCode) || 2840,
        placeId: String((input && input.placeId) || '').slice(0, 120),
        cid: String((input && input.cid) || '').slice(0, 80),
        address: String((input && input.address) || '').slice(0, 240),
        keywords: cleanKeywords(input && input.keywords),
        lat: Number(input && input.lat),
        lng: Number(input && input.lng),
        preset: String((input && input.preset) || ''),
      },
      syncProgress: {
        active: true,
        percent: 1,
        phase: 'save',
        label: saveLabel,
        error: null,
        startedAt,
      },
    });
  } catch (err) {
    localSeoJobs.finish(wid);
    throw err;
  }
  setImmediate(() => {
    (async () => {
      try {
        await runLocalGrid(wid, input, { integrationEnv, persist: true, mapsLive });
      } catch (err) {
        const message = err && err.message ? err.message : 'Grid check failed';
        try {
          await localSeoStore.save(wid, {
            syncStatus: 'error',
            syncProgress: {
              active: false,
              percent: 0,
              phase: 'error',
              label: message,
              error: message,
              startedAt: null,
            },
          });
        } catch (_) {
          /* ignore */
        }
      } finally {
        localSeoJobs.finish(wid);
      }
    })();
  });
  return {
    started: true,
    alreadyRunning: false,
    syncProgress: {
      active: true,
      percent: 1,
      phase: 'save',
      label: saveLabel,
      error: null,
      startedAt,
    },
  };
}

module.exports = {
  findLocalBusiness,
  runLocalGrid,
  startLocalGridAsync,
};
