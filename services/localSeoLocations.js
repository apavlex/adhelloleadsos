/**
 * Search DataForSEO's Google location list so a picked city is a real
 * location_name (City,State,Country). The locations list is not a SERP charge.
 */

const dataForSeo = require('./dataForSeoClient');
const { filterLocations } = require('./localSeoGrid');

const CACHE_MS = 24 * 60 * 60 * 1000;
let cache = null;

function clearLocationCache() {
  cache = null;
}

function rowsFromLocationsPayload(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  const rows = [];
  for (const task of tasks) {
    const result = Array.isArray(task && task.result) ? task.result : [];
    for (const item of result) {
      if (!item || typeof item !== 'object') continue;
      if (Array.isArray(item.items)) {
        item.items.forEach((child) => rows.push(child));
      } else if (item.location_name || item.location_code) {
        rows.push(item);
      }
    }
  }
  return rows;
}

async function loadUsLocations({ integrationEnv, fetchImpl, now = Date.now() } = {}) {
  if (cache && now - cache.at < CACHE_MS && Array.isArray(cache.rows)) return cache.rows;
  const json = await dataForSeo.dfsRequest('/v3/serp/google/locations/us', {
    method: 'GET',
    integrationEnv,
    fetchImpl,
    timeoutMs: 60000,
  });
  const rows = rowsFromLocationsPayload(json);
  cache = { at: now, rows };
  return rows;
}

async function searchLocalSeoCities(query, opts) {
  const rows = await loadUsLocations(opts || {});
  return filterLocations(rows, query, 8, { includePostal: !!(opts && opts.includePostal) });
}

module.exports = {
  clearLocationCache,
  rowsFromLocationsPayload,
  loadUsLocations,
  searchLocalSeoCities,
};
