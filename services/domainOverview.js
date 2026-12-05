/**
 * Domain Overview target rules and DataForSEO response parsing.
 * Nothing in this file calls the network.
 */

const { parseKeywordMetrics } = require('./seoGapParse');
const { extractLabsItems } = require('./dataForSeoClient');

const DOMAIN_SCOPES = [
  { id: 'exact', label: 'Exact URL', detail: 'One page only. example.com/path' },
  { id: 'subfolder', label: 'Subfolder', detail: 'The path and everything under it. example.com/path/*' },
  { id: 'domain', label: 'Domain', detail: 'The hostname without subdomains. example.com/*' },
  { id: 'subdomains', label: 'Subdomains', detail: 'The domain plus all its subdomains. *.example.com/*' },
];

function scopeById(id) {
  const key = String(id || '').trim().toLowerCase();
  return DOMAIN_SCOPES.find((row) => row.id === key) || DOMAIN_SCOPES[3];
}

function escapeRegExp(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseDomainTarget(raw, scopeId) {
  const text = String(raw || '').trim();
  const scope = scopeById(scopeId);
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text.replace(/^\/\//, '')}`);
  } catch (err) {
    url = null;
  }
  const domain = url
    ? String(url.hostname || '').replace(/^www\./i, '').toLowerCase()
    : '';
  if (!domain || domain.indexOf('.') === -1) {
    const error = new Error('Enter a domain or a page URL.');
    error.code = 'NO_DOMAIN';
    throw error;
  }
  const path = (url.pathname || '/').replace(/\/+$/, '') || '/';
  if ((scope.id === 'exact' || scope.id === 'subfolder') && path === '/') {
    const error = new Error(
      scope.id === 'exact'
        ? 'Paste the full page URL for an exact page.'
        : 'Paste a URL with the folder path, such as example.com/blog.'
    );
    error.code = 'NO_PATH';
    throw error;
  }
  const pageUrl = `https://${domain}${path === '/' ? '/' : path}`;
  const keywordFilter = scope.id === 'subfolder'
    ? ['ranked_serp_element.serp_item.relative_url', 'like', `${path}%`]
    : null;
  const pageFilter = scope.id === 'exact'
    ? ['page_address', 'regex', `${escapeRegExp(pageUrl)}/?$`]
    : scope.id === 'subfolder'
      ? ['page_address', 'regex', escapeRegExp(`${domain}${path}`)]
      : null;
  return {
    scope: scope.id,
    scopeLabel: scope.label,
    domain,
    path,
    pageUrl,
    target: scope.id === 'exact' || scope.id === 'subfolder' ? pageUrl.replace(/^https:\/\//, '') : domain,
    rankedTarget: scope.id === 'exact' ? pageUrl : domain,
    includeSubdomains: scope.id === 'subdomains',
    keywordFilter,
    pageFilter,
  };
}

function readOrganicMetrics(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const task of tasks) {
    for (const result of Array.isArray(task && task.result) ? task.result : []) {
      const direct = result && result.metrics && result.metrics.organic;
      const nested = Array.isArray(result && result.items)
        ? result.items.map((item) => item && item.metrics && item.metrics.organic).find(Boolean)
        : null;
      const organic = direct || nested;
      if (!organic) continue;
      return {
        organicTraffic: Math.round(Number(organic.etv) || 0),
        keywordCount: Math.round(Number(organic.count) || 0),
        totalCount: Number(result.total_count) || null,
      };
    }
  }
  return { organicTraffic: null, keywordCount: null, totalCount: null };
}

function parseRankedKeywordRows(apiJson, limit = 20) {
  const cap = Math.min(50, Math.max(1, Number(limit) || 20));
  return extractLabsItems(apiJson)
    .map((item) => {
      const row = parseKeywordMetrics(item);
      const serp = item.ranked_serp_element || item.serp_item || {};
      const element = serp.serp_item || serp;
      return {
        keyword: row.keyword,
        position: row.position,
        volume: row.volume,
        traffic: Math.round(Number(element.etv != null ? element.etv : row.etv) || 0),
        url: row.url,
      };
    })
    .filter((row) => row.keyword)
    .slice(0, cap);
}

function parseRelevantPageRows(apiJson, limit = 8) {
  const cap = Math.min(20, Math.max(1, Number(limit) || 8));
  return extractLabsItems(apiJson)
    .map((item) => {
      const organic = item && item.metrics && item.metrics.organic ? item.metrics.organic : {};
      return {
        url: String(item.page_address || item.url || '').slice(0, 500),
        traffic: Math.round(Number(organic.etv) || 0),
        keywords: Math.round(Number(organic.count) || 0),
      };
    })
    .filter((row) => row.url)
    .slice(0, cap);
}

module.exports = {
  DOMAIN_SCOPES,
  scopeById,
  parseDomainTarget,
  readOrganicMetrics,
  parseRankedKeywordRows,
  parseRelevantPageRows,
};
