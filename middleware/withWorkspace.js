const dbService = require('../services/database');
const workspaceService = require('../services/workspaceService');
const teamActivity = require('../services/teamActivity');
const workspaceBootstrap = require('../services/workspaceBootstrap');
const workspaceScriptBootstrap = require('../services/workspaceScriptBootstrap');
const { wantsJsonResponse } = require('../lib/httpRequest');
const { isSqliteBusyError } = require('../lib/isSqliteBusyError');
const { getGoogleMapsApiKey } = require('../services/googleMapsKey');
const { isAgencySalesWorkspace } = require('../services/leadPanelWorkspace');
const { getQuickLogClientPayload } = require('../services/quickLogConfig');
const { resolveScriptSignOffProfile } = require('../services/scriptPlaceholders');
const { resolveAccentTextColor } = require('../lib/workspaceAccent');
const { normalizeCustomMenuLinks } = require('../services/customMenuLinks');
const { viewDateFormatters } = require('../services/workspaceTimezone');
const whiteLabel = require('../services/whiteLabel');
const publicDemo = require('../services/publicDemo');
const trials = require('../services/trials');
const tregSearchMode = require('../services/tregSearchMode');
const tregClient = require('../services/tregClient');
const workspaceIntegrations = require('../services/workspaceIntegrations');

function attachSearchEngine(res, ws) {
  try {
    const demo = !!(ws && ws.isDemo);
    const ownKey = String(workspaceIntegrations.decryptedFromWorkspace(ws).tregToken || '').trim();
    res.locals.searchEngine = demo ? 'default' : tregSearchMode.getMode(ws && ws.id);
    res.locals.searchEngineReady = !demo && (tregClient.isConfigured() || Boolean(ownKey));
  } catch (_) {
    res.locals.searchEngine = 'default';
    res.locals.searchEngineReady = false;
  }
}

function attachWorkspaceQuickLog(res, ws) {
  const agencySales = isAgencySalesWorkspace(ws);
  res.locals.isAgencySalesWorkspace = agencySales;
  res.locals.quickLogClient = getQuickLogClientPayload({ agencySales });
}

/** In-process cache for sidebar workspace switcher (avoids N getWorkspace calls per nav). */
const SWITCHER_TTL_MS = 60_000;
const _switcherCache = new Map();
const _switcherInflight = new Map();

function switcherCacheKey(email) {
  return String(email || '')
    .trim()
    .toLowerCase();
}

async function buildSwitcherSummaries(email) {
  const canManageDemo = await publicDemo.canManage(email);
  const allIds = await workspaceBootstrap.collectWorkspaceIdsForEmail(email);
  const summaries = [];
  // Sequential + yield — never Promise.all N sync kvGet/JSON.parse blasts that freeze hydrate.
  for (let i = 0; i < allIds.length; i++) {
    if (i > 0) await new Promise((r) => setImmediate(r));
    let w = null;
    try {
      w = await dbService.getWorkspace(allIds[i]);
    } catch (_) {
      w = null;
    }
    if (!w || w.archivedAt) continue;
    const trialBadge = trials.switcherBadge(w);
    summaries.push({
      id: w.id,
      name: w.name || 'Workspace',
      slug: w.slug || '',
      accentColor: w.accentColor || '#CA8A04',
      isDemo: !!w.isDemo,
      trialState: trialBadge ? trialBadge.state : '',
      trialDaysLeft: trialBadge ? trialBadge.daysLeft : 0,
      trialLabel: trialBadge ? trialBadge.label : '',
    });
  }
  return { summaries, canManageDemo };
}

function warmSwitcherCache(email) {
  const sk = switcherCacheKey(email);
  if (!sk) return Promise.resolve(null);
  if (_switcherInflight.has(sk)) return _switcherInflight.get(sk);
  const p = buildSwitcherSummaries(email)
    .then((built) => {
      _switcherCache.set(sk, { at: Date.now(), summaries: built.summaries, canManageDemo: built.canManageDemo });
      return built;
    })
    .catch(() => null)
    .finally(() => {
      _switcherInflight.delete(sk);
    });
  _switcherInflight.set(sk, p);
  return p;
}

function countSwitcherInflight() {
  return _switcherInflight.size;
}

/** Reviews / Q&A / Directory HTML — hydrate needs SQLite; skip background switcher warm. */
function isLightInboxHop(originalUrl) {
  const u = String(originalUrl || '');
  return (
    /\/(business-reviews|seo-qa|directory-seo|directory|local-seo|backlinks|seo-gap|engagement)(?:\/|$|\?)/.test(u) ||
    /\/prospecting(?:\/|$|\?).*[?&]tab=folders(?:&|$)/.test(u) ||
    /\/prospecting\/folders-inbox\.json/.test(u) ||
    /\/prospecting\/folder-counts\.json/.test(u)
  );
}

/** Process-local script-seed kick — never dirty the session just to remember a kick. */
const _scriptSeedKicked = new Set();
const SCRIPT_SEED_KICK_TTL_MS = 10 * 60 * 1000;
const _workspaceDocCache = new Map();
const WORKSPACE_DOC_TTL_MS = 15_000;

async function getWorkspaceCached(wid, opts = {}) {
  const id = String(wid || '');
  if (!id) return null;
  const hit = _workspaceDocCache.get(id);
  if (hit && Date.now() - hit.at < WORKSPACE_DOC_TTL_MS) return hit.ws;
  // Reviews/Q&A/Directory HTML: prefer any in-memory workspace over waiting on a
  // sync Directory scrape writer (single-connection better-sqlite3 blocks the loop).
  if (opts && opts.preferCache && hit && hit.ws) return hit.ws;
  try {
    const ws = await dbService.getWorkspace(id, opts);
    if (ws) _workspaceDocCache.set(id, { at: Date.now(), ws });
    return ws;
  } catch (e) {
    // Prefer a slightly stale workspace over failing the Reviews/Q&A HTML shell.
    if (opts && (opts.failFast || opts.preferCache) && isSqliteBusyError(e) && hit && hit.ws) {
      return hit.ws;
    }
    throw e;
  }
}

function invalidateWorkspaceDocCache(wid) {
  if (wid) _workspaceDocCache.delete(String(wid));
}

/** After a known-good workspace write, warm the cache so Reviews/Q&A hydrate
 *  can preferCache instead of re-reading under follow-on lead KV writes. */
function primeWorkspaceDocCache(wid, ws) {
  const id = String(wid || (ws && ws.id) || '');
  if (!id || !ws || typeof ws !== 'object') return;
  _workspaceDocCache.set(id, { at: Date.now(), ws });
}

function readSwitcherCache(email, activeWorkspaceId, liveDemo) {
  const sk = switcherCacheKey(email);
  const hit = sk && _switcherCache.get(sk);
  if (!hit || Date.now() - hit.at >= SWITCHER_TTL_MS) {
    return { summaries: [], canManageDemo: false, hit: false };
  }
  let summaries = hit.summaries;
  const canManageDemo = hit.canManageDemo;
  if (!canManageDemo && !liveDemo) {
    summaries = summaries.filter((w) => !w.isDemo || w.id === activeWorkspaceId);
  }
  return { summaries, canManageDemo, hit: true };
}

/**
 * After auth: bootstrap workspaces, resolve active workspace (?ws= slug → session → user prefs → first),
 * attach req.workspace / req.workspaceId, res.locals for nav + accent.
 */
async function withWorkspace(req, res, next) {
  try {
    const email = workspaceService.userEmail(req);
    const path = String(req.path || '');
    const original = String(req.originalUrl || '');
    // Dial / status / softphone options need workspace id fast — skip switcher list + script seed.
    const telephonyFastPath =
      /\/telephony\//.test(path) ||
      /\/telephony\//.test(original) ||
      /\/leads\/[^/]+\/call/.test(original);
    // Switch / open only mutate session then redirect — skip chrome extras on the POST/GET itself.
    const workspaceSwitchFastPath =
      path === '/workspaces/switch' ||
      path === '/workspaces/open' ||
      path === '/workspaces/warm' ||
      /\/workspaces\/switch(?:\/|$|\?)/.test(original) ||
      /\/workspaces\/open(?:\/|$|\?)/.test(original) ||
      /\/workspaces\/warm(?:\/|$|\?)/.test(original);
    // HTML menu hops: never *block* on switcher N×getWorkspace (cache + background warm).
    // Do NOT skip script seeding here — 1.0.697 did, and menu pages broke again.
    const htmlNavFastPath =
      req.method === 'GET' &&
      !wantsJsonResponse(req) &&
      !/\.json(?:\?|$)/.test(original) &&
      !/^\/api(?:\/|$)/.test(original) &&
      !/^\/mcp(?:\/|$)/.test(original);
    // Reviews/Q&A hydrate (+ other app *.json) must NOT await switcher/script-seed either —
    // that left the shell stuck on "Loading inbox…" after HTML painted.
    const appJsonFastPath =
      req.method === 'GET' &&
      /\.json(?:\?|$)/.test(original) &&
      !/^\/api(?:\/|$)/.test(original) &&
      !/^\/mcp(?:\/|$)/.test(original);
    // Reviews/Q&A inbox hydrate: never wait on busy_timeout while Directory scrape
    // holds the SQLite writer — throw SQLITE_BUSY → 503 pending (client retries).
    // Also prefer warm/stale workspace cache (same as light HTML): after a scrape
    // save invalidates nothing useful if we re-read under deferred lead writes —
    // cold failFast then 503-loops and the shell stays on "Loading…".
    // Reviews/Q&A inbox + Q&A connection URL mint share failFast/preferCache so a
    // contended Directory scrape returns 503 pending instead of hanging paint.
    const inboxHydrateFailFast =
      appJsonFastPath &&
      (/\/(?:seo-qa|business-reviews)\/inbox\.json/.test(original) ||
        /\/(?:seo-qa|business-reviews)\/inbox\.json/.test(path) ||
        /\/seo-qa\/connection\.json/.test(original) ||
        /\/seo-qa\/connection\.json/.test(path));
    // Light HTML shells: use warm/stale workspace cache so Directory scrape writes
    // cannot strand the nav spinner (no fake stub workspace — real cached doc only).
    const lightHtmlPreferCache = htmlNavFastPath && isLightInboxHop(original);
    const navFastPath = htmlNavFastPath || appJsonFastPath;
    // Only dial/switch skip script seed + member-profile writes.
    const skipChromeExtras = telephonyFastPath || workspaceSwitchFastPath;
    // Alias kept for older tests.
    const seoLightFastPath = navFastPath;

    // API key auth — no session, use 'default' workspace directly
    const apiKey = req.headers['x-api-key'] || req.query.api_key;
    const isApiKeyAuth = apiKey && apiKey === (process.env.API_INGEST_KEY || 'adhello_secret_123');

    if (isApiKeyAuth && !email) {
      const wid = 'default';
      let ws = (await dbService.getWorkspace(wid)) || { id: wid, name: 'Default', slug: 'default' };
      // HTML browsed with x-api-key has no Passport session — stub a user so signed-in chrome
      // (Get the app, etc.) still renders for local/API previews.
      if (!req.user) {
        req.user = {
          displayName: 'API',
          emails: [{ value: 'api@local.test' }],
        };
      }
      req.workspace = ws;
      req.workspaceId = ws.id;
      req.workspaceRole = 'owner';
      req.canManageWorkspace = true;
      req.canAssignWork = true;
      res.locals.user = req.user;
      res.locals.workspace = ws;
      res.locals.workspaceId = ws.id;
      res.locals.workspaceRole = 'owner';
      res.locals.canManageWorkspace = true;
      res.locals.canAssignWork = true;
      res.locals.workspaceAccent = ws.accentColor || '#CA8A04';
      res.locals.workspaceAccentText = resolveAccentTextColor(ws.accentColor, ws.accentTextColor);
      res.locals.whiteLabel = whiteLabel.brandForWorkspace(ws);
      res.locals.preferredTheme = whiteLabel.settings(ws).preferredTheme;
      attachWorkspaceQuickLog(res, ws);
      res.locals.scriptSignOffProfile = resolveScriptSignOffProfile({ user: req.user, workspace: ws });
      res.locals.customMenuLinks = normalizeCustomMenuLinks(ws.customMenuLinks);
      attachSearchEngine(res, ws);
      return next();
    }

    // ensureUserHasWorkspaces can scan all leads (agency prune) — once per session is enough.
    // HTML hops with a known session workspace skip the prune so paint isn't blocked.
    const skipBootstrapForLight =
      navFastPath &&
      req.session &&
      (req.session.activeWorkspaceId || req.session.workspaceId);
    if (!skipBootstrapForLight && !(req.session && req.session._wsBootstrapped)) {
      await workspaceBootstrap.ensureUserHasWorkspaces(email);
      if (req.session) req.session._wsBootstrapped = 1;
    }

    let wid = null;
    const slugQ = req.query && req.query.ws ? String(req.query.ws).trim().toLowerCase() : '';
    if (slugQ) {
      const bySlug = await dbService.getWorkspaceIdForSlug(slugQ);
      const wsSlug = bySlug ? await dbService.getWorkspace(bySlug) : null;
      if (!wsSlug || !workspaceBootstrap.userCanAccessWorkspace(wsSlug, email)) {
        if (wantsJsonResponse(req)) {
          return res.status(404).json({ success: false, error: 'Workspace not found.' });
        }
        return res.status(404).render('error', {
          message: 'Workspace not found.',
          activePage: '',
        });
      }
      wid = wsSlug.id;
    }

    if (!wid && req.session) {
      wid =
        (req.session.activeWorkspaceId && String(req.session.activeWorkspaceId)) ||
        (req.session.workspaceId && String(req.session.workspaceId)) ||
        null;
    }

    if (!wid) {
      const prefs = await dbService.getUserPrefs(email);
      wid = prefs && prefs.activeWorkspaceId ? String(prefs.activeWorkspaceId) : null;
    }

    if (!wid) {
      const ids = await workspaceBootstrap.collectWorkspaceIdsForEmail(email);
      wid = ids[0] || null;
    }

    // Inbox hydrate shares preferCache with light HTML — warm shell + hydrate
    // must not both punch SQLite while deferred Directory lead writes run.
    const wsReadOpts =
      inboxHydrateFailFast || lightHtmlPreferCache
        ? { preferCache: true, failFast: true }
        : {};
    let ws = null;
    let wsBusy = false;
    try {
      ws = wid ? await getWorkspaceCached(wid, wsReadOpts) : null;
    } catch (e) {
      if ((inboxHydrateFailFast || lightHtmlPreferCache) && isSqliteBusyError(e)) {
        wsBusy = true;
        ws = null;
      } else {
        throw e;
      }
    }
    if (!wsBusy && (!ws || !workspaceBootstrap.userCanAccessWorkspace(ws, email))) {
      const ids = await workspaceBootstrap.collectWorkspaceIdsForEmail(email);
      wid = null;
      ws = null;
      for (const id of ids) {
        let cand = null;
        try {
          cand = await getWorkspaceCached(id, wsReadOpts);
        } catch (e) {
          if ((inboxHydrateFailFast || lightHtmlPreferCache) && isSqliteBusyError(e)) {
            wsBusy = true;
            break;
          }
          throw e;
        }
        if (cand && workspaceBootstrap.userCanAccessWorkspace(cand, email)) {
          wid = id;
          ws = cand;
          break;
        }
      }
    }
    // Light HTML / inbox + busy + no cache: one normal read (may wait briefly) beats a blank nav.
    if ((lightHtmlPreferCache || inboxHydrateFailFast) && wsBusy && !ws && wid) {
      try {
        ws = await getWorkspaceCached(wid, {});
        wsBusy = false;
      } catch (_) {
        /* keep busy — fall through */
      }
    }

    // inbox.json failFast busy with no cached workspace — 503 so the client retries
    // instead of a false "not on a workspace" 403.
    if (wsBusy && !ws && inboxHydrateFailFast) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Inbox temporarily busy — retrying…',
      });
    }

    if (!ws || !wid) {
      const inviteAccept =
        req.method === 'GET' && /^\/workspace\/invite\/[^/]+\/?$/.test(String(req.path || ''));
      if (inviteAccept) {
        req.workspace = null;
        req.workspaceId = '';
        req.workspaceRole = '';
        req.canManageWorkspace = false;
        req.canAssignWork = false;
        res.locals.workspace = null;
        res.locals.workspaceId = '';
        res.locals.workspaceRole = '';
        res.locals.canManageWorkspace = false;
        res.locals.canAssignWork = false;
        res.locals.workspaceSwitcherList = [];
        res.locals.workspaceAccent = '#CA8A04';
        res.locals.customMenuLinks = [];
        res.locals.workspaceReturnPath = req.originalUrl || '/workspace/team';
        return next();
      }
      if (wantsJsonResponse(req)) {
        return res.status(403).json({
          success: false,
          error: 'This account is not on a workspace yet. Open your invite link first.',
        });
      }
      return res.redirect('/signup');
    }

    // HTML menu hops + app *.json: reuse the workspace already loaded. ensureWorkspaceAndMember
    // does another sync getWorkspace (+ possible save) on every hop and contended SQLite.
    if (!navFastPath) {
      ws = (await workspaceService.ensureWorkspaceAndMember(ws.id, email)) || ws;
    }

    if (!skipChromeExtras) {
      const needsScriptSeed =
        !workspaceScriptBootstrap.workspaceScriptsAlreadySeeded(ws) ||
        workspaceScriptBootstrap.shouldRepairAgencyCatalogLeak(ws);
      if (needsScriptSeed) {
        // HTML + app *.json: never await a full workspace rewrite (502 / Loading stuck).
        // Never kick seed on HTML menu hops (contends with paint). Process-local Set
        // so we don't dirty the session with _scriptSeedKick.
        if (navFastPath) {
          if (!htmlNavFastPath) {
            const seedKey = String(ws.id);
            if (!_scriptSeedKicked.has(seedKey)) {
              _scriptSeedKicked.add(seedKey);
              setTimeout(() => _scriptSeedKicked.delete(seedKey), SCRIPT_SEED_KICK_TTL_MS);
              void workspaceScriptBootstrap.ensureWorkspaceScriptsSeeded(ws.id).catch((e) => {
                console.warn('[withWorkspace] background script seed failed:', e && e.message);
              });
            }
          }
        } else {
          const refreshed = await workspaceScriptBootstrap.ensureWorkspaceScriptsSeeded(ws.id);
          ws = refreshed || ws;
          if (ws) {
            invalidateWorkspaceDocCache(ws.id);
            _workspaceDocCache.set(String(ws.id), { at: Date.now(), ws });
          }
        }
      }
    }

    req.workspace = ws;
    req.workspaceId = ws.id;
    req.workspaceRole = workspaceService.roleForEmail(ws, email);
    req.canManageWorkspace = workspaceService.canManageTeam(req.workspaceRole);
    req.canAssignWork = workspaceService.canAssignWork(req.workspaceRole);
    if (!skipChromeExtras) {
      teamActivity.rememberMemberProfile(req).catch(() => {});
    }

    // Only dirty the session when the active workspace actually changes.
    // Re-assigning the same ids on every hop forced a SQLite session write that
    // contended with Reviews/Q&A inbox hydrate (same file as workspace KV).
    if (req.session) {
      const nextId = String(ws.id);
      if (String(req.session.activeWorkspaceId || '') !== nextId) {
        req.session.activeWorkspaceId = nextId;
      }
      if (String(req.session.workspaceId || '') !== nextId) {
        req.session.workspaceId = nextId;
      }
    }

    let summaries = [];
    let canManageDemo = false;
    if (navFastPath || skipChromeExtras) {
      // Cache-only on HTML / app-json hops — never await N×getWorkspace here.
      // 1.0.747 raced a 400ms build and re-froze Reviews/Q&A hydrate (sync KV cannot
      // be interrupted by setTimeout). Full list comes from /workspaces/switcher.json.
      const cached = readSwitcherCache(email, ws.id, res.locals.liveDemo);
      if (cached.hit) {
        summaries = cached.summaries;
        canManageDemo = cached.canManageDemo;
      } else {
        // Never kick switcher builds from HTML/json menu hops — they contend with
        // paint/hydrate. Client loads /workspaces/switcher.json after paint.
        // (isLightInboxHop kept for tests / docs; HTML hops all skip warm now.)
        summaries = [
          {
            id: ws.id,
            name: ws.name || 'Workspace',
            slug: ws.slug || '',
            accentColor: ws.accentColor || '#CA8A04',
            isDemo: !!ws.isDemo,
            trialState: '',
            trialDaysLeft: 0,
            trialLabel: '',
          },
        ];
      }
    } else {
      const sk = switcherCacheKey(email);
      const cached = readSwitcherCache(email, ws.id, res.locals.liveDemo);
      if (cached.hit) {
        summaries = cached.summaries;
        canManageDemo = cached.canManageDemo;
      } else {
        const built = await buildSwitcherSummaries(email);
        summaries = built.summaries;
        canManageDemo = built.canManageDemo;
        if (sk) _switcherCache.set(sk, { at: Date.now(), summaries, canManageDemo });
        if (!canManageDemo && !res.locals.liveDemo) {
          summaries = summaries.filter((w) => !w.isDemo || w.id === ws.id);
        }
      }
    }

    res.locals.workspace = ws;
    res.locals.workspaceId = ws.id;
    res.locals.workspaceRole = req.workspaceRole;
    res.locals.canManageWorkspace = req.canManageWorkspace;
    res.locals.canAssignWork = req.canAssignWork;
    Object.assign(res.locals, viewDateFormatters(ws));
    res.locals.workspaceSwitcherList = summaries;
    res.locals.canManageDemo = canManageDemo;
    res.locals.workspaceTrial = trials.status(ws);
    res.locals.workspaceTrialBadge = trials.switcherBadge(ws);
    res.locals.workspaceAccent = ws.accentColor || '#CA8A04';
    res.locals.workspaceAccentText = resolveAccentTextColor(ws.accentColor, ws.accentTextColor);
    res.locals.whiteLabel = whiteLabel.brandForWorkspace(ws);
    res.locals.preferredTheme = whiteLabel.settings(ws).preferredTheme;
    res.locals.workspaceReturnPath = req.originalUrl || '/today';
    res.locals.googleMapsStaticKey = getGoogleMapsApiKey();
    attachWorkspaceQuickLog(res, ws);
    res.locals.scriptSignOffProfile = resolveScriptSignOffProfile({ user: req.user, workspace: ws });
    res.locals.customMenuLinks = normalizeCustomMenuLinks(ws.customMenuLinks);
    attachSearchEngine(res, ws);

    next();
  } catch (err) {
    const msg = String((err && err.message) || err || '');
    const code = String((err && (err.code || err.name)) || '');
    const busy = isSqliteBusyError({ code, message: msg });
    const original = String(req.originalUrl || req.path || '');
    if (
      busy &&
      req.method === 'GET' &&
      /\/(?:seo-qa|business-reviews)\/inbox\.json/.test(original)
    ) {
      return res.status(503).json({
        success: false,
        pending: true,
        error: 'Inbox temporarily busy — retrying…',
      });
    }
    next(err);
  }
}

withWorkspace.clearSwitcherCache = (email) => {
  _switcherCache.delete(switcherCacheKey(email));
};
withWorkspace.buildSwitcherSummaries = buildSwitcherSummaries;
withWorkspace.warmSwitcherCache = warmSwitcherCache;
withWorkspace.readSwitcherCache = readSwitcherCache;
withWorkspace.countSwitcherInflight = countSwitcherInflight;
withWorkspace.cacheSwitcherSummaries = (email, built) => {
  const sk = switcherCacheKey(email);
  if (!sk || !built) return;
  _switcherCache.set(sk, {
    at: Date.now(),
    summaries: Array.isArray(built.summaries) ? built.summaries : [],
    canManageDemo: !!built.canManageDemo,
  });
};
withWorkspace.invalidateWorkspaceDocCache = invalidateWorkspaceDocCache;
withWorkspace.primeWorkspaceDocCache = primeWorkspaceDocCache;

module.exports = withWorkspace;
