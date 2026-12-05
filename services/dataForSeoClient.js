/**
 * DataForSEO API client (Basic auth login + API password).
 * Used by AI Visibility scans (LLM Mentions + Maps / local pack).
 * @see https://docs.dataforseo.com/
 */

const API_BASE = 'https://api.dataforseo.com';

function resolveCredentials(integrationEnv) {
  const env = integrationEnv || {};
  const login = String(
    env.DATAFORSEO_LOGIN ||
      process.env.DATAFORSEO_LOGIN ||
      '',
  ).trim();
  const password = String(
    env.DATAFORSEO_API_PASSWORD ||
      process.env.DATAFORSEO_API_PASSWORD ||
      '',
  ).trim();
  return { login, password };
}

function isConfigured(integrationEnv) {
  const { login, password } = resolveCredentials(integrationEnv);
  return !!(login && password);
}

function authHeader(login, password) {
  return `Basic ${Buffer.from(`${login}:${password}`, 'utf8').toString('base64')}`;
}

/**
 * @param {string} path — e.g. /v3/appendix/user_data
 * @param {{ method?: string, body?: object|array, integrationEnv?: object, fetchImpl?: typeof fetch, timeoutMs?: number }} opts
 */
async function dfsRequest(path, opts) {
  const options = opts || {};
  const { login, password } = resolveCredentials(options.integrationEnv);
  if (!login || !password) {
    const err = new Error(
      'DataForSEO is not configured. Add login + API password under Workspace → API integrations.',
    );
    err.code = 'DATAFORSEO_NOT_CONFIGURED';
    throw err;
  }
  const fetchImpl = options.fetchImpl || fetch;
  const method = String(options.method || (options.body != null ? 'POST' : 'GET')).toUpperCase();
  const url = `${API_BASE}${path.startsWith('/') ? path : `/${path}`}`;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 90000;
  const timer = controller
    ? setTimeout(() => {
      try {
        controller.abort();
      } catch (_) {}
    }, timeoutMs)
    : null;

  try {
    const res = await fetchImpl(url, {
      method,
      headers: {
        Authorization: authHeader(login, password),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: options.body != null ? JSON.stringify(options.body) : undefined,
      signal: controller ? controller.signal : undefined,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg =
        (json && (json.status_message || json.message)) ||
        `DataForSEO HTTP ${res.status}`;
      const err = new Error(msg);
      err.code = 'DATAFORSEO_HTTP';
      err.status = res.status;
      err.body = json;
      throw err;
    }
    if (json && Number(json.status_code) >= 40000) {
      const err = new Error(String(json.status_message || 'DataForSEO error'));
      err.code = 'DATAFORSEO_API';
      err.status_code = json.status_code;
      err.body = json;
      throw err;
    }
    return json;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function testConnection(integrationEnv, fetchImpl) {
  if (!isConfigured(integrationEnv)) {
    throw new Error(
      'Missing DataForSEO login or API password — paste both and save, or type them before testing.',
    );
  }
  const json = await dfsRequest('/v3/appendix/user_data', {
    method: 'GET',
    integrationEnv,
    fetchImpl,
    timeoutMs: 20000,
  });
  const task = Array.isArray(json.tasks) ? json.tasks[0] : null;
  const result = task && Array.isArray(task.result) ? task.result[0] : null;
  const login =
    (result && (result.login || result.email)) ||
    resolveCredentials(integrationEnv).login;
  return { message: `Connected as ${login}` };
}

function hostFromWebsite(raw) {
  const s = String(raw || '').trim();
  if (!s || s === 'N/A') return '';
  try {
    const withProto = /^https?:\/\//i.test(s) ? s : `https://${s.replace(/^\/\//, '')}`;
    const u = new URL(withProto);
    return String(u.hostname || '')
      .replace(/^www\./i, '')
      .toLowerCase();
  } catch {
    return s
      .replace(/^https?:\/\//i, '')
      .replace(/^www\./i, '')
      .split('/')[0]
      .toLowerCase()
      .trim();
  }
}

/**
 * Live LLM Mentions for a domain (+ optional keyword seeds).
 * platform: chat_gpt | google
 */
async function searchMentionsLive({
  domain,
  keywords = [],
  platform = 'chat_gpt',
  locationCode = 2840,
  languageCode = 'en',
  integrationEnv,
  fetchImpl,
  limit = 50,
}) {
  const d = hostFromWebsite(domain);
  if (!d) {
    const err = new Error('Domain required for LLM Mentions');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const target = [{ domain: d, search_filter: 'include', search_scope: ['any'] }];
  for (const kw of (keywords || []).slice(0, 5)) {
    const k = String(kw || '').trim();
    if (!k) continue;
    target.push({
      keyword: k.slice(0, 250),
      search_filter: 'include',
      search_scope: ['any'],
      match_type: 'partial_match',
    });
  }
  const body = [
    {
      target,
      platform,
      location_code: locationCode,
      language_code: languageCode,
      limit: Math.min(100, Math.max(1, Number(limit) || 50)),
    },
  ];
  return dfsRequest('/v3/ai_optimization/llm_mentions/search_mentions/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

async function topMentionedDomainsLive({
  keywords = [],
  platform = 'chat_gpt',
  locationCode = 2840,
  languageCode = 'en',
  integrationEnv,
  fetchImpl,
  limit = 20,
}) {
  const target = [];
  for (const kw of (keywords || []).slice(0, 8)) {
    const k = String(kw || '').trim();
    if (!k) continue;
    target.push({
      keyword: k.slice(0, 250),
      search_filter: 'include',
      search_scope: ['any'],
      match_type: 'partial_match',
    });
  }
  if (!target.length) {
    const err = new Error('At least one keyword required for top mentioned domains');
    err.code = 'NO_KEYWORDS';
    throw err;
  }
  const body = [
    {
      target,
      platform,
      location_code: locationCode,
      language_code: languageCode,
      limit: Math.min(100, Math.max(1, Number(limit) || 20)),
    },
  ];
  // Prefer new path; fall back to legacy top_pages if needed by caller.
  return dfsRequest('/v3/ai_optimization/llm_mentions/top_mentioned_domains/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/**
 * Google Maps live SERP (local pack / Maps ranking signal).
 */
async function googleMapsLive({
  keyword,
  locationName,
  locationCode = 2840,
  locationCoordinate,
  languageCode = 'en',
  depth = 20,
  integrationEnv,
  fetchImpl,
}) {
  const kw = String(keyword || '').trim();
  if (!kw) {
    const err = new Error('Keyword required for Maps live');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const task = {
    keyword: kw.slice(0, 700),
    language_code: languageCode,
    depth: Math.min(100, Math.max(10, Number(depth) || 20)),
  };
  const coordinate = String(locationCoordinate || '').trim();
  if (coordinate) task.location_coordinate = coordinate.slice(0, 80);
  else if (locationName) task.location_name = String(locationName).slice(0, 200);
  else task.location_code = locationCode;

  return dfsRequest('/v3/serp/google/maps/live/advanced', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 90000,
  });
}

/** Google organic SERP (includes local_pack items). */
async function googleOrganicLive({
  keyword,
  locationName,
  locationCode = 2840,
  languageCode = 'en',
  depth = 20,
  integrationEnv,
  fetchImpl,
}) {
  const kw = String(keyword || '').trim();
  if (!kw) {
    const err = new Error('Keyword required for organic SERP');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const task = {
    keyword: kw.slice(0, 700),
    language_code: languageCode,
    depth: Math.min(200, Math.max(10, Number(depth) || 20)),
  };
  if (locationName) task.location_name = String(locationName).slice(0, 200);
  else task.location_code = locationCode;

  return dfsRequest('/v3/serp/google/organic/live/advanced', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 90000,
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll DataForSEO task_get until ready or timeout.
 * @param {string} pathTemplate — e.g. /v3/business_data/google/my_business_info/task_get/{id}
 */
async function pollTaskGet(pathTemplate, taskId, opts) {
  const options = opts || {};
  const maxAttempts = Math.max(3, Number(options.maxAttempts) || 24);
  const delayMs = Math.max(500, Number(options.delayMs) || 2500);
  let last = null;
  for (let i = 0; i < maxAttempts; i += 1) {
    const path = pathTemplate.replace('{id}', encodeURIComponent(taskId));
    // eslint-disable-next-line no-await-in-loop
    last = await dfsRequest(path, {
      method: 'GET',
      integrationEnv: options.integrationEnv,
      fetchImpl: options.fetchImpl,
      timeoutMs: options.timeoutMs || 60000,
    });
    const task = Array.isArray(last.tasks) ? last.tasks[0] : null;
    const code = task && Number(task.status_code);
    if (code === 20000) return last;
    if (code && code >= 40000) {
      const err = new Error(String((task && task.status_message) || 'DataForSEO task failed'));
      err.code = 'DATAFORSEO_TASK';
      err.body = last;
      throw err;
    }
    // eslint-disable-next-line no-await-in-loop
    await sleep(delayMs);
  }
  const err = new Error('DataForSEO task timed out waiting for results');
  err.code = 'DATAFORSEO_TIMEOUT';
  err.body = last;
  throw err;
}

function firstTaskId(apiJson) {
  const task = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks[0] : null;
  return task && task.id ? String(task.id) : '';
}

/** GBP / My Business Info (async). */
async function myBusinessInfoLive({
  keyword,
  cid,
  placeId,
  locationName,
  locationCode = 2840,
  languageCode = 'en',
  integrationEnv,
  fetchImpl,
}) {
  const task = {
    language_code: languageCode,
  };
  if (locationName) task.location_name = String(locationName).slice(0, 200);
  else task.location_code = locationCode;
  if (cid) task.cid = String(cid).trim();
  else if (placeId) task.place_id = String(placeId).trim();
  else if (keyword) task.keyword = String(keyword).trim().slice(0, 700);
  else {
    const err = new Error('keyword, cid, or place_id required for My Business Info');
    err.code = 'NO_BUSINESS';
    throw err;
  }

  const posted = await dfsRequest('/v3/business_data/google/my_business_info/task_post', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 60000,
  });
  const id = firstTaskId(posted);
  if (!id) {
    const err = new Error('My Business Info task was not created');
    err.code = 'DATAFORSEO_TASK';
    err.body = posted;
    throw err;
  }
  return pollTaskGet('/v3/business_data/google/my_business_info/task_get/{id}', id, {
    integrationEnv,
    fetchImpl,
  });
}

/** Google reviews for a business (async). */
async function googleReviewsLive({
  keyword,
  cid,
  placeId,
  locationName,
  locationCode = 2840,
  languageCode = 'en',
  depth = 20,
  sortBy = 'relevant',
  integrationEnv,
  fetchImpl,
}) {
  const task = {
    language_code: languageCode,
    depth: Math.min(100, Math.max(10, Number(depth) || 20)),
    sort_by: sortBy,
  };
  if (locationName) task.location_name = String(locationName).slice(0, 200);
  else task.location_code = locationCode;
  if (cid) task.cid = String(cid).trim();
  else if (placeId) task.place_id = String(placeId).trim();
  else if (keyword) task.keyword = String(keyword).trim().slice(0, 700);
  else {
    const err = new Error('keyword, cid, or place_id required for Google Reviews');
    err.code = 'NO_BUSINESS';
    throw err;
  }

  const posted = await dfsRequest('/v3/business_data/google/reviews/task_post', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 60000,
  });
  const id = firstTaskId(posted);
  if (!id) {
    const err = new Error('Google Reviews task was not created');
    err.code = 'DATAFORSEO_TASK';
    err.body = posted;
    throw err;
  }
  return pollTaskGet('/v3/business_data/google/reviews/task_get/{id}', id, {
    integrationEnv,
    fetchImpl,
    maxAttempts: 30,
  });
}

function labsTaskBase({ locationCode = 2840, languageCode = 'en', limit = 100 }) {
  return {
    location_code: locationCode,
    language_code: languageCode,
    limit: Math.min(1000, Math.max(1, Number(limit) || 100)),
  };
}

/**
 * Google Ads search volume for a list of keywords (live).
 * @returns {Promise<object>} raw API JSON
 */
async function searchVolumeLive({
  keywords,
  locationCode = 2840,
  languageCode = 'en',
  integrationEnv,
  fetchImpl,
}) {
  const list = (Array.isArray(keywords) ? keywords : [keywords])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, 1000);
  if (!list.length) {
    const err = new Error('Keywords required for search volume');
    err.code = 'NO_KEYWORDS';
    throw err;
  }
  const body = [
    {
      keywords: list,
      location_code: locationCode,
      language_code: languageCode,
    },
  ];
  return dfsRequest('/v3/keywords_data/google_ads/search_volume/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Parse search_volume/live into a Map keyword → { searchVolume, competition, cpc, monthlySearches }. */
function parseSearchVolumeMap(apiJson) {
  const map = new Map();
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const t of tasks) {
    for (const row of Array.isArray(t.result) ? t.result : []) {
      const kw = String(row.keyword || '').trim().toLowerCase();
      if (!kw) continue;
      map.set(kw, {
        keyword: String(row.keyword || '').trim(),
        searchVolume: numOrNull(row.search_volume),
        competition: numOrNull(row.competition),
        competitionLevel: row.competition_level != null ? String(row.competition_level) : null,
        cpc: numOrNull(row.cpc),
        monthlySearches: Array.isArray(row.monthly_searches)
          ? row.monthly_searches
              .slice(0, 12)
              .map((m) => ({
                year: numOrNull(m.year),
                month: numOrNull(m.month),
                searchVolume: numOrNull(m.search_volume),
              }))
          : [],
      });
    }
  }
  return map;
}

function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * Related / category-style keyword ideas from a seed (vertical, category, or phrase).
 * Uses DataForSEO Labs related_keywords.
 */
async function relatedKeywordsLive({
  keyword,
  locationCode = 2840,
  languageCode = 'en',
  limit = 40,
  depth = 2,
  includeClickstream = false,
  integrationEnv,
  fetchImpl,
}) {
  const kw = String(keyword || '').trim();
  if (!kw) {
    const err = new Error('Seed keyword required for related keywords');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const body = [
    {
      ...labsTaskBase({ locationCode, languageCode, limit }),
      keyword: kw.slice(0, 200),
      depth: Math.min(4, Math.max(1, Number(depth) || 2)),
      include_seed_keyword: true,
      include_serp_info: false,
      include_clickstream_data: !!includeClickstream,
    },
  ];
  return dfsRequest('/v3/dataforseo_labs/google/related_keywords/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Flatten related_keywords/live into compact rows with volume. */
function parseRelatedKeywordRows(apiJson, limit = 40) {
  const out = [];
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const t of tasks) {
    for (const result of Array.isArray(t.result) ? t.result : []) {
      const items = Array.isArray(result.items) ? result.items : [];
      for (const item of items) {
        const info = item.keyword_data || item;
        const kwInfo = info.keyword_info || {};
        const keyword = String(info.keyword || item.keyword || '').trim();
        if (!keyword) continue;
        out.push({
          keyword,
          searchVolume: numOrNull(kwInfo.search_volume),
          competition: numOrNull(kwInfo.competition),
          cpc: numOrNull(kwInfo.cpc),
          keywordDifficulty: numOrNull(
            (info.keyword_properties && info.keyword_properties.keyword_difficulty) ||
              kwInfo.keyword_difficulty
          ),
        });
        if (out.length >= limit) return out;
      }
    }
  }
  return out;
}

/** Labs overview for one or more keywords: volume, difficulty, CPC, intent, monthly searches. */
async function keywordOverviewLive({
  keywords,
  locationCode = 2840,
  languageCode = 'en',
  includeClickstream = false,
  integrationEnv,
  fetchImpl,
}) {
  const list = (Array.isArray(keywords) ? keywords : [keywords])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, 20);
  if (!list.length) {
    const err = new Error('Keyword required for keyword overview');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const task = {
    keywords: list,
    location_code: locationCode,
    language_code: languageCode,
  };
  if (includeClickstream) task.include_clickstream_data = true;
  return dfsRequest('/v3/dataforseo_labs/google/keyword_overview/live', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Labs keyword ideas for a seed phrase, ordered by search volume. */
async function keywordIdeasLive({
  keywords,
  locationCode = 2840,
  languageCode = 'en',
  limit = 50,
  includeClickstream = false,
  closelyVariants = false,
  integrationEnv,
  fetchImpl,
}) {
  const list = (Array.isArray(keywords) ? keywords : [keywords])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, 20);
  if (!list.length) {
    const err = new Error('Keyword required for keyword ideas');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  return dfsRequest('/v3/dataforseo_labs/google/keyword_ideas/live', {
    method: 'POST',
    body: [
      {
        keywords: list,
        location_code: locationCode,
        language_code: languageCode,
        limit: Math.min(200, Math.max(1, Number(limit) || 50)),
        include_serp_info: false,
        include_clickstream_data: !!includeClickstream,
        closely_variants: !!closelyVariants,
        order_by: ['keyword_info.search_volume,desc'],
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Keywords a domain ranks for (Labs). */
async function keywordsForSiteLive({
  target,
  locationCode = 2840,
  languageCode = 'en',
  limit = 100,
  includeSubdomains = true,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for keywords_for_site');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const body = [
    {
      ...labsTaskBase({ locationCode, languageCode, limit }),
      target: domain,
      include_subdomains: !!includeSubdomains,
    },
  ];
  return dfsRequest('/v3/dataforseo_labs/google/keywords_for_site/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Ranking and traffic totals for a domain. */
async function domainRankOverviewLive({
  target,
  locationCode = 2840,
  languageCode = 'en',
  includeSubdomains = true,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for domain rank overview');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  return dfsRequest('/v3/dataforseo_labs/google/domain_rank_overview/live', {
    method: 'POST',
    body: [
      {
        target: domain,
        location_code: locationCode,
        language_code: languageCode,
        include_subdomains: !!includeSubdomains,
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Keywords a domain or page ranks for, with position, volume, and traffic. */
async function rankedKeywordsLive({
  target,
  locationCode = 2840,
  languageCode = 'en',
  limit = 20,
  filters,
  integrationEnv,
  fetchImpl,
}) {
  const value = String(target || '').trim();
  if (!value) {
    const err = new Error('Target required for ranked keywords');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const task = {
    target: value.slice(0, 500),
    location_code: locationCode,
    language_code: languageCode,
    limit: Math.min(100, Math.max(1, Number(limit) || 20)),
    item_types: ['organic'],
    order_by: ['ranked_serp_element.serp_item.etv,desc'],
    historical_serp_mode: 'live',
  };
  if (Array.isArray(filters) && filters.length) task.filters = filters;
  return dfsRequest('/v3/dataforseo_labs/google/ranked_keywords/live', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Pages on a domain, ordered by organic traffic. */
async function relevantPagesLive({
  target,
  locationCode = 2840,
  languageCode = 'en',
  limit = 8,
  filters,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for relevant pages');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const task = {
    target: domain,
    location_code: locationCode,
    language_code: languageCode,
    limit: Math.min(50, Math.max(1, Number(limit) || 8)),
    item_types: ['organic'],
    order_by: ['metrics.organic.etv,desc'],
    historical_serp_mode: 'live',
  };
  if (Array.isArray(filters) && filters.length) task.filters = filters;
  return dfsRequest('/v3/dataforseo_labs/google/relevant_pages/live', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Domains that compete organically with the seed. */
async function competitorsDomainLive({
  target,
  locationCode = 2840,
  languageCode = 'en',
  limit = 10,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for competitors_domain');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const body = [
    {
      ...labsTaskBase({ locationCode, languageCode, limit }),
      target: domain,
    },
  ];
  return dfsRequest('/v3/dataforseo_labs/google/competitors_domain/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/**
 * Domain intersection / gap.
 * intersections:true → shared SERP keywords
 * intersections:false → target1 ranks, target2 does not
 */
async function domainIntersectionLive({
  target1,
  target2,
  intersections = false,
  locationCode = 2840,
  languageCode = 'en',
  limit = 100,
  integrationEnv,
  fetchImpl,
}) {
  const a = hostFromWebsite(target1);
  const b = hostFromWebsite(target2);
  if (!a || !b) {
    const err = new Error('Both domains required for domain_intersection');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const body = [
    {
      ...labsTaskBase({ locationCode, languageCode, limit }),
      target1: a,
      target2: b,
      intersections: !!intersections,
      item_types: ['organic'],
    },
  ];
  return dfsRequest('/v3/dataforseo_labs/google/domain_intersection/live', {
    method: 'POST',
    body,
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Flatten Labs task result items from a live response. */
function extractLabsItems(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  const items = [];
  for (const t of tasks) {
    for (const r of Array.isArray(t.result) ? t.result : []) {
      if (Array.isArray(r.items)) items.push(...r.items);
    }
  }
  return items;
}

function firstTaskResult(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const t of tasks) {
    const result = Array.isArray(t.result) ? t.result : [];
    if (result.length) return result[0];
  }
  return null;
}

/** Domain-level backlink summary (totals, rank, referring domains). */
async function backlinksSummaryLive({ target, includeSubdomains = true, integrationEnv, fetchImpl }) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for backlinks summary');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  return dfsRequest('/v3/backlinks/summary/live', {
    method: 'POST',
    body: [
      {
        target: domain,
        include_subdomains: !!includeSubdomains,
        internal_list_limit: 10,
        backlinks_status_type: 'live',
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Referring domains pointing at target. */
async function referringDomainsLive({
  target,
  limit = 100,
  orderBy = ['rank,desc'],
  includeSubdomains = true,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for referring domains');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  return dfsRequest('/v3/backlinks/referring_domains/live', {
    method: 'POST',
    body: [
      {
        target: domain,
        limit: Math.min(1000, Math.max(1, Number(limit) || 100)),
        order_by: Array.isArray(orderBy) ? orderBy : ['rank,desc'],
        include_subdomains: !!includeSubdomains,
        exclude_internal_backlinks: true,
        backlinks_status_type: 'live',
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** Anchor text overview for target. */
async function backlinksAnchorsLive({
  target,
  limit = 50,
  orderBy = ['backlinks,desc'],
  includeSubdomains = true,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for anchors');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  return dfsRequest('/v3/backlinks/anchors/live', {
    method: 'POST',
    body: [
      {
        target: domain,
        limit: Math.min(1000, Math.max(1, Number(limit) || 50)),
        order_by: Array.isArray(orderBy) ? orderBy : ['backlinks,desc'],
        include_subdomains: !!includeSubdomains,
        backlinks_status_type: 'live',
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/** New & lost backlinks / referring domains over time. */
async function backlinksTimeseriesNewLostLive({
  target,
  dateFrom,
  dateTo,
  groupRange = 'month',
  includeSubdomains = true,
  integrationEnv,
  fetchImpl,
}) {
  const domain = hostFromWebsite(target);
  if (!domain) {
    const err = new Error('Domain required for new/lost timeseries');
    err.code = 'NO_DOMAIN';
    throw err;
  }
  const task = {
    target: domain,
    group_range: groupRange,
    include_subdomains: !!includeSubdomains,
  };
  if (dateFrom) task.date_from = String(dateFrom).slice(0, 10);
  if (dateTo) task.date_to = String(dateTo).slice(0, 10);
  return dfsRequest('/v3/backlinks/timeseries_new_lost_summary/live', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/**
 * One ChatGPT answer with web search, for Prompt Explorer.
 * Billed on the same DataForSEO account as LLM Mentions. One prompt per call.
 */
async function llmResponseLive({
  prompt,
  webSearch = true,
  countryCode = 'US',
  modelName,
  integrationEnv,
  fetchImpl,
}) {
  const userPrompt = String(prompt || '').trim();
  if (!userPrompt) {
    const err = new Error('Prompt required');
    err.code = 'NO_PROMPT';
    throw err;
  }
  const task = {
    user_prompt: userPrompt.slice(0, 500),
    model_name: String(modelName || 'gpt-4.1-mini').slice(0, 80),
    web_search: webSearch !== false,
    max_output_tokens: 2048,
  };
  const country = String(countryCode || '').trim().toUpperCase();
  if (country) task.web_search_country_iso_code = country.slice(0, 2);
  return dfsRequest('/v3/ai_optimization/chat_gpt/llm_responses/live', {
    method: 'POST',
    body: [task],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

/**
 * On-page audit for one URL (DataForSEO instant pages).
 * Same account as every other DataForSEO call in this app.
 */
async function onPageInstantPages({ url, enableJavascript = false, integrationEnv, fetchImpl }) {
  const target = String(url || '').trim();
  if (!/^https?:\/\//i.test(target)) {
    const err = new Error('Absolute http(s) URL required for on-page audit');
    err.code = 'NO_URL';
    throw err;
  }
  return dfsRequest('/v3/on_page/instant_pages', {
    method: 'POST',
    body: [
      {
        url: target.slice(0, 2000),
        enable_javascript: !!enableJavascript,
      },
    ],
    integrationEnv,
    fetchImpl,
    timeoutMs: 120000,
  });
}

module.exports = {
  API_BASE,
  resolveCredentials,
  isConfigured,
  dfsRequest,
  testConnection,
  hostFromWebsite,
  searchMentionsLive,
  topMentionedDomainsLive,
  llmResponseLive,
  googleMapsLive,
  googleOrganicLive,
  myBusinessInfoLive,
  googleReviewsLive,
  pollTaskGet,
  searchVolumeLive,
  parseSearchVolumeMap,
  relatedKeywordsLive,
  parseRelatedKeywordRows,
  keywordOverviewLive,
  keywordIdeasLive,
  keywordsForSiteLive,
  domainRankOverviewLive,
  rankedKeywordsLive,
  relevantPagesLive,
  competitorsDomainLive,
  domainIntersectionLive,
  extractLabsItems,
  firstTaskResult,
  backlinksSummaryLive,
  referringDomainsLive,
  backlinksAnchorsLive,
  backlinksTimeseriesNewLostLive,
  onPageInstantPages,
};
