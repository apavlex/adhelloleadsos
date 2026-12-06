/**
 * SEO Q&A Pages — dashboard inbox to import, answer, publish website questions.
 */
const express = require('express');
const router = express.Router();
const dbService = require('../services/database');
const seoQaStore = require('../services/seoQaStore');
const seoQaImport = require('../services/seoQaImport');
const { buildSeoQaPagePrompt, targetFromPageUrl, defaultQaPageUrl } = require('../services/seoQaPagePrompt');
const { wantsJsonResponse } = require('../lib/httpRequest');
const { isSqliteBusyError } = require('../lib/isSqliteBusyError');
const withWorkspace = require('../middleware/withWorkspace');

function baseUrlFromReq(req) {
  const proto = req.get('x-forwarded-proto') || req.protocol || 'http';
  const host = req.get('x-forwarded-host') || req.get('host') || 'localhost';
  return `${proto}://${host}`.replace(/\/$/, '');
}

/**
 * HTML first paint: true empty shell (no ensurePublicToken / question walk).
 * Cards + KPIs hydrate from /inbox.json.
 */
const INBOX_JSON_LIMIT = 20;
const INBOX_HYDRATE_LIMIT = 20;

function slimQuestionForInbox(q) {
  if (!q || typeof q !== 'object') return q;
  const question = q.question != null ? String(q.question) : '';
  const answer = q.answer != null ? String(q.answer) : '';
  const context = q.context != null ? String(q.context) : '';
  return {
    id: q.id,
    status: q.status,
    published: !!q.published,
    category: q.category || 'General',
    author: q.author || 'Visitor',
    question: question.length > 500 ? question.slice(0, 500) : question,
    context: context.length > 400 ? context.slice(0, 400) : context,
    answer: answer.length > 2000 ? answer.slice(0, 2000) : answer,
    answerDetail: q.answerDetail ? String(q.answerDetail).slice(0, 500) : '',
    answerBy: q.answerBy || '',
  };
}

function shellSettingsFromWorkspace(ws) {
  const raw = ws && ws.seoQa && typeof ws.seoQa === 'object' ? ws.seoQa : null;
  const settings = (raw && raw.settings && typeof raw.settings === 'object') ? { ...raw.settings } : {};
  const intake = ws && ws.salesIntake && typeof ws.salesIntake === 'object' ? ws.salesIntake : {};
  const seedName = String(intake.businessName || (ws && ws.name) || '').trim();
  if (!Array.isArray(settings.categories) || !settings.categories.length) {
    settings.categories = ['General'];
  }
  settings.businessName = String(settings.businessName || '').trim() || seedName;
  if (!String(settings.pageUrl || '').trim()) {
    settings.pageUrl = defaultQaPageUrl(ws);
  }
  return settings;
}

function connectionUrls(origin, token) {
  const key = String(token || '').trim();
  if (!key) return { feedUrl: '', submitUrl: '' };
  const base = `${origin}/api/public/seo-qa/${encodeURIComponent(key)}`;
  return { feedUrl: `${base}/feed.json`, submitUrl: `${base}/questions` };
}

async function pageLocals(req, { inboxLimit = null, shell = false, failFast = false } = {}) {
  const ws =
    req.workspace ||
    (await dbService.getWorkspace(req.workspaceId, { failFast })) ||
    { id: req.workspaceId };
  const focusQuestionId = String(req.query.q || '').trim();
  const origin = baseUrlFromReq(req);

  if (shell) {
    // Paint immediately — no ensurePublicToken write, no question clone/sort.
    const settings = shellSettingsFromWorkspace(ws);
    const token = settings.publicToken;
    return {
      title: 'Q&A Pages',
      activePage: 'seo-qa',
      settings,
      questions: [],
      questionsTotal: 0,
      inboxTruncated: false,
      summary: { total: 0, open: 0, answered: 0, published: 0, hidden: 0 },
      ...connectionUrls(origin, token),
      focusQuestionId,
      workspaceName: (ws && ws.name) || 'Your workspace',
      inboxPending: true,
    };
  }

  // Reuse req.workspace + skip full normalize on read (writes still normalize).
  // Never ensurePublicToken on inbox hydrate — that rewrote the workspace and stalled
  // inbox.json under Directory scrape. Mint only via /connection.json or Save settings.
  // failFast: inbox.json must not sit on busy_timeout while Directory scrape holds the writer.
  const bundle = await seoQaStore.load(req.workspaceId, {
    workspace: ws,
    normalize: false,
    failFast,
  });
  const intake = ws.salesIntake && typeof ws.salesIntake === 'object' ? ws.salesIntake : {};
  const seedName = String(intake.businessName || ws.name || '').trim();
  const settings = {
    ...bundle.settings,
    businessName: String(bundle.settings.businessName || '').trim() || seedName,
  };
  if (!String(settings.pageUrl || '').trim()) settings.pageUrl = defaultQaPageUrl(ws);
  const summary = seoQaStore.inboxSummary(bundle);
  const token = settings.publicToken;
  const urls = connectionUrls(origin, token);
  const feedUrl = urls.feedUrl;
  const submitUrl = urls.submitUrl;
  let questions = [];
  let questionsTotal = summary.total;
  let inboxTruncated = false;
  if (inboxLimit === 0) {
    questions = [];
    inboxTruncated = summary.total > 0;
  } else {
    const allQuestions = seoQaStore.listQuestions(bundle);
    questionsTotal = allQuestions.length;
    questions = allQuestions;
    if (inboxLimit != null && Number.isFinite(inboxLimit) && allQuestions.length > inboxLimit) {
      questions = allQuestions.slice(0, inboxLimit);
      if (focusQuestionId && inboxLimit > 0) {
        const focused = allQuestions.find((q) => q && q.id === focusQuestionId);
        if (focused && !questions.some((q) => q.id === focusQuestionId)) {
          questions = [focused, ...questions].slice(0, inboxLimit);
        }
      }
      inboxTruncated = true;
    }
  }
  return {
    title: 'Q&A Pages',
    activePage: 'seo-qa',
    settings,
    questions,
    questionsTotal,
    inboxTruncated,
    summary,
    feedUrl,
    submitUrl,
    focusQuestionId,
    workspaceName: (ws && ws.name) || 'Your workspace',
    inboxPending: false,
  };
}

router.get('/', async (req, res, next) => {
  try {
    // Shell-first always: paint chrome from req.workspace, hydrate from /inbox.json.
    // Prefer-SSR still raced SQLite with Directory repair / session saves and left
    // Loading… stuck even when the store was fine.
    const locals = await pageLocals(req, { shell: true });
    locals.inboxHydrate = true;
    locals.inboxHydrateLimit = INBOX_HYDRATE_LIMIT;
    locals.pageBuilderPrompt = promptForSettings(locals);
    locals.pageBuilderPromptUrl = '/seo-qa/page-prompt.txt';
    res.render('seo_qa', locals);
  } catch (e) {
    next(e);
  }
});

function promptForSettings(locals) {
  const settings = (locals && locals.settings) || {};
  const target = targetFromPageUrl(settings.pageUrl);
  return buildSeoQaPagePrompt({
    siteUrl: target.siteUrl,
    pagePath: target.pagePath,
    businessName: settings.businessName || (locals && locals.workspaceName) || 'Your Business',
    pageTitle: settings.pageTitle || 'Questions & Answers',
    categories: settings.categories,
    feedUrl: locals && locals.feedUrl,
    submitUrl: locals && locals.submitUrl,
  });
}

router.get('/page-prompt.txt', async (req, res, next) => {
  try {
    const locals = await pageLocals(req, { shell: true });
    res.type('text/plain').send(promptForSettings(locals));
  } catch (e) {
    next(e);
  }
});

router.get('/connection.json', async (req, res, next) => {
  try {
    const cached = req.workspace && typeof req.workspace === 'object' ? req.workspace : null;
    const cachedToken =
      cached &&
      cached.seoQa &&
      cached.seoQa.settings &&
      String(cached.seoQa.settings.publicToken || '').trim();
    // Prefer a live token already on the request — no SQLite write.
    let ws = cached;
    let minted = null;
    if (cachedToken) {
      minted = await seoQaStore.load(req.workspaceId, {
        workspace: cached,
        normalize: false,
        failFast: true,
      });
    } else {
      // Warm cache may omit the token. Fresh failFast read before minting.
      ws =
        (await dbService.getWorkspace(req.workspaceId, { failFast: true })) ||
        cached ||
        { id: req.workspaceId };
      minted = await seoQaStore.ensurePublicToken(req.workspaceId, {
        workspace: ws,
        failFast: true,
      });
      if (minted && minted.workspace) {
        withWorkspace.invalidateWorkspaceDocCache(req.workspaceId);
        withWorkspace.primeWorkspaceDocCache(req.workspaceId, minted.workspace);
      }
    }
    const token = minted.settings && minted.settings.publicToken;
    if (!token) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Connection URLs are still creating — retrying…',
      });
    }
    const urls = connectionUrls(baseUrlFromReq(req), token);
    const pageUrl = defaultQaPageUrl({ ...(ws || {}), seoQa: minted });
    return res.json({ success: true, ...urls, pageUrl, publicToken: token });
  } catch (e) {
    if (isSqliteBusyError(e)) {
      return res.status(503).json({ success: false, pending: true, error: 'Connection URLs are busy — retrying…' });
    }
    next(e);
  }
});

router.get('/inbox.json', async (req, res, next) => {
  try {
    // Q&A lives on the workspace doc — failFast so a contended Directory scrape
    // returns pending (client retries) instead of hanging until abort.
    const limitRaw = req.query && req.query.limit != null ? Number(req.query.limit) : INBOX_JSON_LIMIT;
    const limit = Number.isFinite(limitRaw) ? Math.min(500, Math.max(1, Math.floor(limitRaw))) : INBOX_JSON_LIMIT;
    const locals = await pageLocals(req, { inboxLimit: limit, failFast: true });
    res.json({
      success: true,
      settings: locals.settings,
      summary: locals.summary,
      questions: (locals.questions || []).map(slimQuestionForInbox),
      questionsTotal: locals.questionsTotal,
      inboxTruncated: locals.inboxTruncated,
      feedUrl: locals.feedUrl,
      submitUrl: locals.submitUrl,
    });
  } catch (e) {
    if (isSqliteBusyError(e)) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Inbox temporarily busy — retrying…',
      });
    }
    next(e);
  }
});

router.post('/settings', async (req, res, next) => {
  try {
    const body = req.body || {};
    const bundle = await seoQaStore.load(req.workspaceId);
    const categories = String(body.categories || '')
      .split(/\n|,/)
      .map((c) => c.trim())
      .filter(Boolean);
    const rotate = body.rotate_token === '1' || body.rotate_token === true || body.rotate_token === 'true';
    const saved = await seoQaStore.save(req.workspaceId, {
      settings: {
        ...bundle.settings,
        pageUrl: body.pageUrl != null ? body.pageUrl : bundle.settings.pageUrl,
        pageTitle: body.pageTitle != null ? body.pageTitle : bundle.settings.pageTitle,
        businessName: body.businessName != null ? body.businessName : bundle.settings.businessName,
        categories: categories.length ? categories : bundle.settings.categories,
        notifyOnSubmit:
          body.notifyOnSubmit === undefined
            ? bundle.settings.notifyOnSubmit !== false
            : body.notifyOnSubmit === '1' ||
              body.notifyOnSubmit === true ||
              body.notifyOnSubmit === 'true' ||
              body.notifyOnSubmit === 'on',
        publicToken: rotate ? seoQaStore.newPublicToken() : bundle.settings.publicToken || seoQaStore.newPublicToken(),
      },
      questions: bundle.questions,
    });
    if (saved && saved.workspace) {
      withWorkspace.invalidateWorkspaceDocCache(req.workspaceId);
      withWorkspace.primeWorkspaceDocCache(req.workspaceId, saved.workspace);
    }
    const urls = connectionUrls(baseUrlFromReq(req), saved.settings && saved.settings.publicToken);
    if (wantsJsonResponse(req)) {
      return res.json({ success: true, settings: saved.settings, ...urls });
    }
    return res.redirect('/seo-qa?ok=saved');
  } catch (e) {
    next(e);
  }
});

router.post('/import', async (req, res, next) => {
  const body = req.body || {};
  const pageUrl = String(body.pageUrl || body.url || '').trim();
  try {
    const result = await seoQaImport.importFromUrl(req.workspaceId, pageUrl, {
      publishImported: body.publish !== '0' && body.publish !== false,
    });
    const bundle = await seoQaStore.load(req.workspaceId);
    if (bundle && bundle.workspace) {
      withWorkspace.invalidateWorkspaceDocCache(req.workspaceId);
      withWorkspace.primeWorkspaceDocCache(req.workspaceId, bundle.workspace);
    }
    const urls = connectionUrls(baseUrlFromReq(req), bundle.settings && bundle.settings.publicToken);
    if (wantsJsonResponse(req)) return res.json({ success: true, ...result, ...urls });
    const note = result.warning ? `&note=${encodeURIComponent(result.warning)}` : '';
    return res.redirect(
      `/seo-qa?ok=imported&added=${result.added}&updated=${result.updated}${note}`
    );
  } catch (e) {
    if (e && e.pageUrlSaved && wantsJsonResponse(req)) {
      let urls = { feedUrl: '', submitUrl: '' };
      try {
        const bundle = await seoQaStore.load(req.workspaceId);
        if (bundle && bundle.workspace) {
          withWorkspace.invalidateWorkspaceDocCache(req.workspaceId);
          withWorkspace.primeWorkspaceDocCache(req.workspaceId, bundle.workspace);
        }
        urls = connectionUrls(baseUrlFromReq(req), bundle.settings && bundle.settings.publicToken);
      } catch (_) {
        /* ignore */
      }
      return res.json({
        success: true,
        saved: true,
        imported: 0,
        added: 0,
        updated: 0,
        pageUrl,
        warning: `Page URL saved. ${e.message || 'The page could not be read.'}`,
        ...urls,
      });
    }
    if (wantsJsonResponse(req)) {
      return res.status(400).json({ success: false, error: e.message || 'Import failed' });
    }
    return res.redirect(`/seo-qa?err=${encodeURIComponent(e.message || 'Import failed')}`);
  }
});

router.post('/questions', async (req, res, next) => {
  try {
    const body = req.body || {};
    const row = await seoQaStore.upsertQuestion(req.workspaceId, {
      id: body.id,
      question: body.question,
      context: body.context,
      category: body.category,
      author: body.author || 'Team',
      answer: body.answer,
      answerDetail: body.answerDetail,
      answerBy: body.answerBy,
      status: body.answer ? 'answered' : 'open',
      published: body.published === true || body.published === '1' || body.published === 'on',
      source: 'manual',
    });
    if (wantsJsonResponse(req)) return res.json({ success: true, question: row });
    return res.redirect(`/seo-qa?q=${encodeURIComponent(row.id)}&ok=created`);
  } catch (e) {
    if (wantsJsonResponse(req)) {
      return res.status(400).json({ success: false, error: e.message || 'Save failed' });
    }
    next(e);
  }
});

router.post('/questions/:id/answer', async (req, res, next) => {
  try {
    const body = req.body || {};
    const ws = req.workspace || {};
    const row = await seoQaStore.answerQuestion(req.workspaceId, req.params.id, {
      answer: body.answer,
      answerDetail: body.answerDetail,
      answerBy: body.answerBy || (ws.salesIntake && ws.salesIntake.businessName) || ws.name,
      publish: body.publish === undefined ? true : body.publish === true || body.publish === '1' || body.publish === 'on',
    });
    if (wantsJsonResponse(req)) return res.json({ success: true, question: row });
    return res.redirect(`/seo-qa?q=${encodeURIComponent(row.id)}&ok=answered`);
  } catch (e) {
    if (wantsJsonResponse(req)) {
      const status = e.code === 'NOT_FOUND' ? 404 : 400;
      return res.status(status).json({ success: false, error: e.message || 'Answer failed' });
    }
    next(e);
  }
});

router.post('/questions/:id/publish', async (req, res, next) => {
  try {
    const body = req.body || {};
    const published =
      body.published === undefined
        ? true
        : body.published === true || body.published === '1' || body.published === 'on';
    const row = await seoQaStore.setPublished(req.workspaceId, req.params.id, published);
    if (wantsJsonResponse(req)) return res.json({ success: true, question: row });
    return res.redirect(`/seo-qa?q=${encodeURIComponent(row.id)}&ok=publish`);
  } catch (e) {
    if (wantsJsonResponse(req)) {
      const status = e.code === 'NOT_FOUND' ? 404 : 400;
      return res.status(status).json({ success: false, error: e.message || 'Publish failed' });
    }
    next(e);
  }
});

router.post('/questions/:id/hide', async (req, res, next) => {
  try {
    const row = await seoQaStore.hideQuestion(req.workspaceId, req.params.id);
    if (wantsJsonResponse(req)) return res.json({ success: true, question: row });
    return res.redirect('/seo-qa?ok=hidden');
  } catch (e) {
    if (wantsJsonResponse(req)) {
      const status = e.code === 'NOT_FOUND' ? 404 : 400;
      return res.status(status).json({ success: false, error: e.message || 'Hide failed' });
    }
    next(e);
  }
});

module.exports = router;
