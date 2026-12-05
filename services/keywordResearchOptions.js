/**
 * Keyword and domain research controls: place (city, state, ZIP, or country)
 * plus idea count, matching, and clickstream.
 */

const LIMITS = new Set([50, 100, 200]);
const MATCHES = new Set(['ideas', 'related', 'close']);

function flag(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'on';
}

function normalizeKeywordSearch(input) {
  const src = input && typeof input === 'object' ? input : {};
  const typedName = String(src.locationName || '').trim().slice(0, 200);
  const typedLabel = String(src.locationLabel || src.location || '').trim().slice(0, 200);
  const label = typedLabel || typedName;
  const country = !label || /^united states$/i.test(label);
  const code = Number(src.locationCode);
  const hasCode = Number.isFinite(code) && code > 0;
  const limit = LIMITS.has(Number(src.limit)) ? Number(src.limit) : 50;
  const match = MATCHES.has(String(src.match || '').toLowerCase()) ? String(src.match).toLowerCase() : 'ideas';
  return {
    locationName: country ? '' : (typedName || label),
    locationLabel: country ? 'United States' : (typedLabel || typedName),
    locationCode: country ? 2840 : (hasCode ? Math.floor(code) : null),
    limit,
    match,
    clickstream: flag(src.clickstream),
    country,
  };
}

module.exports = { normalizeKeywordSearch };
