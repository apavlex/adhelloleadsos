/**
 * Refresh directory SEO sections through the existing DataForSEO client
 * and the existing backlinks / keyword parsers. Search Console and AI
 * visibility reuse their own clients. No second DataForSEO account.
 *
 * Feature set follows OpenSEO (MIT, https://github.com/every-app/open-seo).
 */

const dataForSeo = require('./dataForSeoClient');
const { searchLocalSeoCities } = require('./localSeoLocations');
const { normalizeKeywordSearch } = require('./keywordResearchOptions');
const { parseKeywordsForSite, parseCompetitorDomainItems, parseIntersectionAsCompetitorRanks } = require('./seoGapParse');
const {
  parseSummaryResult,
  parseReferringDomainItems,
  parseAnchorItems,
} = require('./backlinksParse');
const {
  parseOnPageResponse,
  parseOrganicPosition,
  averageScore,
  tagCompetitors,
  parsePeopleAlsoAsk,
  promptKeywordBoard,
  rememberPromptKeyword,
  parseLlmAnswer,
  brandInAnswer,
  parseKeywordOverview,
  parseKeywordIdeas,
  parseOrganicResults,
} = require('./directorySeoParse');
const backlinksStore = require('./backlinksStore');
const {
  parseDomainTarget,
  readOrganicMetrics,
  parseRankedKeywordRows,
  parseRelevantPageRows,
} = require('./domainOverview');
const aiVisibility = require('./aiVisibilityScan');

const SECTIONS = ['keywords', 'ranks', 'backlinks', 'competitors', 'audit', 'visibility', 'prompts', 'gsc'];
const MAX_RANK_KEYWORDS = 8;
const MAX_AUDIT_URLS = 3;

function requireDfs(dfs, integrationEnv) {
  const client = dfs || dataForSeo;
  if (!client.isConfigured(integrationEnv)) {
    const err = new Error('Connect DataForSEO in Workspace → Integrations first.');
    err.code = 'DATAFORSEO_NOT_CONFIGURED';
    throw err;
  }
  return client;
}

function keywordKey(row) {
  return String((row && row.keyword) || '').trim().toLowerCase();
}

function mergeKeywords(primary, extra) {
  const map = new Map();
  for (const row of [...primary, ...extra]) {
    const key = keywordKey(row);
    if (!key) continue;
    const prev = map.get(key);
    if (!prev || (Number(row.searchVolume) || 0) > (Number(prev.searchVolume) || 0)) {
      map.set(key, {
        keyword: String(row.keyword || '').trim(),
        searchVolume: Number(row.searchVolume || row.volume) || 0,
        position: row.position != null ? row.position : prev && prev.position != null ? prev.position : null,
        url: row.url || (prev && prev.url) || '',
        cpc: Number(row.cpc) || 0,
        keywordDifficulty: row.keywordDifficulty != null ? row.keywordDifficulty : row.kd != null ? row.kd : null,
        source: row.source || (prev && prev.source) || 'dataforseo',
      });
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (b.searchVolume || 0) - (a.searchVolume || 0))
    .slice(0, 80);
}

function auditUrls(project) {
  const urls = [];
  const page = String(project.pageUrl || '').trim();
  if (/^https?:\/\//i.test(page)) urls.push(page);
  else if (project.domain) urls.push(`https://${project.domain}`);
  const extra = Array.isArray(project.auditUrls) ? project.auditUrls : [];
  for (const raw of extra) {
    const url = String(raw || '').trim();
    if (/^https?:\/\//i.test(url) && !urls.includes(url)) urls.push(url);
  }
  return urls.slice(0, MAX_AUDIT_URLS);
}

async function refreshKeywords(project, ctx) {
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  let siteRows = [];
  try {
    const json = await dfs.keywordsForSiteLive({
      target: project.domain,
      locationCode: project.locationCode || 2840,
      languageCode: project.languageCode || 'en',
      limit: 40,
      integrationEnv: ctx.integrationEnv,
      fetchImpl: ctx.fetchImpl,
    });
    siteRows = parseKeywordsForSite(json, project.domain).map((row) => ({
      ...row,
      searchVolume: row.volume,
      source: 'keywords_for_site',
    }));
  } catch (err) {
    warnings.push(`keywords: ${err && err.message ? err.message : 'keywords_for_site failed'}`);
  }
  let related = [];
  const seed = (siteRows[0] && siteRows[0].keyword) || (project.trackedKeywords && project.trackedKeywords[0]) || project.domain;
  if (seed && dfs.relatedKeywordsLive) {
    try {
      const json = await dfs.relatedKeywordsLive({
        keyword: seed,
        locationCode: project.locationCode || 2840,
        languageCode: project.languageCode || 'en',
        limit: 20,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      related = (dfs.parseRelatedKeywordRows ? dfs.parseRelatedKeywordRows(json, 20) : []).map((row) => ({
        ...row,
        source: 'related',
      }));
    } catch (err) {
      warnings.push(`related: ${err && err.message ? err.message : 'related keywords failed'}`);
    }
  }
  return {
    keywords: mergeKeywords(siteRows, related),
    warnings,
  };
}

function rememberKeyword(project, query) {
  const tracked = [];
  const seen = new Set();
  for (const raw of [query, ...(Array.isArray(project.trackedKeywords) ? project.trackedKeywords : [])]) {
    const keyword = String(raw || '').trim();
    const key = keyword.toLowerCase();
    if (!keyword || seen.has(key)) continue;
    seen.add(key);
    tracked.push(keyword);
    if (tracked.length >= 20) break;
  }
  const history = [
    { query, searchedAt: new Date().toISOString() },
    ...(Array.isArray(project.keywordSearchHistory) ? project.keywordSearchHistory : []).filter(
      (row) => String(row && row.query || '').trim().toLowerCase() !== query.toLowerCase()
    ),
  ].slice(0, 8);
  return { trackedKeywords: tracked, keywordSearchHistory: history };
}

async function searchKeyword(project, query, ctx) {
  const q = String(query || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (!q) {
    const err = new Error('Enter a keyword to search.');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const seed = q.replace(/\*/g, ' ').replace(/\s+/g, ' ').trim() || q;
  const request = normalizeKeywordSearch(ctx);
  const warnings = [];
  let locationCode = request.locationCode || project.locationCode || 2840;
  let locationName = request.locationName;
  if (locationName && !request.locationCode) {
    try {
      const hits = await searchLocalSeoCities(locationName, {
        includePostal: true,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      if (hits[0] && hits[0].locationCode) {
        locationCode = hits[0].locationCode;
        locationName = hits[0].locationName;
        request.locationLabel = hits[0].label || request.locationLabel;
      }
    } catch (err) {
      warnings.push(`location: ${err && err.message ? err.message : 'place search failed'}`);
    }
  }
  const languageCode = project.languageCode || 'en';
  const call = {
    locationCode,
    languageCode,
    includeClickstream: request.clickstream,
    integrationEnv: ctx.integrationEnv,
    fetchImpl: ctx.fetchImpl,
  };
  async function labsCall(fn, args) {
    try {
      return await fn(args);
    } catch (err) {
      const msg = String(err && err.message ? err.message : '');
      if (args.locationCode && args.locationCode !== 2840 && /location/i.test(msg)) {
        warnings.push('This place is not in the keyword database, so volume uses the United States. Rankings use the place you picked.');
        return fn({ ...args, locationCode: 2840 });
      }
      throw err;
    }
  }
  const ideaArgs = request.match === 'related'
    ? { ...call, keyword: seed, limit: request.limit, depth: 2 }
    : { ...call, keywords: [seed], limit: request.limit, closelyVariants: request.match === 'close' };
  const ideaFn = request.match === 'related' ? dfs.relatedKeywordsLive : dfs.keywordIdeasLive;
  const [overviewRes, ideasRes, serpRes] = await Promise.allSettled([
    dfs.keywordOverviewLive
      ? labsCall(dfs.keywordOverviewLive.bind(dfs), { ...call, keywords: [seed] })
      : Promise.reject(new Error('keyword overview is unavailable')),
    ideaFn
      ? labsCall(ideaFn.bind(dfs), ideaArgs)
      : Promise.reject(new Error('keyword ideas are unavailable')),
    dfs.googleOrganicLive({
      ...call,
      keyword: seed,
      depth: 10,
      locationName: locationName || undefined,
    }),
  ]);

  let seedRow = null;
  if (overviewRes.status === 'fulfilled') seedRow = parseKeywordOverview(overviewRes.value);
  else warnings.push(`overview: ${overviewRes.reason && overviewRes.reason.message ? overviewRes.reason.message : 'keyword overview failed'}`);

  let ideas = [];
  let ideaCount = 0;
  if (ideasRes.status === 'fulfilled') {
    const parsed = parseKeywordIdeas(ideasRes.value, request.limit);
    ideas = parsed.ideas;
    ideaCount = parsed.total;
  } else {
    warnings.push(`ideas: ${ideasRes.reason && ideasRes.reason.message ? ideasRes.reason.message : 'keyword ideas failed'}`);
  }
  if (!ideas.length && request.match !== 'related' && dfs.relatedKeywordsLive) {
    try {
      const json = await labsCall(dfs.relatedKeywordsLive.bind(dfs), { ...call, keyword: seed, limit: request.limit, depth: 2 });
      const parsed = parseKeywordIdeas(json, request.limit);
      ideas = parsed.ideas;
      ideaCount = parsed.total || ideas.length;
    } catch (err) {
      warnings.push(`related: ${err && err.message ? err.message : 'related keywords failed'}`);
    }
  }
  if (!seedRow) {
    seedRow = ideas.find((row) => row.keyword.toLowerCase() === seed.toLowerCase()) || null;
  }
  if ((!seedRow || seedRow.searchVolume == null) && dfs.searchVolumeLive && dfs.parseSearchVolumeMap) {
    try {
      const json = await dfs.searchVolumeLive({ ...call, keywords: [seed] });
      const hit = dfs.parseSearchVolumeMap(json).get(seed.toLowerCase());
      if (hit) {
        seedRow = {
          keyword: hit.keyword || q,
          searchVolume: hit.searchVolume,
          keywordDifficulty: seedRow && seedRow.keywordDifficulty != null ? seedRow.keywordDifficulty : null,
          cpc: hit.cpc,
          competition: hit.competition,
          competitionLevel: hit.competitionLevel ? String(hit.competitionLevel).charAt(0).toUpperCase() + String(hit.competitionLevel).slice(1).toLowerCase() : (seedRow && seedRow.competitionLevel) || '',
          intent: (seedRow && seedRow.intent) || '',
          monthlySearches: (Array.isArray(hit.monthlySearches) ? hit.monthlySearches : [])
            .filter((m) => m && m.year && m.month)
            .sort((a, b) => a.year - b.year || a.month - b.month)
            .slice(-12),
        };
      }
    } catch (err) {
      warnings.push(`volume: ${err && err.message ? err.message : 'search volume failed'}`);
    }
  }
  if (!seedRow) {
    seedRow = {
      keyword: q,
      searchVolume: null,
      keywordDifficulty: null,
      cpc: null,
      competition: null,
      competitionLevel: '',
      intent: '',
      monthlySearches: [],
    };
  }
  const match = ideas.find((row) => row.keyword.toLowerCase() === seed.toLowerCase());
  if (match) {
    if (seedRow.keywordDifficulty == null) seedRow.keywordDifficulty = match.keywordDifficulty;
    if (!seedRow.intent) seedRow.intent = match.intent;
    if (seedRow.searchVolume == null) seedRow.searchVolume = match.searchVolume;
    if (seedRow.cpc == null) seedRow.cpc = match.cpc;
    if (seedRow.competition == null) seedRow.competition = match.competition;
    if (!seedRow.competitionLevel) seedRow.competitionLevel = match.competitionLevel;
  }

  let organic = [];
  if (serpRes.status === 'fulfilled') organic = parseOrganicResults(serpRes.value, 10);
  else warnings.push(`serp: ${serpRes.reason && serpRes.reason.message ? serpRes.reason.message : 'search results failed'}`);

  if (seedRow.searchVolume == null && !ideas.length && !organic.length) {
    const err = new Error(warnings[0] || 'Keyword search returned no results.');
    err.code = 'NO_RESULTS';
    throw err;
  }

  return {
    ...rememberKeyword(project, q),
    keywordLookup: {
      query: q,
      searchedAt: new Date().toISOString(),
      locationCode,
      locationName: locationName || 'United States',
      locationLabel: request.locationLabel || 'United States',
      limit: request.limit,
      match: request.match,
      clickstream: request.clickstream,
      seed: seedRow,
      ideas,
      ideaCount: ideaCount || ideas.length,
      organic,
    },
    warnings,
  };
}

async function refreshRanks(project, ctx) {
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  const tracked = (Array.isArray(project.trackedKeywords) ? project.trackedKeywords : [])
    .map((k) => String(k || '').trim())
    .filter(Boolean)
    .slice(0, MAX_RANK_KEYWORDS);
  if (!tracked.length) {
    const fromResearch = (Array.isArray(project.keywords) ? project.keywords : [])
      .slice(0, 5)
      .map((k) => k.keyword)
      .filter(Boolean);
    tracked.push(...fromResearch);
  }
  if (!tracked.length) {
    warnings.push('ranks: add keywords to track, or refresh keyword research first.');
    return { rankLatest: project.rankLatest || [], rankHistory: project.rankHistory || [], trackedKeywords: [], warnings };
  }
  const checkedAt = new Date().toISOString();
  const latest = [];
  const history = Array.isArray(project.rankHistory) ? project.rankHistory.slice(-200) : [];
  for (const keyword of tracked) {
    try {
      const json = await dfs.googleOrganicLive({
        keyword,
        locationCode: project.locationCode || 2840,
        languageCode: project.languageCode || 'en',
        depth: 20,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      const hit = parseOrganicPosition(json, project.domain);
      const row = { keyword, position: hit.position, url: hit.url, title: hit.title, found: hit.found, checkedAt };
      latest.push(row);
      history.push(row);
    } catch (err) {
      warnings.push(`rank:${keyword}: ${err && err.message ? err.message : 'SERP failed'}`);
      latest.push({ keyword, position: null, url: '', title: '', found: false, checkedAt });
    }
  }
  return {
    trackedKeywords: tracked,
    rankLatest: latest,
    rankHistory: history.slice(-240),
    warnings,
  };
}

async function refreshBacklinks(project, ctx) {
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  let summary = parseSummaryResult(null);
  let referringDomains = [];
  let anchors = [];
  try {
    const json = await dfs.backlinksSummaryLive({
      target: project.domain,
      integrationEnv: ctx.integrationEnv,
      fetchImpl: ctx.fetchImpl,
    });
    summary = parseSummaryResult(dfs.firstTaskResult(json));
  } catch (err) {
    warnings.push(`backlinks: ${err && err.message ? err.message : 'summary failed'}`);
  }
  try {
    const json = await dfs.referringDomainsLive({
      target: project.domain,
      limit: 40,
      integrationEnv: ctx.integrationEnv,
      fetchImpl: ctx.fetchImpl,
    });
    const result = dfs.firstTaskResult(json);
    referringDomains = parseReferringDomainItems(result && result.items).slice(0, 25);
  } catch (err) {
    warnings.push(`referring: ${err && err.message ? err.message : 'referring domains failed'}`);
  }
  try {
    const json = await dfs.backlinksAnchorsLive({
      target: project.domain,
      limit: 20,
      integrationEnv: ctx.integrationEnv,
      fetchImpl: ctx.fetchImpl,
    });
    const result = dfs.firstTaskResult(json);
    anchors = parseAnchorItems(result && result.items).slice(0, 15);
  } catch (err) {
    warnings.push(`anchors: ${err && err.message ? err.message : 'anchors failed'}`);
  }

  let backlinksProjectId = project.backlinksProjectId || '';
  if (ctx.persist !== false && project.workspaceId) {
    const saved = await backlinksStore.upsertProject(project.workspaceId, {
      id: backlinksProjectId || undefined,
      seedDomain: project.domain,
      syncStatus: 'ready',
      lastSyncedAt: new Date().toISOString(),
      you: { domain: project.domain, summary, referringDomains, anchors },
      summary: {
        yourBacklinks: summary.backlinks,
        yourReferringDomains: summary.referringDomains,
        yourRank: summary.rank,
      },
      warnings,
    });
    backlinksProjectId = saved.id;
  }
  return { backlinksSummary: summary, referringDomains, anchors, backlinksProjectId, warnings };
}

async function refreshCompetitors(project, ctx) {
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  let competitors = [];
  try {
    const json = await dfs.competitorsDomainLive({
      target: project.domain,
      locationCode: project.locationCode || 2840,
      languageCode: project.languageCode || 'en',
      limit: 8,
      integrationEnv: ctx.integrationEnv,
      fetchImpl: ctx.fetchImpl,
    });
    competitors = tagCompetitors(parseCompetitorDomainItems(json)).slice(0, 8);
  } catch (err) {
    warnings.push(`competitors: ${err && err.message ? err.message : 'competitors_domain failed'}`);
  }
  const rival = competitors.find((c) => c.domain && c.domain !== project.domain);
  let competitorGaps = [];
  if (rival) {
    try {
      const json = await dfs.domainIntersectionLive({
        target1: rival.domain,
        target2: project.domain,
        intersections: false,
        locationCode: project.locationCode || 2840,
        languageCode: project.languageCode || 'en',
        limit: 30,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      competitorGaps = parseIntersectionAsCompetitorRanks(json, rival.domain).slice(0, 30);
    } catch (err) {
      warnings.push(`gaps: ${err && err.message ? err.message : 'domain intersection failed'}`);
    }
  }
  return { competitors, competitorGaps, warnings };
}

async function lookupDomain(project, rawTarget, ctx) {
  const spec = parseDomainTarget(rawTarget || (project && project.domain), ctx && ctx.scope);
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const place = normalizeKeywordSearch(ctx || {});
  let locationCode = place.locationCode || 2840;
  let locationLabel = place.locationLabel || 'United States';
  const warnings = [];
  if (place.locationName && !place.locationCode) {
    try {
      const hits = await searchLocalSeoCities(place.locationName, {
        includePostal: true,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      if (hits[0] && hits[0].locationCode) {
        locationCode = hits[0].locationCode;
        locationLabel = hits[0].label || locationLabel;
      }
    } catch (err) {
      warnings.push(`location: ${err && err.message ? err.message : 'place search failed'}`);
    }
  }
  const languageCode = (project && project.languageCode) || 'en';
  const call = {
    locationCode,
    languageCode,
    integrationEnv: ctx.integrationEnv,
    fetchImpl: ctx.fetchImpl,
  };
  let metrics = { organicTraffic: null, keywordCount: null, totalCount: null };
  if ((spec.scope === 'domain' || spec.scope === 'subdomains') && dfs.domainRankOverviewLive) {
    try {
      const json = await dfs.domainRankOverviewLive({
        ...call,
        target: spec.domain,
        includeSubdomains: spec.includeSubdomains,
      });
      metrics = readOrganicMetrics(json);
    } catch (err) {
      warnings.push(`overview: ${err && err.message ? err.message : 'domain overview failed'}`);
    }
  }

  let keywords = [];
  let rankedMetrics = { organicTraffic: null, keywordCount: null, totalCount: null };
  try {
    const json = await dfs.rankedKeywordsLive({
      ...call,
      target: spec.rankedTarget,
      limit: 20,
      filters: spec.keywordFilter,
    });
    keywords = parseRankedKeywordRows(json, 20);
    rankedMetrics = readOrganicMetrics(json);
  } catch (err) {
    warnings.push(`keywords: ${err && err.message ? err.message : 'ranked keywords failed'}`);
  }
  if (metrics.organicTraffic == null && rankedMetrics.organicTraffic != null && spec.scope !== 'domain' && spec.scope !== 'subdomains') {
    metrics.organicTraffic = rankedMetrics.organicTraffic;
  }
  if (metrics.keywordCount == null) {
    metrics.keywordCount = rankedMetrics.totalCount || rankedMetrics.keywordCount || keywords.length || null;
  }
  if (metrics.organicTraffic == null && keywords.length) {
    metrics.organicTraffic = keywords.reduce((sum, row) => sum + (Number(row.traffic) || 0), 0);
  }

  let pages = [];
  if (dfs.relevantPagesLive) {
    try {
      const json = await dfs.relevantPagesLive({
        ...call,
        target: spec.domain,
        limit: 8,
        filters: spec.pageFilter,
      });
      pages = parseRelevantPageRows(json, 8);
    } catch (err) {
      warnings.push(`pages: ${err && err.message ? err.message : 'top pages failed'}`);
    }
  }

  let competitors = [];
  try {
    const json = await dfs.competitorsDomainLive({
      ...call,
      target: spec.domain,
      limit: 8,
    });
    competitors = tagCompetitors(parseCompetitorDomainItems(json))
      .filter((row) => row.domain && row.domain !== spec.domain)
      .slice(0, 8);
  } catch (err) {
    warnings.push(`competitors: ${err && err.message ? err.message : 'competitors failed'}`);
  }

  if (metrics.organicTraffic == null && !keywords.length && !pages.length && !competitors.length) {
    const err = new Error(warnings[0] || 'Domain lookup returned no results.');
    err.code = 'NO_RESULTS';
    throw err;
  }

  const searchedAt = new Date().toISOString();
  const domainOverview = {
    target: spec.target,
    domain: spec.domain,
    scope: spec.scope,
    scopeLabel: spec.scopeLabel,
    locationName: locationLabel,
    locationCode,
    searchedAt,
    organicTraffic: metrics.organicTraffic,
    keywordCount: metrics.keywordCount,
    keywords,
    pages,
    competitors,
  };
  const history = [
    { target: spec.target, scope: spec.scope, locationName: locationLabel, searchedAt },
    ...(Array.isArray(project && project.domainSearchHistory) ? project.domainSearchHistory : []).filter(
      (row) => String(row && row.target || '').toLowerCase() !== spec.target.toLowerCase() || row.scope !== spec.scope
    ),
  ].slice(0, 8);
  return { domainOverview, domainSearchHistory: history, warnings };
}

async function refreshAudit(project, ctx) {
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  const pages = [];
  for (const url of auditUrls(project)) {
    try {
      const json = await dfs.onPageInstantPages({
        url,
        integrationEnv: ctx.integrationEnv,
        fetchImpl: ctx.fetchImpl,
      });
      const page = parseOnPageResponse(json);
      if (page) pages.push(page);
      else warnings.push(`audit: ${url}: empty on-page result`);
    } catch (err) {
      warnings.push(`audit: ${url}: ${err && err.message ? err.message : 'instant pages failed'}`);
    }
  }
  return {
    audit: {
      score: averageScore(pages),
      pages,
      checkedAt: new Date().toISOString(),
    },
    warnings,
  };
}

async function researchPromptKeyword(project, keyword, ctx) {
  const word = String(keyword || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  if (!word) {
    const err = new Error('Enter a keyword.');
    err.code = 'NO_KEYWORD';
    throw err;
  }
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const warnings = [];
  const json = await dfs.googleOrganicLive({
    keyword: word,
    locationCode: project.locationCode || 2840,
    languageCode: project.languageCode || 'en',
    depth: 20,
    integrationEnv: ctx.integrationEnv,
    fetchImpl: ctx.fetchImpl,
  });
  const questions = parsePeopleAlsoAsk(json).map((row) => ({ ...row, keyword: word }));
  if (!questions.length) warnings.push(`prompts: no People Also Ask questions for “${word}”.`);
  const byKeyword = {
    ...(project.promptResearchByKeyword && typeof project.promptResearchByKeyword === 'object'
      ? project.promptResearchByKeyword
      : {}),
  };
  byKeyword[word.toLowerCase()] = {
    keyword: word,
    questions,
    researchedAt: new Date().toISOString(),
  };
  const keys = Object.keys(byKeyword);
  if (keys.length > 20) {
    keys.slice(0, keys.length - 20).forEach((key) => {
      if (key !== word.toLowerCase()) delete byKeyword[key];
    });
  }
  return {
    promptResearch: questions,
    promptResearchKeyword: word,
    promptResearchByKeyword: byKeyword,
    promptKeywords: rememberPromptKeyword(project, word),
    warnings,
  };
}

async function refreshPromptResearch(project, ctx) {
  const board = promptKeywordBoard(project);
  const seed =
    board.keywords[0] ||
    board.topics[0] ||
    (Array.isArray(project.keywords) && project.keywords[0] && project.keywords[0].keyword) ||
    project.domain;
  if (!seed) {
    return {
      promptResearch: project.promptResearch || [],
      warnings: ['prompts: add a keyword before researching questions.'],
    };
  }
  try {
    return await researchPromptKeyword(project, seed, ctx);
  } catch (err) {
    if (err && err.code === 'NO_KEYWORD') {
      return { promptResearch: project.promptResearch || [], warnings: ['prompts: add a keyword before researching questions.'] };
    }
    return {
      promptResearch: project.promptResearch || [],
      warnings: [`prompts: ${err && err.message ? err.message : 'question research failed'}`],
    };
  }
}

async function refreshVisibility(project, ctx) {
  const warnings = [];
  try {
    const result = await aiVisibilityScan(project, ctx);
    return { aiVisibility: result.aiVisibility, warnings: (result.warnings || []).concat(warnings) };
  } catch (err) {
    warnings.push(`visibility: ${err && err.message ? err.message : 'AI visibility failed'}`);
    return { aiVisibility: project.aiVisibility || null, warnings };
  }
}

async function aiVisibilityScan(project, ctx) {
  const result = await aiVisibility.runAiVisibilityScan(
    {
      website: project.pageUrl || `https://${project.domain}`,
      title: project.domain,
      company: project.domain,
    },
    { integrationEnv: ctx.integrationEnv, fetchImpl: ctx.fetchImpl }
  );
  const snap = result.snapshot || {};
  return {
    aiVisibility: {
      score: snap.score != null ? snap.score : null,
      source: result.source || '',
      market: snap.market || '',
      promptCount: snap.promptCount || 0,
      engines: Array.isArray(snap.engines)
        ? snap.engines.slice(0, 6).map((e) => ({
            label: e.label,
            pct: e.pct,
            cited: e.cited != null ? e.cited : null,
            total: e.total != null ? e.total : null,
          }))
        : [],
      competitors: Array.isArray(snap.competitors)
        ? snap.competitors.slice(0, 6).map((c) => ({
            name: c.name || '',
            aiSov: c.aiSov != null ? c.aiSov : null,
            isYou: !!c.isYou,
          }))
        : [],
      nextSteps: Array.isArray(snap.nextSteps)
        ? snap.nextSteps.slice(0, 5).map((s) => ({ title: s.title || '', why: s.why || '' }))
        : [],
      checkedAt: new Date().toISOString(),
    },
    warnings: (result.warnings || []).slice(0, 8),
  };
}

async function explorePrompt(project, prompt, ctx) {
  const text = String(prompt || '').trim();
  if (!text) {
    const err = new Error('Enter a prompt to explore.');
    err.code = 'NO_PROMPT';
    throw err;
  }
  const dfs = requireDfs(ctx.dfs, ctx.integrationEnv);
  const json = await dfs.llmResponseLive({
    prompt: text,
    webSearch: true,
    countryCode: 'US',
    integrationEnv: ctx.integrationEnv,
    fetchImpl: ctx.fetchImpl,
  });
  const parsed = parseLlmAnswer(json);
  if (!parsed.answer) {
    const err = new Error(parsed.taskMessage || 'ChatGPT returned an empty answer. Try the prompt again.');
    err.code = 'LLM_EMPTY';
    throw err;
  }
  const hit = brandInAnswer(parsed, project.domain);
  const row = {
    prompt: text.slice(0, 500),
    model: parsed.model || 'gpt-4.1-mini',
    answer: parsed.answer,
    citations: parsed.citations,
    mentioned: hit.mentioned,
    cited: hit.cited,
    checkedAt: new Date().toISOString(),
  };
  return {
    promptExplorer: [row].concat(Array.isArray(project.promptExplorer) ? project.promptExplorer : []).slice(0, 20),
    warnings: [],
  };
}

async function refreshGsc(project, ctx) {
  const gsc = require('./directorySeoGsc');
  const warnings = [];
  const stored = project.gsc && typeof project.gsc === 'object' ? project.gsc : null;
  if (!stored || !stored.refreshToken) {
    warnings.push('gsc: connect Search Console before syncing.');
    return { gscReport: project.gscReport || null, gsc: stored, warnings };
  }
  if (!gsc.googleConfigured()) {
    warnings.push('gsc: Google OAuth client is not configured on this server.');
    return { gscReport: project.gscReport || null, gsc: stored, warnings };
  }
  let accessToken = stored.accessToken;
  let nextGsc = { ...stored };
  const fresh = stored.expiresAt && Number(stored.expiresAt) > Date.now() + 120000;
  if (!fresh || !accessToken) {
    const refreshed = await gsc.refreshAccessToken({
      refreshToken: stored.refreshToken,
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      fetchImpl: ctx.fetchImpl,
    });
    accessToken = refreshed.accessToken;
    nextGsc = {
      ...nextGsc,
      accessToken,
      refreshToken: refreshed.refreshToken || stored.refreshToken,
      expiresAt: refreshed.expiresAt,
    };
  }
  const siteUrl = nextGsc.siteUrl;
  if (!siteUrl) {
    warnings.push('gsc: pick a Search Console property.');
    return { gsc: nextGsc, gscReport: project.gscReport || null, warnings };
  }
  const report = await gsc.fetchReport({
    accessToken,
    siteUrl,
    fetchImpl: ctx.fetchImpl,
  });
  return { gsc: nextGsc, gscReport: report, warnings };
}

const RUNNERS = {
  keywords: refreshKeywords,
  ranks: refreshRanks,
  backlinks: refreshBacklinks,
  competitors: refreshCompetitors,
  audit: refreshAudit,
  visibility: refreshVisibility,
  prompts: refreshPromptResearch,
  gsc: refreshGsc,
};

async function refreshSection(project, section, ctx) {
  const name = String(section || '').trim();
  const run = RUNNERS[name];
  if (!run) {
    const err = new Error(`Unknown section "${name}".`);
    err.code = 'BAD_SECTION';
    throw err;
  }
  const patch = await run(project, ctx || {});
  const warnings = (patch.warnings || []).slice(0, 40);
  return {
    ...project,
    ...patch,
    warnings,
    syncStatus: 'ready',
    lastSyncedAt: new Date().toISOString(),
    reportAt: new Date().toISOString(),
  };
}

module.exports = {
  SECTIONS,
  MAX_RANK_KEYWORDS,
  mergeKeywords,
  auditUrls,
  refreshKeywords,
  searchKeyword,
  refreshRanks,
  refreshBacklinks,
  refreshCompetitors,
  lookupDomain,
  refreshAudit,
  refreshVisibility,
  refreshPromptResearch,
  researchPromptKeyword,
  explorePrompt,
  refreshGsc,
  refreshSection,
};
