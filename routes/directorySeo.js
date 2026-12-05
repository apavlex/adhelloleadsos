/**
 * Directory SEO studio — OpenSEO-style research on the workspace directory.
 * DataForSEO calls go through services/dataForSeoClient.js only.
 */

const express = require('express');
const crypto = require('crypto');
const dataForSeo = require('../services/dataForSeoClient');
const workspaceIntegrations = require('../services/workspaceIntegrations');
const directoryStore = require('../services/directoryStore');
const directorySeoStore = require('../services/directorySeoStore');
const directorySeoSync = require('../services/directorySeoSync');
const directorySeoGsc = require('../services/directorySeoGsc');
const localSeoStore = require('../services/localSeoStore');
const { publicGrid, PRESET_LIST } = require('../services/localSeoGrid');
const {
  buildSeoLinks,
  buildLeadHooks,
  buildReport,
  cleanPromptTerms,
  applyPromptTrack,
  promptKeywordBoard,
  questionsForPromptKeyword,
} = require('../services/directorySeoParse');
const { getPublicBaseUrl } = require('../lib/publicBaseUrl');

const router = express.Router();
const gscCallback = express.Router();

const TABS = [
  'overview', 'keywords', 'ranks', 'backlinks', 'competitors', 'audit',
  'console', 'visibility', 'prompts', 'links', 'report',
  'explorer', 'tracking', 'saved', 'agent', 'settings', 'local',
];
const TAB_ALIASES = {
  dashboard: 'overview',
  domain: 'competitors',
  gsc: 'console',
  context: 'links',
};

function hostFrom(raw) {
  return dataForSeo.hostFromWebsite(raw);
}

function safeTab(raw) {
  const requested = String(raw || 'overview');
  const tab = TAB_ALIASES[requested] || requested;
  return TABS.includes(tab) ? tab : 'overview';
}

function gscErrorMessage(code) {
  const key = String(code || '');
  const messages = {
    'google-oauth': 'Google OAuth is not configured on this server.',
    'gsc-state': 'Search Console connection expired. Start it again from this page.',
    'gsc-denied': 'Google did not grant Search Console access.',
    'gsc-missing': 'Directory SEO project was not found.',
    gsc: 'Search Console connection failed.',
  };
  return messages[key] || null;
}

function callbackUrl(req) {
  return `${getPublicBaseUrl(req)}/auth/google/gsc/callback`;
}

async function localSeoSummary(workspaceId) {
  const empty = { businessName: '', city: '', state: '', keywords: [], ranks: [], hasBusiness: false };
  try {
    const bundle = await localSeoStore.load(workspaceId);
    const saved = bundle.profile && typeof bundle.profile === 'object' ? bundle.profile : {};
    const profile = localSeoStore.resolveBusinessProfile(bundle.workspace, saved);
    const ranks = bundle.research && Array.isArray(bundle.research.keywordRanks) ? bundle.research.keywordRanks : [];
    return {
      businessName: profile.businessName || '',
      city: profile.city || '',
      state: profile.state || '',
      keywords: Array.isArray(profile.keywords) ? profile.keywords : [],
      hasBusiness: !!(String(saved.businessName || '').trim() && String(saved.city || '').trim()),
      ranks: ranks.slice(0, 8).map((row) => ({
        keyword: row && row.keyword ? String(row.keyword) : '',
        mapsRank: row && row.mapsRank != null ? row.mapsRank : null,
        localPackRank: row && row.localPackRank != null ? row.localPackRank : null,
      })),
      grid: publicGrid(bundle.grid),
    };
  } catch (err) {
    return empty;
  }
}

async function directoryContext(workspaceId) {
  const bundle = await directoryStore.load(workspaceId);
  const listings = directoryStore.listListings(bundle);
  return {
    settings: bundle.settings || {},
    listings,
    publishedCount: listings.filter((r) => r.published).length,
  };
}

async function renderPage(req, res, project, flashError) {
  const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
  const projects = await directorySeoStore.listProjects(req.workspaceId);
  const directory = await directoryContext(req.workspaceId);
  const publicProject = directorySeoStore.toPublic(project);
  const seoLinks = buildSeoLinks({ settings: directory.settings, listings: directory.listings });
  const leadHooks = buildLeadHooks({
    listings: directory.listings,
    keywords: publicProject && publicProject.keywords,
  });
  res.render('directory_seo', {
    title: publicProject ? `${publicProject.domain} · Directory SEO` : 'Directory SEO',
    activePage: 'directory-seo',
    dfsReady: dataForSeo.isConfigured(integrationEnv),
    googleAuthReady: directorySeoGsc.googleConfigured(),
    projects,
    project: publicProject,
    directory: {
      pageUrl: directory.settings.pageUrl || '',
      pathPrefix: directory.settings.pathPrefix || '/directory',
      pageTitle: directory.settings.pageTitle || '',
      businessName: directory.settings.businessName || '',
      listingCount: directory.listings.length,
      publishedCount: directory.publishedCount,
    },
    seoLinks,
    leadHooks,
    report: buildReport(publicProject, { seoLinks, leadHooks }),
    localSeo: await localSeoSummary(req.workspaceId),
    localGridPresets: PRESET_LIST,
    tab: safeTab(req.query.tab),
    promptQuery: String(req.query.q || '').replace(/\s+/g, ' ').trim().slice(0, 100),
    promptKeywordBoard,
    questionsForPromptKeyword,
    flashError: flashError || gscErrorMessage(req.query.error),
    flashOk: req.query.ok ? String(req.query.ok) : '',
  });
}

async function projectForWorkspace(workspaceId) {
  const projects = await directorySeoStore.listProjects(workspaceId);
  if (projects[0]) return directorySeoStore.getProject(workspaceId, projects[0].id);
  const directory = await directoryContext(workspaceId);
  const domain = hostFrom(directory.settings.pageUrl || '');
  if (!domain) return null;
  return directorySeoStore.upsertProject(workspaceId, {
    domain,
    pageUrl: String(directory.settings.pageUrl || `https://${domain}`).trim(),
    locationCode: 2840,
    languageCode: 'en',
    syncStatus: 'new',
  });
}

router.get('/', async (req, res, next) => {
  try {
    await renderPage(req, res, await projectForWorkspace(req.workspaceId), null);
  } catch (err) {
    next(err);
  }
});

router.get('/:id', async (req, res, next) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).render('error', { message: 'Directory SEO project not found.', activePage: 'directory-seo' });
    await renderPage(req, res, project, null);
  } catch (err) {
    next(err);
  }
});

router.post('/projects', express.json(), async (req, res) => {
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const directory = await directoryContext(req.workspaceId);
    const domain = hostFrom(body.domain || body.pageUrl || directory.settings.pageUrl || '');
    if (!domain) {
      return res.status(400).json({
        success: false,
        error: 'Enter the directory domain, or set the live directory URL on Directory first.',
      });
    }
    const existing = (await directorySeoStore.listProjects(req.workspaceId))
      .find((row) => String(row && row.domain || '').toLowerCase() === domain.toLowerCase());
    if (existing) {
      return res.json({
        success: true,
        project: existing,
        url: `/directory-seo/${encodeURIComponent(existing.id)}`,
      });
    }
    const project = await directorySeoStore.upsertProject(req.workspaceId, {
      domain,
      pageUrl: String(body.pageUrl || (hostFrom(directory.settings.pageUrl || '') === domain ? directory.settings.pageUrl : '') || `https://${domain}`).trim(),
      locationCode: Number(body.locationCode) || 2840,
      languageCode: String(body.languageCode || 'en').slice(0, 8),
      trackedKeywords: String(body.trackedKeywords || '')
        .split(/[\n,]/)
        .map((k) => k.trim())
        .filter(Boolean)
        .slice(0, 20),
      syncStatus: 'new',
    });
    return res.json({
      success: true,
      project: directorySeoStore.toPublic(project),
      url: `/directory-seo/${encodeURIComponent(project.id)}`,
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Create failed' });
  }
});

router.post('/:id/domain-overview', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const patch = await directorySeoSync.lookupDomain(project, body.target || body.domain, {
      integrationEnv,
      scope: body.scope,
      locationCode: body.locationCode,
      locationName: body.locationName,
      locationLabel: body.locationLabel,
    });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      ...patch,
      gsc: project.gsc,
      syncStatus: 'ready',
      lastSyncedAt: new Date().toISOString(),
    });
    return res.json({
      success: true,
      warnings: saved.warnings || [],
      project: directorySeoStore.toPublic(saved),
    });
  } catch (err) {
    const status = err && (err.code === 'DATAFORSEO_NOT_CONFIGURED' || err.code === 'NO_DOMAIN' || err.code === 'NO_PATH' || err.code === 'NO_RESULTS') ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Domain lookup failed',
      code: err && err.code,
    });
  }
});

router.post('/:id/keyword-search', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const patch = await directorySeoSync.searchKeyword(project, body.q || body.keyword, {
      integrationEnv,
      locationCode: body.locationCode,
      locationName: body.locationName,
      locationLabel: body.locationLabel,
      limit: body.limit,
      match: body.match,
      clickstream: body.clickstream,
    });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      ...patch,
      gsc: project.gsc,
      syncStatus: 'ready',
      lastSyncedAt: new Date().toISOString(),
    });
    return res.json({
      success: true,
      warnings: saved.warnings || [],
      project: directorySeoStore.toPublic(saved),
    });
  } catch (err) {
    const status = err && (err.code === 'DATAFORSEO_NOT_CONFIGURED' || err.code === 'NO_KEYWORD' || err.code === 'NO_RESULTS') ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Keyword search failed',
      code: err && err.code,
    });
  }
});

router.post('/:id/prompt-research', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const patch = await directorySeoSync.researchPromptKeyword(project, body.q || body.keyword, {
      integrationEnv,
      persist: false,
    });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      ...patch,
      gsc: project.gsc,
      syncStatus: 'ready',
      lastSyncedAt: new Date().toISOString(),
    });
    const keyword = saved.promptResearchKeyword || '';
    return res.json({
      success: true,
      keyword,
      warnings: saved.warnings || [],
      url: `/directory-seo/${encodeURIComponent(saved.id)}?tab=prompts&q=${encodeURIComponent(keyword)}`,
      project: directorySeoStore.toPublic(saved),
    });
  } catch (err) {
    const status = err && (err.code === 'DATAFORSEO_NOT_CONFIGURED' || err.code === 'NO_KEYWORD') ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Prompt research failed',
      code: err && err.code,
    });
  }
});

router.post('/:id/prompt-keywords', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      promptKeywords: cleanPromptTerms(body.keywords != null ? body.keywords : body.promptKeywords, 20),
      gsc: project.gsc,
    });
    return res.json({ success: true, project: directorySeoStore.toPublic(saved) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Save failed' });
  }
});

router.post('/:id/prompt-track', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const patch = applyPromptTrack(project, {
      topic: body.topic,
      keyword: body.keyword,
      prompts: body.prompts,
    });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      ...patch,
      gsc: project.gsc,
    });
    return res.json({ success: true, project: directorySeoStore.toPublic(saved) });
  } catch (err) {
    const status = err && err.code === 'NO_PROMPT' ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Could not track those questions',
      code: err && err.code,
    });
  }
});

router.post('/:id/keywords', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const trackedKeywords = String(body.trackedKeywords || body.keywords || '')
      .split(/[\n,]/)
      .map((k) => k.trim())
      .filter(Boolean)
      .slice(0, 20);
    const patch = {
      ...project,
      trackedKeywords,
      gsc: project.gsc,
    };
    if (body.auditUrls != null) {
      patch.auditUrls = String(body.auditUrls)
        .split(/[\n]/)
        .map((k) => k.trim())
        .filter((u) => /^https?:\/\//i.test(u))
        .slice(0, 3);
    }
    const saved = await directorySeoStore.upsertProject(req.workspaceId, patch);
    return res.json({ success: true, project: directorySeoStore.toPublic(saved) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Save failed' });
  }
});

router.post('/:id/links', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const bundle = await directoryStore.load(req.workspaceId);
    const pageUrl = String(body.pageUrl != null ? body.pageUrl : bundle.settings.pageUrl || '').trim();
    const pathPrefix = String(body.pathPrefix || bundle.settings.pathPrefix || '/directory').trim() || '/directory';
    await directoryStore.save(req.workspaceId, {
      settings: { ...bundle.settings, pageUrl, pathPrefix },
    });
    const domain = hostFrom(pageUrl) || project.domain;
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      domain,
      pageUrl,
      gsc: project.gsc,
    });
    return res.json({ success: true, project: directorySeoStore.toPublic(saved), pageUrl, pathPrefix });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Link save failed' });
  }
});

router.post('/:id/explore', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const prompt = String((req.body && (req.body.prompt || req.body.question)) || '').trim();
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const patch = await directorySeoSync.explorePrompt(project, prompt, { integrationEnv, persist: false });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      ...patch,
      gsc: project.gsc,
      syncStatus: 'ready',
      lastSyncedAt: new Date().toISOString(),
      reportAt: new Date().toISOString(),
    });
    return res.json({
      success: true,
      warnings: saved.warnings || [],
      project: directorySeoStore.toPublic(saved),
    });
  } catch (err) {
    const status = err && (err.code === 'DATAFORSEO_NOT_CONFIGURED' || err.code === 'NO_PROMPT' || err.code === 'LLM_EMPTY') ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Prompt Explorer failed',
      code: err && err.code,
    });
  }
});

router.post('/:id/refresh', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const section = String(body.section || '').trim();
    if (!directorySeoSync.SECTIONS.includes(section)) {
      return res.status(400).json({
        success: false,
        error: `Section must be one of: ${directorySeoSync.SECTIONS.join(', ')}.`,
      });
    }
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const directory = await directoryContext(req.workspaceId);
    const listingUrls = buildSeoLinks({ settings: directory.settings, listings: directory.listings })
      .filter((l) => l.kind === 'listing' && /^https?:\/\//i.test(l.publicUrl))
      .map((l) => l.publicUrl)
      .slice(0, 2);
    const updated = await directorySeoSync.refreshSection(
      { ...project, auditUrls: listingUrls.length ? listingUrls : project.auditUrls },
      section,
      { integrationEnv, persist: true }
    );
    const saved = await directorySeoStore.upsertProject(req.workspaceId, updated);
    return res.json({
      success: true,
      section,
      warnings: saved.warnings || [],
      project: directorySeoStore.toPublic(saved),
    });
  } catch (err) {
    const status = err && (err.code === 'DATAFORSEO_NOT_CONFIGURED' || err.code === 'BAD_SECTION') ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: err && err.message ? err.message : 'Refresh failed',
      code: err && err.code,
    });
  }
});

router.post('/:id/gsc/site', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project || !project.gsc) return res.status(400).json({ success: false, error: 'Connect Search Console first.' });
    const siteUrl = String((req.body && req.body.siteUrl) || '').trim();
    if (!siteUrl) return res.status(400).json({ success: false, error: 'Choose a Search Console property.' });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      gsc: { ...project.gsc, siteUrl },
    });
    return res.json({ success: true, project: directorySeoStore.toPublic(saved) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Save failed' });
  }
});

router.post('/:id/gsc/disconnect', express.json(), async (req, res) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).json({ success: false, error: 'Project not found.' });
    const saved = await directorySeoStore.upsertProject(req.workspaceId, {
      ...project,
      gsc: null,
      gscReport: null,
    });
    return res.json({ success: true, project: directorySeoStore.toPublic(saved) });
  } catch (err) {
    return res.status(500).json({ success: false, error: err && err.message ? err.message : 'Disconnect failed' });
  }
});

router.get('/:id/gsc/start', (req, res) => {
  if (!directorySeoGsc.googleConfigured()) {
    return res.redirect(`/directory-seo/${encodeURIComponent(req.params.id)}?tab=console&error=google-oauth`);
  }
  const nonce = crypto.randomBytes(16).toString('hex');
  if (req.session) {
    req.session.directorySeoGsc = {
      nonce,
      workspaceId: req.workspaceId,
      projectId: String(req.params.id),
    };
  }
  const url = directorySeoGsc.buildAuthUrl({
    clientId: process.env.GOOGLE_CLIENT_ID,
    redirectUri: callbackUrl(req),
    state: nonce,
  });
  return res.redirect(url);
});

router.get('/:id/export.csv', async (req, res, next) => {
  try {
    const project = await directorySeoStore.getProject(req.workspaceId, req.params.id);
    if (!project) return res.status(404).send('Not found');
    const section = String(req.query.section || 'keywords');
    const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
    let header = [];
    let rows = [];
    if (section === 'ranks') {
      header = ['keyword', 'position', 'url', 'checked_at'];
      rows = (project.rankLatest || []).map((r) => [r.keyword, r.position, r.url, r.checkedAt]);
    } else if (section === 'gsc') {
      header = ['query', 'clicks', 'impressions', 'ctr', 'position'];
      rows = ((project.gscReport && project.gscReport.queries) || []).map((r) => [r.key, r.clicks, r.impressions, r.ctr, r.position]);
    } else if (section === 'audit') {
      header = ['url', 'score', 'title', 'issues'];
      rows = ((project.audit && project.audit.pages) || []).map((r) => [
        r.url,
        r.score,
        r.title,
        (r.issues || []).map((i) => i.label).join('; '),
      ]);
    } else {
      header = ['keyword', 'volume', 'position', 'difficulty', 'url', 'source'];
      rows = (project.keywords || []).map((r) => [r.keyword, r.searchVolume, r.position, r.keywordDifficulty, r.url, r.source]);
    }
    const csv = [header.join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="directory-seo-${section}.csv"`);
    return res.send(csv);
  } catch (err) {
    return next(err);
  }
});

gscCallback.get('/callback', async (req, res) => {
  const pending = req.session && req.session.directorySeoGsc;
  const fail = (projectId, code) => {
    const id = projectId || (pending && pending.projectId) || '';
    if (!id) return res.redirect('/directory-seo?error=gsc');
    return res.redirect(`/directory-seo/${encodeURIComponent(id)}?tab=console&error=${encodeURIComponent(code)}`);
  };
  try {
    if (!pending || !req.query.state || req.query.state !== pending.nonce) return fail('', 'gsc-state');
    if (req.query.error) return fail(pending.projectId, 'gsc-denied');
    const tokens = await directorySeoGsc.exchangeCode({
      code: req.query.code,
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      redirectUri: callbackUrl(req),
    });
    const project = await directorySeoStore.getProject(pending.workspaceId, pending.projectId);
    if (!project) return fail(pending.projectId, 'gsc-missing');
    let sites = [];
    try {
      sites = await directorySeoGsc.listSites(tokens.accessToken);
    } catch (err) {
      sites = [];
    }
    const picked = directorySeoGsc.pickSite(sites, project.domain);
    await directorySeoStore.upsertProject(pending.workspaceId, {
      ...project,
      gsc: {
        accessToken: tokens.accessToken,
        refreshToken: tokens.refreshToken || (project.gsc && project.gsc.refreshToken) || '',
        expiresAt: tokens.expiresAt,
        email: '',
        siteUrl: picked ? picked.siteUrl : '',
        sites,
        connectedAt: new Date().toISOString(),
      },
    });
    if (req.session) delete req.session.directorySeoGsc;
    return res.redirect(`/directory-seo/${encodeURIComponent(project.id)}?tab=console&ok=gsc`);
  } catch (err) {
    return fail(pending && pending.projectId, 'gsc');
  }
});

module.exports = router;
module.exports.gscCallback = gscCallback;
module.exports.safeTab = safeTab;
module.exports.projectForWorkspace = projectForWorkspace;
