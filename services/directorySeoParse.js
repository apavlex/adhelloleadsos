/**
 * Pure helpers for the directory SEO studio.
 * Workflow shape follows OpenSEO (MIT, https://github.com/every-app/open-seo):
 * keyword research, rank tracking, backlinks, competitors, site audit,
 * Search Console, and a report. This file does not call DataForSEO.
 */

const { originFromPageUrl } = require('./directoryPagePrompt');
const { isDirectoryOrPlatformDomain } = require('./backlinksParse');

const PROBLEM_CHECKS = {
  no_title: 'Missing title',
  no_description: 'Missing meta description',
  no_h1_tag: 'Missing H1',
  title_too_long: 'Title is too long',
  title_too_short: 'Title is too short',
  no_favicon: 'Missing favicon',
  high_loading_time: 'Slow page load',
  is_4xx_code: 'Page returns a 4xx',
  is_5xx_code: 'Page returns a 5xx',
  is_broken: 'Broken page',
  no_image_alt: 'Images missing alt text',
  low_content_rate: 'Thin content',
  no_doctype: 'Missing doctype',
  is_redirect: 'URL redirects',
  duplicate_meta_tags: 'Duplicate meta tags',
};

const PASS_CHECKS = {
  is_https: 'Page is not HTTPS',
  canonical: 'Missing canonical',
  seo_friendly_url: 'URL is not SEO-friendly',
};

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function joinPublicUrl(origin, pathPrefix, slug) {
  const base = String(origin || '').replace(/\/$/, '');
  if (!base) return '';
  const prefix = String(pathPrefix || '/directory').trim() || '/directory';
  const path = prefix.startsWith('/') ? prefix : `/${prefix}`;
  const root = `${base}${path}`.replace(/\/$/, '');
  if (!slug) return root;
  return `${root}/${encodeURIComponent(String(slug))}`;
}

function buildSeoLinks({ settings, listings } = {}) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const origin = originFromPageUrl(s.pageUrl);
  const prefix = s.pathPrefix || '/directory';
  const rows = Array.isArray(listings) ? listings : [];
  const links = [];
  const home = joinPublicUrl(origin, prefix, '');
  links.push({
    kind: 'home',
    name: s.pageTitle || s.businessName || 'Directory',
    publicUrl: home,
    title: s.pageTitle || 'Local Business Directory',
    listingId: '',
    leadKey: '',
  });
  for (const row of rows) {
    if (!row || row.published !== true) continue;
    links.push({
      kind: 'listing',
      listingId: row.id || '',
      leadKey: row.leadKey || '',
      name: row.name || 'Listing',
      publicUrl: joinPublicUrl(origin, prefix, row.slug || ''),
      title: [row.name, row.city, row.category].filter(Boolean).join(' · '),
    });
  }
  return links;
}

function buildLeadHooks({ listings, keywords } = {}) {
  const rows = Array.isArray(listings) ? listings : [];
  const hooks = [];
  for (const row of rows.filter((r) => r && r.published !== true).slice(0, 8)) {
    hooks.push({
      kind: 'publish',
      listingId: row.id || '',
      leadKey: row.leadKey || '',
      name: row.name || 'Listing',
      reason: 'Unpublished directory page cannot earn rankings.',
      href: '/directory',
    });
  }
  for (const row of rows.filter((r) => r && r.published === true && !r.website).slice(0, 6)) {
    hooks.push({
      kind: 'update',
      listingId: row.id || '',
      leadKey: row.leadKey || '',
      name: row.name || 'Listing',
      reason: 'Published listing has no website URL to cite or audit.',
      href: '/directory',
    });
  }
  const kws = Array.isArray(keywords) ? keywords : [];
  for (const kw of kws.slice(0, 4)) {
    const phrase = String(kw.keyword || kw || '').trim();
    if (!phrase) continue;
    hooks.push({
      kind: 'find',
      listingId: '',
      leadKey: '',
      name: phrase,
      reason: 'Find businesses for this keyword and add them to the directory.',
      href: `/leads/find?q=${encodeURIComponent(phrase)}`,
    });
  }
  if (rows.some((r) => r && r.leadKey)) {
    hooks.push({
      kind: 'outreach',
      listingId: '',
      leadKey: '',
      name: 'Directory leads',
      reason: 'Listings tied to pipeline leads can be contacted from Outreach.',
      href: '/outreach',
    });
  }
  return hooks;
}

function issuesFromChecks(checks) {
  const src = checks && typeof checks === 'object' ? checks : {};
  const issues = [];
  for (const [code, label] of Object.entries(PROBLEM_CHECKS)) {
    if (src[code] === true) issues.push({ code, label });
  }
  for (const [code, label] of Object.entries(PASS_CHECKS)) {
    if (src[code] === false) issues.push({ code, label });
  }
  return issues;
}

function parseOnPageItem(item) {
  const row = item && typeof item === 'object' ? item : {};
  const meta = row.meta && typeof row.meta === 'object' ? row.meta : {};
  const score = num(row.onpage_score);
  return {
    url: String(row.url || '').slice(0, 500),
    statusCode: num(row.status_code),
    score: score == null ? null : Math.round(score),
    title: String(meta.title || '').slice(0, 300),
    description: String(meta.description || '').slice(0, 500),
    issues: issuesFromChecks(row.checks),
  };
}

function parseOnPageResponse(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const task of tasks) {
    const results = Array.isArray(task.result) ? task.result : [];
    for (const result of results) {
      const items = Array.isArray(result.items) ? result.items : [];
      if (items.length) return parseOnPageItem(items[0]);
      if (result.url || result.onpage_score != null) return parseOnPageItem(result);
    }
  }
  return null;
}

function averageScore(pages) {
  const scores = (Array.isArray(pages) ? pages : [])
    .map((p) => num(p && p.score))
    .filter((n) => n != null);
  if (!scores.length) return null;
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}

/**
 * Position of target host in an organic SERP payload.
 * Non-organic items (ads, maps, people also ask) are skipped.
 */
function parseOrganicPosition(apiJson, domain) {
  const host = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0];
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const task of tasks) {
    const results = Array.isArray(task.result) ? task.result : [];
    for (const result of results) {
      const items = Array.isArray(result.items) ? result.items : [];
      let organicIndex = 0;
      for (const item of items) {
        const type = String(item.type || 'organic');
        if (type !== 'organic') continue;
        organicIndex += 1;
        const itemHost = String(item.domain || item.url || '')
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .replace(/^www\./, '')
          .split('/')[0];
        const hit =
          itemHost &&
          host &&
          (itemHost === host || itemHost.endsWith(`.${host}`) || host.endsWith(`.${itemHost}`));
        if (!hit) continue;
        const position = num(item.rank_group) || organicIndex;
        return {
          position: Math.round(position),
          url: String(item.url || '').slice(0, 500),
          title: String(item.title || '').slice(0, 300),
          found: true,
        };
      }
    }
  }
  return { position: null, url: '', title: '', found: false };
}

function cleanPromptTerms(value, max) {
  const raw = Array.isArray(value) ? value : String(value || '').split(/[\n,]/);
  const out = [];
  const seen = new Set();
  const cap = max || 20;
  for (const item of raw) {
    const text = String(item || '').replace(/\s+/g, ' ').trim().slice(0, 100);
    if (!text) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= cap) break;
  }
  return out;
}

/** Left column is saved research keywords. Right column is topics you track. */
function promptKeywordBoard(project) {
  const topics = cleanPromptTerms(project && project.promptTopics, 20);
  const topicKeys = new Set(topics.map((topic) => topic.toLowerCase()));
  const explicit = cleanPromptTerms(project && project.promptKeywords, 20);
  const fromResearch = Array.isArray(project && project.keywords)
    ? project.keywords.map((row) => (row && typeof row === 'object' ? row.keyword : row))
    : [];
  const source = explicit.length
    ? explicit
    : cleanPromptTerms([].concat((project && project.trackedKeywords) || [], fromResearch), 20);
  return {
    keywords: source.filter((word) => !topicKeys.has(word.toLowerCase())),
    topics,
  };
}

function questionsForPromptKeyword(project, keyword) {
  const key = String(keyword || '').trim().toLowerCase();
  const map = project && project.promptResearchByKeyword;
  if (map && typeof map === 'object' && map[key] && Array.isArray(map[key].questions)) {
    return map[key].questions;
  }
  if (key && String((project && project.promptResearchKeyword) || '').trim().toLowerCase() === key) {
    return Array.isArray(project && project.promptResearch) ? project.promptResearch : [];
  }
  return [];
}

function rememberPromptKeyword(project, keyword) {
  const word = String(keyword || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const board = promptKeywordBoard(project);
  const explicit = cleanPromptTerms(project && project.promptKeywords, 20);
  const base = explicit.length ? explicit : board.keywords;
  return cleanPromptTerms([word].concat(base), 20);
}

function applyPromptTrack(project, input) {
  const src = input && typeof input === 'object' ? input : {};
  const name = String(src.topic || src.keyword || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  const questions = cleanPromptTerms(src.prompts, 20);
  if (!name || !questions.length) {
    const err = new Error('Choose a topic and at least one question.');
    err.code = 'NO_PROMPT';
    throw err;
  }
  const topics = cleanPromptTerms([name].concat((project && project.promptTopics) || []), 20);
  const existing = Array.isArray(project && project.promptTracked) ? project.promptTracked : [];
  const seen = new Set(
    existing.map((row) => `${String(row.topic || '').toLowerCase()}|${String(row.question || '').toLowerCase()}`)
  );
  const added = [];
  const keyword = String(src.keyword || '').replace(/\s+/g, ' ').trim().slice(0, 100);
  for (const question of questions) {
    const id = `${name.toLowerCase()}|${question.toLowerCase()}`;
    if (seen.has(id)) continue;
    seen.add(id);
    added.push({
      question,
      topic: name,
      keyword,
      trackedAt: new Date().toISOString(),
    });
  }
  return {
    promptTopics: topics,
    promptTracked: added.concat(existing).slice(0, 100),
  };
}

function parsePeopleAlsoAsk(apiJson) {
  const questions = [];
  const seen = new Set();
  function add(raw) {
    const question = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 300);
    if (!question || question.length < 8) return;
    const key = question.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    questions.push({ question, source: 'people_also_ask' });
  }
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  for (const task of tasks) {
    const results = Array.isArray(task.result) ? task.result : [];
    for (const result of results) {
      const items = Array.isArray(result.items) ? result.items : [];
      for (const item of items) {
        if (String(item.type || '') !== 'people_also_ask') continue;
        const elements = Array.isArray(item.items) ? item.items : [];
        for (const el of elements) add(el.title || el.question);
      }
    }
  }
  return questions.slice(0, 12);
}

function parseLlmAnswer(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  const texts = [];
  const citations = [];
  const seenUrl = new Set();
  let model = '';
  let taskMessage = '';
  function addCitation(url, title) {
    const href = String(url || '').trim();
    if (!/^https?:\/\//i.test(href) || seenUrl.has(href)) return;
    seenUrl.add(href);
    citations.push({ url: href.slice(0, 500), title: String(title || '').slice(0, 200) });
  }
  function visit(node, depth, inAnnotation) {
    if (node == null || depth > 12) return;
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, depth + 1, inAnnotation));
      return;
    }
    if (typeof node !== 'object') return;
    if (!model && node.model_name) model = String(node.model_name).slice(0, 80);
    if (!taskMessage && Number(node.status_code) >= 40000 && node.status_message) {
      taskMessage = String(node.status_message).slice(0, 300);
    }
    if (!inAnnotation && typeof node.text === 'string' && node.text.trim()) texts.push(node.text.trim());
    addCitation(node.url || node.link, node.title);
    if (Array.isArray(node.annotations)) node.annotations.forEach((child) => visit(child, depth + 1, true));
    if (Array.isArray(node.search_results)) {
      node.search_results.forEach((row) => addCitation(row && row.url, row && row.title));
    }
    Object.entries(node).forEach(([key, child]) => {
      if (key === 'annotations' || key === 'search_results' || key === 'text') return;
      visit(child, depth + 1, inAnnotation);
    });
  }
  for (const task of tasks) visit(task, 0, false);
  const answer = texts.sort((a, b) => b.length - a.length)[0] || '';
  return {
    model,
    answer: answer.slice(0, 4000),
    citations: citations.slice(0, 12),
    taskMessage,
  };
}

function brandInAnswer({ answer, citations }, domain) {
  const host = String(domain || '')
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/^www\./, '')
    .split('/')[0];
  const text = String(answer || '').toLowerCase();
  const mentioned = !!(host && text.includes(host));
  const cited = !!(host && (citations || []).some((c) => String(c.url || '').toLowerCase().includes(host)));
  return { mentioned, cited };
}

function tagCompetitors(rows) {
  return (Array.isArray(rows) ? rows : []).map((row) => ({
    ...row,
    platform: isDirectoryOrPlatformDomain(row && row.domain),
  }));
}

function buildReport(project, extras) {
  const p = project && typeof project === 'object' ? project : {};
  const extra = extras && typeof extras === 'object' ? extras : {};
  const audit = p.audit && typeof p.audit === 'object' ? p.audit : {};
  const backlinks = p.backlinksSummary && typeof p.backlinksSummary === 'object' ? p.backlinksSummary : {};
  const gsc = p.gscReport && typeof p.gscReport === 'object' ? p.gscReport : {};
  const visibility = p.aiVisibility && typeof p.aiVisibility === 'object' ? p.aiVisibility : {};
  const ranks = Array.isArray(p.rankLatest) ? p.rankLatest : [];
  const ranked = ranks.filter((r) => r && r.position != null).length;
  return {
    domain: p.domain || '',
    generatedAt: p.reportAt || p.updatedAt || null,
    sections: [
      {
        id: 'audit',
        title: 'Site audit',
        score: audit.score != null ? audit.score : null,
        detail: Array.isArray(audit.pages) ? `${audit.pages.length} page${audit.pages.length === 1 ? '' : 's'}` : 'Not run',
      },
      {
        id: 'keywords',
        title: 'Keywords',
        count: Array.isArray(p.keywords) ? p.keywords.length : 0,
        detail: `${Array.isArray(p.trackedKeywords) ? p.trackedKeywords.length : 0} tracked`,
      },
      {
        id: 'ranks',
        title: 'Rank tracking',
        count: ranks.length,
        detail: ranked ? `${ranked} of ${ranks.length} found in the top results` : 'Not run',
      },
      {
        id: 'backlinks',
        title: 'Backlinks',
        count: backlinks.backlinks || 0,
        detail: `${backlinks.referringDomains || 0} referring domains`,
      },
      {
        id: 'competitors',
        title: 'Competitors',
        count: Array.isArray(p.competitors) ? p.competitors.length : 0,
        detail: `${Array.isArray(p.competitorGaps) ? p.competitorGaps.length : 0} keyword gaps`,
      },
      {
        id: 'console',
        title: 'Search Console',
        connected: !!(p.gsc && p.gsc.connected),
        detail:
          gsc.totals && gsc.totals.clicks != null
            ? `${gsc.totals.clicks} clicks · ${gsc.totals.impressions || 0} impressions`
            : 'Not synced',
      },
      {
        id: 'visibility',
        title: 'AI visibility',
        score: visibility.score != null ? visibility.score : null,
        detail: visibility.source || 'Not run',
      },
      {
        id: 'prompts',
        title: 'Prompt Explorer',
        count: Array.isArray(p.promptExplorer) ? p.promptExplorer.length : 0,
        detail: `${Array.isArray(p.promptResearch) ? p.promptResearch.length : 0} researched questions`,
      },
      {
        id: 'links',
        title: 'Directory links',
        count: Array.isArray(extra.seoLinks) ? extra.seoLinks.length : 0,
        detail: 'Index and listing URLs',
      },
      {
        id: 'leads',
        title: 'Leads and outreach',
        count: Array.isArray(extra.leadHooks) ? extra.leadHooks.length : 0,
        detail: 'Publish, update, find, or contact',
      },
    ],
  };
}

function summarizeGscRows(rows) {
  const list = Array.isArray(rows) ? rows : [];
  let clicks = 0;
  let impressions = 0;
  for (const row of list) {
    clicks += Number(row.clicks) || 0;
    impressions += Number(row.impressions) || 0;
  }
  return {
    clicks: Math.round(clicks),
    impressions: Math.round(impressions),
    ctr: impressions ? Math.round((clicks / impressions) * 1000) / 1000 : 0,
  };
}

function titleCaseWord(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function keywordMetric(item) {
  const src = item && typeof item === 'object'
    ? (item.keyword_data && typeof item.keyword_data === 'object' ? item.keyword_data : item)
    : {};
  const info = src.keyword_info && typeof src.keyword_info === 'object' ? src.keyword_info : {};
  const props = src.keyword_properties && typeof src.keyword_properties === 'object' ? src.keyword_properties : {};
  const intentInfo = (src.search_intent_info && typeof src.search_intent_info === 'object' ? src.search_intent_info : null)
    || (item && item.search_intent_info && typeof item.search_intent_info === 'object' ? item.search_intent_info : {});
  const keyword = String(src.keyword || (item && item.keyword) || '').trim();
  const monthly = Array.isArray(info.monthly_searches) ? info.monthly_searches : [];
  const months = monthly
    .map((m) => ({
      year: num(m && m.year),
      month: num(m && m.month),
      searchVolume: Math.max(0, Math.round(num(m && m.search_volume) || 0)),
    }))
    .filter((m) => m.year && m.month)
    .sort((a, b) => a.year - b.year || a.month - b.month)
    .slice(-12);
  const volume = num(info.search_volume);
  const difficulty = num(props.keyword_difficulty);
  return {
    keyword,
    searchVolume: volume == null ? null : Math.max(0, Math.round(volume)),
    keywordDifficulty: difficulty == null ? null : Math.round(difficulty),
    cpc: num(info.cpc),
    competition: num(info.competition),
    competitionLevel: titleCaseWord(info.competition_level),
    intent: titleCaseWord(intentInfo.main_intent),
    monthlySearches: months,
  };
}

function labsResultItems(apiJson) {
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  const items = [];
  let total = 0;
  for (const task of tasks) {
    for (const result of Array.isArray(task.result) ? task.result : []) {
      const count = num(result.total_count);
      if (count != null && count > total) total = count;
      if (Array.isArray(result.items)) items.push(...result.items);
      else if (result.keyword || result.keyword_info || result.keyword_data) items.push(result);
    }
  }
  return { items, total };
}

function parseKeywordOverview(apiJson) {
  const { items } = labsResultItems(apiJson);
  const row = keywordMetric(items[0] || null);
  return row.keyword ? row : null;
}

function parseKeywordIdeas(apiJson, limit = 50) {
  const cap = Math.min(100, Math.max(1, Number(limit) || 50));
  const { items, total } = labsResultItems(apiJson);
  const ideas = [];
  const seen = new Set();
  for (const item of items) {
    const row = keywordMetric(item);
    const key = row.keyword.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    ideas.push(row);
    if (ideas.length >= cap) break;
  }
  return { ideas, total: total || ideas.length };
}

function parseOrganicResults(apiJson, limit = 10) {
  const cap = Math.min(20, Math.max(1, Number(limit) || 10));
  const tasks = Array.isArray(apiJson && apiJson.tasks) ? apiJson.tasks : [];
  const out = [];
  for (const task of tasks) {
    for (const result of Array.isArray(task.result) ? task.result : []) {
      for (const item of Array.isArray(result.items) ? result.items : []) {
        if (String(item.type || '') !== 'organic') continue;
        const url = String(item.url || '').slice(0, 500);
        let domain = String(item.domain || '').trim().toLowerCase().replace(/^www\./, '');
        if (!domain && url) {
          try {
            domain = new URL(url).hostname.replace(/^www\./, '');
          } catch (err) {
            domain = '';
          }
        }
        out.push({
          position: out.length + 1,
          title: String(item.title || domain || url).slice(0, 180),
          url,
          domain,
        });
        if (out.length >= cap) return out;
      }
    }
  }
  return out;
}

function mapGscRows(rows) {
  return (Array.isArray(rows) ? rows : []).slice(0, 25).map((row) => ({
    key: Array.isArray(row.keys) ? String(row.keys[0] || '') : '',
    clicks: Math.round(Number(row.clicks) || 0),
    impressions: Math.round(Number(row.impressions) || 0),
    ctr: num(row.ctr),
    position: num(row.position) == null ? null : Math.round(num(row.position) * 10) / 10,
  }));
}

module.exports = {
  PROBLEM_CHECKS,
  joinPublicUrl,
  buildSeoLinks,
  buildLeadHooks,
  issuesFromChecks,
  parseOnPageItem,
  parseOnPageResponse,
  averageScore,
  parseOrganicPosition,
  cleanPromptTerms,
  promptKeywordBoard,
  questionsForPromptKeyword,
  rememberPromptKeyword,
  applyPromptTrack,
  parsePeopleAlsoAsk,
  parseLlmAnswer,
  brandInAnswer,
  tagCompetitors,
  buildReport,
  summarizeGscRows,
  mapGscRows,
  parseKeywordOverview,
  parseKeywordIdeas,
  parseOrganicResults,
};
