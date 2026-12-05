/**
 * Local SEO map grid: city labels, point layout, and rank summaries.
 * One Maps search runs at each point. Nothing here calls DataForSEO.
 */

const GRID_PRESETS = {
  neighborhood: {
    id: 'neighborhood',
    label: 'Neighborhood',
    widthMi: 1.2,
    size: 3,
    detail: '1.2 mi wide · 9 points',
  },
  town: {
    id: 'town',
    label: 'Town',
    widthMi: 2.5,
    size: 3,
    detail: '2.5 mi wide · 9 points',
  },
  city: {
    id: 'city',
    label: 'City',
    widthMi: 5,
    size: 5,
    detail: '5 mi wide · 25 points',
  },
  metro: {
    id: 'metro',
    label: 'Metro area',
    widthMi: 12.4,
    size: 5,
    detail: '12.4 mi wide · 25 points',
  },
};

const PRESET_LIST = ['neighborhood', 'town', 'city', 'metro'].map((id) => GRID_PRESETS[id]);

function round6(n) {
  return Math.round(Number(n) * 1e6) / 1e6;
}

function presetById(id) {
  const key = String(id || '').trim().toLowerCase();
  return GRID_PRESETS[key] || null;
}

/** "Camas,Washington,United States" → "Camas, Washington, United States" */
function formatLocationLabel(locationName) {
  return String(locationName || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

function splitLocationName(locationName) {
  const parts = String(locationName || '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const country = parts.length ? parts[parts.length - 1] : 'United States';
  const city = parts[0] || '';
  const state = parts.length >= 3 ? parts[1] : '';
  return { city, state, country };
}

function filterLocations(rows, query, limit = 8, opts = {}) {
  const q = String(query || '').trim().toLowerCase();
  const max = Math.min(12, Math.max(1, Number(limit) || 8));
  const includePostal = !!(opts && opts.includePostal);
  const typeRe = includePostal
    ? /^(city|county|state|municipality|postal code)$/i
    : /^(city|county|state|municipality)$/i;
  if (q.length < 2) return [];
  const ranked = [];
  for (const row of Array.isArray(rows) ? rows : []) {
    const locationName = String(row.locationName || row.location_name || '').trim();
    const locationType = String(row.locationType || row.location_type || '').trim();
    if (!locationName || !typeRe.test(locationType)) continue;
    const head = locationName.split(',')[0].trim().toLowerCase();
    const full = locationName.toLowerCase().replace(/,/g, ', ');
    let score = 0;
    if (head === q) score = 100;
    else if (head.startsWith(q)) score = 80;
    else if (includePostal && full.includes(q)) score = 60;
    else continue;
    if (/^city$/i.test(locationType) || /^municipality$/i.test(locationType)) score += 8;
    else if (/postal code/i.test(locationType)) score += 6;
    else if (/^county$/i.test(locationType)) score += 4;
    ranked.push({ score, locationName, locationType, locationCode: Number(row.locationCode || row.location_code) || null });
  }
  ranked.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aLen = a.locationName.split(',')[0].length;
    const bLen = b.locationName.split(',')[0].length;
    if (aLen !== bLen) return aLen - bLen;
    return a.locationName.localeCompare(b.locationName);
  });
  const seen = new Set();
  const out = [];
  for (const row of ranked) {
    const key = row.locationName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const parts = splitLocationName(row.locationName);
    out.push({
      locationName: row.locationName,
      label: formatLocationLabel(row.locationName),
      locationType: row.locationType,
      locationCode: row.locationCode,
      city: parts.city,
      state: parts.state,
    });
    if (out.length >= max) break;
  }
  return out;
}

function buildGridPoints(center, preset) {
  const spec = preset && preset.size ? preset : presetById(preset) || GRID_PRESETS.town;
  const lat = Number(center && center.lat);
  const lng = Number(center && center.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return [];
  const size = spec.size === 5 ? 5 : 3;
  const half = Number(spec.widthMi) / 2;
  const milesPerLat = 69;
  const milesPerLng = Math.max(1, 69 * Math.cos((lat * Math.PI) / 180));
  const points = [];
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const fy = (row / (size - 1)) * 2 - 1;
      const fx = (col / (size - 1)) * 2 - 1;
      points.push({
        lat: round6(lat + (fy * half) / milesPerLat),
        lng: round6(lng + (fx * half) / milesPerLng),
      });
    }
  }
  return points;
}

function cleanKeywords(value) {
  const list = Array.isArray(value)
    ? value
    : String(value || '').split(/\n|,/);
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const keyword = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 120);
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) continue;
    seen.add(key);
    out.push(keyword);
    if (out.length >= 20) break;
  }
  return out;
}

function summarizeGrid(keywords, points) {
  const list = cleanKeywords(keywords);
  const spots = Array.isArray(points) ? points : [];
  return list.map((keyword) => {
    const ranks = [];
    for (const point of spots) {
      const rank = point && point.ranks ? Number(point.ranks[keyword]) : NaN;
      if (Number.isFinite(rank) && rank > 0) ranks.push(rank);
    }
    const avg = ranks.length
      ? Math.round((ranks.reduce((sum, n) => sum + n, 0) / ranks.length) * 10) / 10
      : null;
    const top3 = ranks.filter((rank) => rank <= 3).length;
    return {
      keyword,
      avgRank: avg,
      best: ranks.length ? Math.min(...ranks) : null,
      found: ranks.length,
      total: spots.length,
      top3,
      top3Share: spots.length ? Math.round((top3 / spots.length) * 100) : 0,
    };
  });
}

function coordinateForPoint(point, radiusMeters = 500) {
  const lat = Number(point && point.lat);
  const lng = Number(point && point.lng);
  const radius = Math.min(20000, Math.max(200, Number(radiusMeters) || 500));
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return '';
  return `${lat},${lng},${radius}`;
}

function publicGrid(grid) {
  if (!grid || typeof grid !== 'object' || !grid.checkedAt) return null;
  const points = (Array.isArray(grid.points) ? grid.points : []).slice(0, 25).map((point) => ({
    lat: Number(point && point.lat),
    lng: Number(point && point.lng),
    ranks: point && point.ranks && typeof point.ranks === 'object' ? point.ranks : {},
    places: point && point.places && typeof point.places === 'object' ? point.places : {},
  }));
  return {
    businessName: String(grid.businessName || ''),
    address: String(grid.address || ''),
    lat: Number(grid.lat),
    lng: Number(grid.lng),
    city: String(grid.city || ''),
    state: String(grid.state || ''),
    keywords: cleanKeywords(grid.keywords),
    preset: String(grid.preset || ''),
    keywordSummary: Array.isArray(grid.keywordSummary) ? grid.keywordSummary : summarizeGrid(grid.keywords, points),
    points,
    searches: Number(grid.searches) || 0,
    checkedAt: String(grid.checkedAt),
  };
}

module.exports = {
  GRID_PRESETS,
  PRESET_LIST,
  presetById,
  formatLocationLabel,
  splitLocationName,
  filterLocations,
  buildGridPoints,
  cleanKeywords,
  summarizeGrid,
  coordinateForPoint,
  publicGrid,
};
