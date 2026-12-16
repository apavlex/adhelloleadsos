const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const dbService = require('../services/database');
const workspaceService = require('../services/workspaceService');
const rolePermissions = require('../services/rolePermissions');
const workspaceIntegrations = require('../services/workspaceIntegrations');
const ghlWebhookLog = require('../services/ghlWebhookLog');
const dataPersistence = require('../services/dataPersistence');
const scrapeCostAdvisor = require('../services/scrapeCostAdvisor');
const mapsSearch = require('../services/mapsSearch');
const contactEnrichPreference = require('../services/contactEnrichPreference');
const crawl4aiClient = require('../services/crawl4aiClient');
const outscraperClient = require('../services/outscraperClient');
const integrationProviderTests = require('../services/integrationProviderTests');
const ghlClient = require('../services/ghlClient');
const ghlSync = require('../services/ghlSync');
const { getWorkspaceGhlSyncDirection, normalizeGhlSyncDirection } = require('../services/ghlSyncDirection');
const missedCallTextBack = require('../services/missedCallTextBack');
const workspaceCadenceSettings = require('../services/workspaceCadenceSettings');
const lobClient = require('../services/lobClient');
const { listPlaybooks } = require('../services/directMailPlaybooks');
const kieImageClient = require('../services/kieImageClient');
const { normalizeInfoPack, parseInfoPackFromBody, BUILTIN_DEFAULT } = require('../services/infoPack');
const {
  normalizeAuditLanding,
  parseAuditLandingFromBody,
  DEFAULT_AUDIT_LANDING,
} = require('../services/auditLandingPage');
const multer = require('multer');
const { persistWorkspaceIcp } = require('../services/workspaceIcp');
const workspaceBootstrap = require('../services/workspaceBootstrap');
const { normalizeWorkspaceAccentHex, WORKSPACE_UI_ACCENTS, WORKSPACE_UI_ACCENT_TEXT } = require('../lib/workspaceAccent');
const { isAllowedWorkspaceEmail } = require('../services/auth');
const { parseCustomMenuLinksInput } = require('../services/customMenuLinks');
const onboardingConfig = require('../services/onboardingConfig');
const onboardingDrip = require('../services/onboardingDrip');
const onboardingAi = require('../services/onboardingAi');
const teamActivity = require('../services/teamActivity');
const { SCRIPT_LIBRARY, SCRIPT_LIBRARY_KEYS } = require('../services/salesConstants');
const salesScriptsStorage = require('../services/salesScriptsStorage');
const workspaceSalesScripts = require('../services/workspaceSalesScripts');
const workspaceScriptBootstrap = require('../services/workspaceScriptBootstrap');
const scriptPush = require('../services/scriptPush');
const { buildOutreachLibrary } = require('../services/outreachChannelScripts');
const {
  ARMS_REACH_FACEBOOK_SEEDS,
  ARMS_REACH_REFERRAL_SEED,
  ARMS_REACH_DEFAULT_OWNER_PLACEHOLDER,
  ARMS_REACH_DEFAULT_REFERRER_PLACEHOLDER,
} = require('../config/armsReachScripts');
const {
  isChromeExtensionAvailable,
  streamChromeExtensionZip,
} = require('../services/chromeExtensionPack');
const {
  generateWorkspaceMcpToken,
  revokeWorkspaceMcpToken,
  getWorkspaceMcpTokenStatus,
  createAgentMcpToken,
  listAgentMcpTokens,
  revokeAgentMcpToken,
} = require('../services/mcp/mcpAuth');
const mcpOAuth = require('../services/mcp/mcpOAuth');
const whiteLabel = require('../services/whiteLabel');
const networkStore = require('../services/networkStore');
const networkBrand = require('../services/networkBrand');
const { ensureOwnerReferralApp } = require('../services/ownerReferralApp');
const QRCode = require('qrcode');
const { getPublicBaseUrl } = require('../lib/publicBaseUrl');
const { CARS_REACH_SPECIALTIES } = require('../config/carsReachScripts');
const { UPWORK_PROPOSAL_SERVICES } = require('../config/upworkProposalServices');
const signalwire = require('../services/signalwire');
const { parseDialRetryFromBody } = require('../services/dialRetryPrefs');
const { runGhlWorkflowCoach } = require('../services/ghlWorkflowCoach');
const ghlWorkflowBuilder = require('../services/ghlWorkflowBuilder');
const acquisitionBlueprint = require('../services/acquisitionBlueprint');
const { isOpenRouterConfigured, describeOpenRouterModelStack } = require('../services/llmClient');
const inboundForwardStats = require('../services/inboundForwardStats');
const {
  sanitizeBlockOverrides,
  sanitizeLibraryItems,
  normalizeLibraryItem,
  buildMergedScriptLibrary,
  dedupeLibraryItems,
  appendLibraryItemIdempotent,
  libraryItemFingerprint,
} = salesScriptsStorage;

function normalizeCnamStatus(raw) {
  const v = String(raw || 'not_submitted')
    .trim()
    .toLowerCase();
  const allowed = new Set(['not_submitted', 'submitted', 'in_review', 'approved', 'rejected', 'live']);
  return allowed.has(v) ? v : 'not_submitted';
}

function normalizePhoneBankEntries(raw) {
  const out = [];
  const pushEntry = (item) => {
    if (!item) return;
    const number = signalwire.normalizePhone(item.number || item.phone || item.value || item);
    if (!number) return;
    const callerName = String(item.callerName || item.cnamName || '').trim().slice(0, 40);
    const cnamStatus = normalizeCnamStatus(item.cnamStatus || item.status);
    const cnamNotes = String(item.cnamNotes || item.notes || '').trim().slice(0, 280);
    const forwardNumber = signalwire.normalizePhone(item.forwardNumber || item.forwardTo || '');
    out.push({
      number,
      callerName,
      cnamStatus,
      cnamNotes,
      ...(forwardNumber ? { forwardNumber } : {}),
      inboundStats: inboundForwardStats.sanitizeInboundStats(item.inboundStats),
      submittedAt: item.submittedAt ? String(item.submittedAt) : undefined,
      updatedAt: new Date().toISOString(),
    });
  };

  if (Array.isArray(raw)) {
    raw.forEach(pushEntry);
  } else if (raw && typeof raw === 'object') {
    Object.values(raw).forEach(pushEntry);
  } else {
    String(raw || '')
      .split(/[\n,;]+/)
      .map((x) => x.trim())
      .filter(Boolean)
      .forEach((n) => pushEntry({ number: n }));
  }

  const dedup = new Map();
  out.forEach((entry) => {
    dedup.set(entry.number, entry);
  });
  return [...dedup.values()].slice(0, 50);
}

function numberListFromEntries(entries) {
  return entries.map((e) => e.number).filter(Boolean);
}

/** Keep server-side inbound counters when the UI saves CNAM / forward fields (client omits stats). */
function mergePhoneBankPreservingInboundStats(normalizedEntries, prevTelephony) {
  const prev = prevTelephony && Array.isArray(prevTelephony.numberBankEntries) ? prevTelephony.numberBankEntries : [];
  const map = new Map();
  prev.forEach((e) => {
    const n = signalwire.normalizePhone(e && e.number);
    if (n) map.set(n, e);
  });
  return normalizedEntries.map((e) => {
    const old = map.get(e.number);
    if (!old) return e;
    const merged = { ...e };
    if (old.inboundStats && typeof old.inboundStats === 'object') {
      merged.inboundStats = inboundForwardStats.sanitizeInboundStats(old.inboundStats);
    }
    if (old.lastInboundAt && !merged.lastInboundAt) merged.lastInboundAt = old.lastInboundAt;
    return merged;
  });
}

function upsertEntryByNumber(entries, patch) {
  const number = signalwire.normalizePhone(patch.number || '');
  if (!number) return entries;
  const idx = entries.findIndex((e) => e.number === number);
  const now = new Date().toISOString();
  if (idx === -1) {
    const fn = signalwire.normalizePhone(patch.forwardNumber || '');
    return [
      ...entries,
      {
        number,
        callerName: String(patch.callerName || '').trim().slice(0, 40),
        cnamStatus: normalizeCnamStatus(patch.cnamStatus || 'not_submitted'),
        cnamNotes: String(patch.cnamNotes || '').trim().slice(0, 280),
        ...(fn ? { forwardNumber: fn } : {}),
        inboundStats: inboundForwardStats.sanitizeInboundStats(patch.inboundStats),
        submittedAt: patch.submittedAt ? String(patch.submittedAt) : undefined,
        updatedAt: now,
      },
    ];
  }
  const cur = entries[idx];
  const next = {
    ...cur,
    number,
    cnamStatus: normalizeCnamStatus(patch.cnamStatus || cur.cnamStatus),
    callerName:
      patch.callerName != null ? String(patch.callerName).trim().slice(0, 40) : String(cur.callerName || ''),
    cnamNotes:
      patch.cnamNotes != null ? String(patch.cnamNotes).trim().slice(0, 280) : String(cur.cnamNotes || ''),
    updatedAt: now,
  };
  if (patch.forwardNumber != null) {
    const fn = signalwire.normalizePhone(patch.forwardNumber);
    if (fn) next.forwardNumber = fn;
    else delete next.forwardNumber;
  }
  const cloned = [...entries];
  cloned[idx] = next;
  return cloned;
}

function normalizeCallMode(raw) {
  const mode = String(raw || '').trim().toLowerCase();
  if (mode === 'browser_device') return 'browser_device';
  if (mode === 'agent_first') return 'agent_first';
  return 'cloud_dial';
}

function hashInviteToken(raw) {
  return crypto.createHash('sha256').update(String(raw || '')).digest('hex');
}

function requestBaseUrl(req) {
  return (String(process.env.BASE_URL || '').trim() || `${req.protocol}://${req.get('host')}`).replace(/\/+$/, '');
}

function buildInvitePublicUrl(req, token) {
  return `${requestBaseUrl(req)}/workspace/invite/${encodeURIComponent(token)}`;
}

function requestUserName(req) {
  const u = (req && req.user) || {};
  return u.displayName ? String(u.displayName).trim() : '';
}

/** Email the invite through the workspace's GHL; returns a query-string suffix for the Team page banner. */
async function emailInviteQuery(req, ws, email, inviteLink, role) {
  try {
    const r = await onboardingDrip.sendInviteEmail({
      ws,
      email,
      inviteLink,
      inviterName: requestUserName(req) || workspaceService.userEmail(req),
      baseUrl: requestBaseUrl(req),
      role,
    });
    return r.sent ? '&emailed=1' : '';
  } catch (e) {
    const msg = String((e && e.message) || 'Email failed').slice(0, 300);
    return `&email_error=${encodeURIComponent(msg)}`;
  }
}

const WORKSPACE_SECTION_SLUGS = new Set([
  'pipeline',
  'white-label',
  'team',
  'onboarding',
  'integrations',
  'ai-apps',
  'phones',
  'voicemail',
  'routing',
  'revenue',
  'cadences',
  'info-packs',
  'audit-page',
  'menu-links',
  'advanced',
]);

const WORKSPACE_SECTION_META = {
  pipeline: {
    title: 'Pipeline stages',
    description: 'Reorder stages, apply presets, or redesign with AI. Leads stay mapped when you change the board.',
  },
  'white-label': {
    title: 'White label',
    description: 'Brand the Review app — logo, Home banner, colors, and a link you can text so clients open it with no workspace login.',
  },
  team: {
    title: 'Members & roles',
    description:
      'Invite people, set Admin / Manager / SDR / Viewer, and remove access anytime when someone is hired or fired.',
  },
  onboarding: {
    title: 'Leader onboarding',
    description:
      'Invite email for the team, plus a 7-day activation drip for workspace admins and managers (not SDR/viewer teammates). Reviews-app users get a separate Reviews onboarding. Same steps power the in-app activation checklist.',
  },
  integrations: {
    title: 'Integrations',
    description:
      'API keys and provider preferences for this workspace, the Chrome Lead Saver extension, and a cost-aware guide to how Find Leads and Enhance use each provider.',
  },
  'ai-apps': {
    title: 'AI Connector',
    description: 'Connect ChatGPT, Claude, Gemini, Meta AI (Muse), Grok or any AI agent and let it run your leads, pipeline, tasks and referral network.',
  },
  phones: {
    title: 'Phone number bank',
    description: 'Outbound numbers, routing mode, and CNAM status.',
  },
  voicemail: {
    title: 'Voicemail',
    description: 'Recordings, voicemail script, active message, and scheduled drops.',
  },
  routing: {
    title: 'Round-robin pool',
    description: 'Next inbound assignee cycles through admins and SDRs.',
  },
  revenue: {
    title: 'Revenue defaults',
    description: 'Fallback values for pipeline metrics and the morning brief.',
  },
  cadences: {
    title: 'Cadences',
    description:
      'Control automatic sequence attachment on new leads and pause all in-app cadence sends for this workspace.',
  },
  'info-packs': {
    title: 'Info packs',
    description:
      'Configure SMS, email, and Lob direct mail content per pipeline folder. Used by Send info pack on leads.',
  },
  'audit-page': {
    title: 'Audit request page',
    description:
      'Custom public form prospects open from Send info links. After submit they can view the hosted audit when ready.',
  },
  'menu-links': {
    title: 'Menu links',
    description: 'Custom links in the left menu. Open each one inside the app or in a new tab.',
  },
  advanced: {
    title: 'Advanced',
    description: 'Power-user options for this workspace.',
  },
};

function defaultWorkspaceHomePath(req, workspace) {
  if (!req.canManageWorkspace) return '/workspace/team';
  if (workspace && workspace.id) return '/workspace/pipeline';
  return '/workspace/integrations';
}

/** Sections that need decrypted integration env, scrape advisor, MCP grants, etc. */
const HEAVY_WORKSPACE_SECTIONS = new Set(['integrations', 'ai-apps', 'ghl-setup', 'lob-setup']);

/**
 * @param {object} req
 * @param {{ section?: string, heavy?: boolean }} [opts]
 *   Pass section so Team/White-label/etc skip the integrations stack (faster tab switches).
 */
async function loadWorkspacePageLocals(req, opts = {}) {
  const section = String(opts.section || '').toLowerCase();
  const heavy = opts.heavy === true || HEAVY_WORKSPACE_SECTIONS.has(section);

  const ws = (req.workspace && req.workspace.id === req.workspaceId)
    ? req.workspace
    : await dbService.getWorkspace(req.workspaceId);
  const pool = workspaceService.orderedRoundRobinPool(ws);
  const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '');

  const light = {
    title: 'Workspace & team',
    activePage: 'workspace',
    workspace: ws,
    publicAppBaseUrl: base,
    telephonyWebhookTokenConfigured: !!String(process.env.TELEPHONY_WEBHOOK_TOKEN || '').trim(),
    assignPool: pool,
    envHintSdr: !!process.env.WORKSPACE_SDR_EMAILS,
    workspaceAccentChoices: WORKSPACE_UI_ACCENTS,
    workspaceAccentTextChoices: WORKSPACE_UI_ACCENT_TEXT,
    showWorkspaceSwitchForm: process.env.ADHELLO_WORKSPACE_SWITCH === '1',
    // Safe defaults so templates never explode when heavy locals are skipped.
    apiIngestKeyConfigured: false,
    apiIngestKeyMask: '',
    apiIngestKeyPlain: '',
    chromeExtensionRepoUrl: '',
    chromeExtensionDownloadUrl: '/workspace/integrations/chrome-extension/download',
    chromeExtensionDownloadReady: false,
    ghlWebhookTokenHint: '',
    commsWebhookTokenHint: '',
    commsDefaultChannel: '',
    smsPrimary: 'auto',
    ghlStatus: {},
    ghlSyncDirection: '',
    mcpTokenStatus: null,
    mcpAgentTokens: [],
    mcpConnectedApps: [],
    mcpOAuthClients: [],
    mcpViewerEmail: workspaceService.userEmail(req).toLowerCase(),
    mcpEndpoint: base ? `${base}/ceo/mcp` : '',
    mcpManifestUrl: base ? `${base}/ceo/mcp/manifest.json` : '',
    openrouterConfigured: false,
    openrouterModelStack: { configured: false, summary: 'Not configured', steps: [] },
    xaiConfigured: false,
    integrationMasks: {},
    integrationsReady: workspaceIntegrations.isEncryptionAvailable(),
    integrationsMessage: null,
    persistenceDeploymentHint: '',
    persistenceIntegrationsHint: '',
    mapsSearchPrimary: 'rapidapi',
    mapsProviderStatus: [],
    contactEnrichPrimary: 'moltsets',
    contactEnrichProviderStatus: [],
    sharedIntegrationProviders: [],
    enrichPrimary: 'auto',
    scrapeAdvisor: null,
    scrapeSourcesLivePing: false,
    scrapeCostOnWorkspace: false,
  };

  if (!heavy) return light;

  const integrationMasks = workspaceIntegrations.integrationMasks(ws);
  const q = req.query.integrations;
  let integrationsMessage = null;
  if (q === 'saved') {
    integrationsMessage = {
      type: 'ok',
      text: 'Saved. These keys apply to every member of this workspace (including admins) for Maps search, Enhance, and ingest auto-enrich.',
    };
  }
  if (q === 'ai_app_disconnected') {
    integrationsMessage = { type: 'ok', text: 'Disconnected. That AI app can no longer reach this workspace.' };
  }
  if (q === 'need_secret') {
    integrationsMessage = {
      type: 'err',
      text: 'Integration keys cannot be saved from the browser until your operator configures the workspace integrations secret on the server. Until then, only deployment environment variables apply.',
    };
  }

  const wid = req.workspaceId;
  const resolvedEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
  let scrapeLive = {};
  if (process.env.SCRAPE_SOURCES_LIVE_PING === '1') {
    const [c4, os] = await Promise.all([
      crawl4aiClient.pingHealth(resolvedEnv),
      outscraperClient.pingHealth(resolvedEnv),
    ]);
    scrapeLive = { crawl4ai: c4, outscraper: os };
  }
  const scrapeAdvisor = scrapeCostAdvisor.getDashboardPayload(scrapeLive, resolvedEnv);
  const mapsProviderStatus = mapsSearch.getMapsProviderStatusList(resolvedEnv);
  const contactEnrichProviderStatus =
    contactEnrichPreference.getContactEnrichProviderStatusList(resolvedEnv);
  const sharedIntegrationProviders = await workspaceIntegrations.sharedProvidersFor(wid);
  let mapsSearchPrimary = String(
    (resolvedEnv && resolvedEnv.SEARCH_MAPS_PRIMARY) || process.env.SEARCH_MAPS_PRIMARY || 'rapidapi',
  )
    .trim()
    .toLowerCase();
  if (!mapsSearchPrimary || mapsSearchPrimary === 'monid' || mapsSearchPrimary === 'auto') {
    mapsSearchPrimary = 'rapidapi';
  }
  const contactEnrichPrimary = contactEnrichPreference.resolvePrimary(resolvedEnv);
  const enrichPrimary = String(
    (resolvedEnv && resolvedEnv.ENRICH_PRIMARY) || process.env.ENRICH_PRIMARY || 'auto',
  )
    .trim()
    .toLowerCase();

  const persistenceDeploymentHint = dataPersistence.deploymentPersistenceHint();
  const persistenceIntegrationsHint = dataPersistence.workspaceIntegrationsPersistenceHint(ws);

  const ingestKeyRaw = String(process.env.API_INGEST_KEY || '').trim();
  const apiIngestKeyConfigured = !!ingestKeyRaw;
  const apiIngestKeyMask =
    apiIngestKeyConfigured && ingestKeyRaw.length >= 4 ? `••••${ingestKeyRaw.slice(-4)}` : '';
  const apiIngestKeyPlain = apiIngestKeyConfigured ? ingestKeyRaw : '';
  const chromeExtensionRepoUrl = String(
    process.env.CHROME_EXTENSION_REPO_URL ||
      'https://github.com/apavlex/adhelloleadsos/tree/main/chrome-extension',
  ).trim();
  const chromeExtensionDownloadUrl = '/workspace/integrations/chrome-extension/download';
  const chromeExtensionDownloadReady = isChromeExtensionAvailable();
  const ghlWebhookTokenHint = String(process.env.GHL_WEBHOOK_SECRET || process.env.API_INGEST_KEY || '').trim()
    ? 'configured-on-server'
    : '';
  const commsWebhookTokenHint = String(process.env.COMMS_WEBHOOK_SECRET || process.env.API_INGEST_KEY || '').trim()
    ? 'configured-on-server'
    : '';
  const ghlStatus = ghlSync.statusFromEnv(resolvedEnv);
  const ghlSyncDirection = getWorkspaceGhlSyncDirection(ws);
  const missedCallTextBackSettings = missedCallTextBack.settingsFromWorkspace(ws);
  const commsDefaultChannel = String(
    (resolvedEnv && resolvedEnv.COMMS_DEFAULT_CHANNEL) || process.env.COMMS_DEFAULT_CHANNEL || '',
  )
    .trim()
    .toLowerCase();
  const smsPrimary = String(
    (resolvedEnv && resolvedEnv.SMS_PRIMARY) || process.env.SMS_PRIMARY || 'auto',
  )
    .trim()
    .toLowerCase();
  const mcpTokenStatus = getWorkspaceMcpTokenStatus(ws);
  const mcpConnectedApps = await mcpOAuth.listGrantsForWorkspace(req.workspaceId).catch(() => []);
  const mcpOAuthClients = req.canManageWorkspace ? await mcpOAuth.listManualClients(req.workspaceId).catch(() => []) : [];
  const mcpAgentTokens = listAgentMcpTokens(ws, { email: workspaceService.userEmail(req), canManage: req.canManageWorkspace });
  const openrouterConfigured = isOpenRouterConfigured(resolvedEnv);
  const openrouterModelStack = describeOpenRouterModelStack(resolvedEnv);
  const xaiConfigured = Boolean(String((resolvedEnv && resolvedEnv.XAI_API_KEY) || '').trim());
  return {
    ...light,
    apiIngestKeyConfigured,
    apiIngestKeyMask,
    apiIngestKeyPlain,
    chromeExtensionRepoUrl,
    chromeExtensionDownloadUrl,
    chromeExtensionDownloadReady,
    ghlWebhookTokenHint,
    commsWebhookTokenHint,
    commsDefaultChannel,
    smsPrimary,
    ghlStatus,
    ghlSyncDirection,
    missedCallTextBackSettings,
    mcpTokenStatus,
    mcpAgentTokens,
    mcpConnectedApps,
    mcpOAuthClients,
    openrouterConfigured,
    openrouterModelStack,
    xaiConfigured,
    integrationMasks,
    integrationsMessage,
    persistenceDeploymentHint,
    persistenceIntegrationsHint,
    mapsSearchPrimary,
    mapsProviderStatus,
    contactEnrichPrimary,
    contactEnrichProviderStatus,
    sharedIntegrationProviders,
    enrichPrimary,
    scrapeAdvisor,
    scrapeSourcesLivePing: process.env.SCRAPE_SOURCES_LIVE_PING === '1',
    scrapeCostOnWorkspace: true,
  };
}

router.get('/settings', (req, res) => res.redirect(302, '/workspace/team'));
// Tolerate common typo slugs that appeared in old/shared links.
router.get('/voicernail', (req, res) => res.redirect(302, '/workspace/voicemail'));
router.get('/voicenail', (req, res) => res.redirect(302, '/workspace/voicemail'));
router.get('/scripts', (req, res) => res.redirect(302, '/scripts'));
/** Legacy slug: scrape stack now lives on the Integrations page. */
router.get('/scrape', (req, res) => {
  res.redirect(302, '/workspace/integrations#workspace-scrape-cost');
});

router.get('/integrations/chrome-extension/download', async (req, res, next) => {
  try {
    await streamChromeExtensionZip(res);
  } catch (e) {
    if (String(e && e.message || '').includes('not available')) {
      return res.status(404).send('Chrome extension files are not available on this server.');
    }
    next(e);
  }
});

/** Step-by-step GHL connection guide (linked from Integrations CRM card). */
router.get('/integrations/ghl-setup', async (req, res, next) => {
  try {
    const locals = await loadWorkspacePageLocals(req, { heavy: true });
    const ws = locals.workspace;
    const mergedScriptLibrary = buildMergedScriptLibrary(ws, SCRIPT_LIBRARY);
    const offerKeys = salesScriptsStorage.getWorkspaceScriptKeys(ws, SCRIPT_LIBRARY);
    const scriptLibraryOfferPicklist = offerKeys.map((k) => ({
      key: k,
      label: (mergedScriptLibrary[k] && mergedScriptLibrary[k].label) || k,
    }));
    const resolvedEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const ghlStatus = { ...ghlSync.statusFromEnv(resolvedEnv) };
    if (ghlStatus.configured) {
      try {
        const test = await ghlClient.testConnection(resolvedEnv);
        ghlStatus.connected = true;
        ghlStatus.connectionMessage = test.message || 'Connected';
      } catch (e) {
        ghlStatus.connected = false;
        ghlStatus.connectionError = e && e.message ? e.message : 'Connection test failed';
      }
    }
    res.render('workspace', {
      ...locals,
      ghlStatus,
      scriptLibraryOfferPicklist,
      acquisitionBlueprint: acquisitionBlueprint.normalizeBlueprintDoc(ws && ws.acquisitionBlueprint),
      openRouterConfigured: isOpenRouterConfigured(resolvedEnv),
      firecrawlConfigured: acquisitionBlueprint.hasFirecrawlKey(resolvedEnv),
      title: 'Connect Go High Level · Workspace',
      workspaceSection: 'ghl-setup',
      workspaceSectionTitle: 'Connect Go High Level',
      workspaceSectionDescription:
        'Step-by-step instructions to link your GHL sub-account, verify the connection, and start syncing contacts.',
    });
  } catch (e) {
    next(e);
  }
});

/** Step-by-step Lob direct mail + design upload guide. */
router.get('/integrations/lob-setup', async (req, res, next) => {
  try {
    const locals = await loadWorkspacePageLocals(req, { heavy: true });
    const resolvedEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const lobStatus = {
      configured: lobClient.isConfigured(resolvedEnv),
      testMode: lobClient.isTestMode(resolvedEnv),
      connectionMessage: '',
    };
    if (lobStatus.configured) {
      try {
        const test = await lobClient.testConnection(resolvedEnv);
        lobStatus.connectionMessage = test.message || 'Connected';
      } catch (e) {
        lobStatus.connectionError = e && e.message ? e.message : 'Connection test failed';
      }
    }
    res.render('workspace', {
      ...locals,
      lobStatus,
      title: 'Lob direct mail setup · Workspace',
      workspaceSection: 'lob-setup',
      workspaceSectionTitle: 'Postcard & letter designs',
      workspaceSectionDescription:
        'Design specs, PDF upload, and how to send test postcards through Lob.',
    });
  } catch (e) {
    next(e);
  }
});

const lobDesignUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const mt = String(file.mimetype || '').toLowerCase();
    const name = String(file.originalname || '').toLowerCase();
    if (mt === 'application/pdf' || name.endsWith('.pdf')) return cb(null, true);
    cb(new Error('Upload a PDF file only.'));
  },
});

const LOB_DESIGN_FIELD_BY_SLOT = {
  postcard_front: 'lobPostcardFrontUrl',
  postcard_back: 'lobPostcardBackUrl',
  letter: 'lobLetterPdfUrl',
};

router.post('/integrations/lob-designs/upload', lobDesignUpload.single('file'), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only workspace admins can upload designs.' });
    }
    if (!workspaceIntegrations.isEncryptionAvailable()) {
      return res.status(400).json({
        success: false,
        error: 'Workspace integrations secret is not configured on the server.',
      });
    }
    const slot = String(req.body && req.body.slot ? req.body.slot : req.query.slot || '').trim();
    const field = LOB_DESIGN_FIELD_BY_SLOT[slot];
    if (!field || !req.file || !req.file.buffer) {
      return res.status(400).json({ success: false, error: 'Choose a design slot and upload a PDF.' });
    }

    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    if (!lobClient.isConfigured(integrationEnv)) {
      return res.status(400).json({
        success: false,
        error: 'Save your Lob API key and return address first, then upload designs.',
      });
    }

    const uploaded = await lobClient.uploadPdfAsset({
      buffer: req.file.buffer,
      filename: req.file.originalname || `${slot}.pdf`,
      integrationEnv,
    });

    const wid = req.workspaceId;
    const ws = await dbService.getWorkspace(wid);
    let plain = workspaceIntegrations.decryptedFromWorkspace(ws);
    plain[field] = uploaded.url;
    await workspaceIntegrations.saveWorkspaceIntegrations(wid, plain);

    res.json({
      success: true,
      slot,
      field,
      url: uploaded.url,
      uploadId: uploaded.id,
    });
  } catch (e) {
    if (e && e.message && /pdf/i.test(e.message)) {
      return res.status(400).json({ success: false, error: e.message });
    }
    next(e);
  }
});

router.get('/', async (req, res, next) => {
  try {
    const iq = req.query && req.query.integrations;
    if (iq === 'saved' || iq === 'need_secret') {
      return res.redirect(
        302,
        `/workspace/integrations?integrations=${encodeURIComponent(String(iq))}`,
      );
    }
    // Skip heavy locals — this route only chooses a redirect target.
    res.redirect(302, defaultWorkspaceHomePath(req, req.workspace));
  } catch (e) {
    next(e);
  }
});

router.post('/integrations', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).render('error', {
        message: 'Only workspace owners and admins can manage API integrations.',
        activePage: 'workspace',
      });
    }
    if (!workspaceIntegrations.isEncryptionAvailable()) {
      return res.redirect('/workspace/integrations?integrations=need_secret');
    }
    const wid = req.workspaceId;
    const ws = await dbService.getWorkspace(wid);
    let plain = workspaceIntegrations.decryptedFromWorkspace(ws);
    plain = workspaceIntegrations.applyClears(plain, req.body);
    plain = workspaceIntegrations.mergeIntegrationUpdates(plain, req.body);
    await workspaceIntegrations.saveWorkspaceIntegrations(wid, plain);
    {
      const wsAfter = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
      const nextWs = { ...wsAfter };
      let touched = false;
      if (req.body && req.body.ghlSyncDirection != null && String(req.body.ghlSyncDirection).trim()) {
        nextWs.ghlSyncDirection = normalizeGhlSyncDirection(req.body.ghlSyncDirection);
        nextWs.ghlSyncDirectionUpdatedAt = new Date().toISOString();
        touched = true;
      }
      if (req.body && (req.body.missedCallTextBackEnabled != null || req.body.missedCallTextBackMessage != null)) {
        nextWs.missedCallTextBack = missedCallTextBack.normalizeSettings(req.body);
        nextWs.missedCallTextBackUpdatedAt = new Date().toISOString();
        touched = true;
      }
      if (touched) await dbService.saveWorkspace(wid, nextWs);
    }
    try {
      dataPersistence.backupSqliteSnapshot();
    } catch (e) {
      console.warn('[persist] Post-save backup skipped:', e && e.message ? e.message : e);
    }
    res.redirect('/workspace/integrations?integrations=saved');
  } catch (e) {
    next(e);
  }
});

/** PATCH JSON: save workspace default GHL sync direction (pull | push | both). */
function mcpConnectionUrls(req) {
  const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '');
  const host = `${req.protocol}://${req.get('host')}`;
  const endpoint = base ? `${base}/ceo/mcp` : `${host}/ceo/mcp`;
  const manifest = base ? `${base}/ceo/mcp/manifest.json` : `${host}/ceo/mcp/manifest.json`;
  return { endpoint, manifest };
}

router.get('/integrations/mcp/status', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    }
    const urls = mcpConnectionUrls(req);
    res.json({
      success: true,
      token: getWorkspaceMcpTokenStatus(req.workspace),
      ...urls,
    });
  } catch (err) {
    next(err);
  }
});

router.post('/integrations/mcp/token', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    }
    const email = workspaceService.userEmail(req);
    const issued = await generateWorkspaceMcpToken(req.workspaceId, email);
    const urls = mcpConnectionUrls(req);
    res.json({
      success: true,
      token: issued.token,
      hint: issued.hint,
      createdAt: issued.createdAt,
      ...urls,
      note: 'Copy this token now — it will not be shown again. Use Authorization: Bearer <token> in your MCP client.',
    });
  } catch (err) {
    next(err);
  }
});

router.delete('/integrations/mcp/token', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    }
    const result = await revokeWorkspaceMcpToken(req.workspaceId);
    res.json({ success: true, ...result });
  } catch (err) {
    next(err);
  }
});

router.post('/integrations/mcp/agent-tokens', express.json(), async (req, res, next) => {
  try {
    if (req.workspaceRole === 'viewer') {
      return res.status(403).json({ success: false, error: 'Viewers can\'t connect AI agents. Ask an owner or admin for member access.' });
    }
    const issued = await createAgentMcpToken(req.workspaceId, {
      label: req.body && req.body.label,
      createdBy: workspaceService.userEmail(req),
    });
    res.json({ success: true, ...issued, ...mcpConnectionUrls(req) });
  } catch (err) {
    if (err.status === 400) return res.status(400).json({ success: false, error: err.message });
    next(err);
  }
});

router.delete('/integrations/mcp/agent-tokens/:tokenId', async (req, res, next) => {
  try {
    const result = await revokeAgentMcpToken(req.workspaceId, req.params.tokenId, {
      email: workspaceService.userEmail(req),
      canManage: req.canManageWorkspace,
    });
    if (!result.revoked) {
      return res.status(result.status || 404).json({ success: false, error: result.status === 403 ? 'Only admins or the person who created it can revoke this token.' : 'Token not found.' });
    }
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.get('/integrations/mcp/clients', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    res.json({ success: true, clients: await mcpOAuth.listManualClients(req.workspaceId) });
  } catch (err) {
    next(err);
  }
});

router.post('/integrations/mcp/clients', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    const body = req.body || {};
    const { client, clientSecret } = await mcpOAuth.createManualClient({
      workspaceId: req.workspaceId,
      name: body.name,
      redirectUri: body.redirectUri,
      createdBy: workspaceService.userEmail(req),
      allWorkspaces: body.allWorkspaces === true,
    });
    const base = getPublicBaseUrl(req);
    res.json({
      success: true,
      client: { id: client.id, name: client.name, redirectUris: client.redirectUris, allWorkspaces: client.allWorkspaces, createdAt: client.createdAt },
      clientId: client.id,
      clientSecret,
      mcpUrl: `${base}/ceo/mcp`,
      authorizationUrl: `${base}/oauth/authorize`,
      tokenUrl: `${base}/oauth/token`,
      scope: mcpOAuth.SCOPE,
    });
  } catch (err) {
    if (err instanceof mcpOAuth.OAuthError) return res.status(400).json({ success: false, error: err.message });
    next(err);
  }
});

router.delete('/integrations/mcp/clients/:clientId', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) return res.status(403).json({ success: false, error: 'Workspace admin required.' });
    const ok = await mcpOAuth.deleteManualClient(req.workspaceId, req.params.clientId);
    if (!ok) return res.status(404).json({ success: false, error: 'App not found.' });
    res.json({ success: true });
  } catch (err) {
    next(err);
  }
});

router.post('/integrations/mcp/apps/:grantId/revoke', async (req, res, next) => {
  try {
    const grants = await mcpOAuth.listGrantsForWorkspace(req.workspaceId);
    const grant = grants.find((g) => g.id === req.params.grantId);
    const own = grant && grant.userEmail === workspaceService.userEmail(req).toLowerCase();
    if (!grant || !(req.canManageWorkspace || own)) {
      return res.status(403).json({ success: false, error: 'Only workspace admins or the person who connected it can disconnect this app.' });
    }
    await mcpOAuth.revokeGrantForWorkspace(req.workspaceId, grant.id, { byOwner: own });
    if (/application\/json/i.test(String(req.get('accept') || ''))) return res.json({ success: true });
    if (req.query.return === 'ai-apps') return res.redirect('/workspace/ai-apps?disconnected=1');
    return res.redirect('/workspace/integrations?integrations=ai_app_disconnected#mcp-integration');
  } catch (err) {
    next(err);
  }
});

router.patch('/integrations/ghl-sync-direction', express.json(), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only workspace admins can change GHL sync settings.' });
    }
    const wid = req.workspaceId;
    const direction = normalizeGhlSyncDirection(req.body && req.body.direction);
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    await dbService.saveWorkspace(wid, {
      ...ws,
      ghlSyncDirection: direction,
      ghlSyncDirectionUpdatedAt: new Date().toISOString(),
    });
    res.json({ success: true, syncDirection: direction });
  } catch (e) {
    next(e);
  }
});

async function integrationEnvForTest(req) {
  const base = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
  return integrationProviderTests.mergeBodyIntoIntegrationEnv(base, req.body);
}

async function saveIntegrationsFromRequest(req) {
  if (!workspaceIntegrations.isEncryptionAvailable()) {
    const err = new Error(
      'Integration keys cannot be saved until the workspace integrations secret is configured on the server.',
    );
    err.code = 'NEED_SECRET';
    throw err;
  }
  const wid = req.workspaceId;
  const ws = await dbService.getWorkspace(wid);
  let plain = workspaceIntegrations.decryptedFromWorkspace(ws);
  plain = workspaceIntegrations.applyClears(plain, req.body);
  plain = workspaceIntegrations.mergeIntegrationUpdates(plain, req.body);
  await workspaceIntegrations.saveWorkspaceIntegrations(wid, plain);
}

/** Full GHL webhook URL for pasting into GHL; creates a workspace token when none is saved. */
router.post('/integrations/ghl-webhook-url', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can copy the webhook URL.' });
    }
    if (!workspaceIntegrations.isEncryptionAvailable()) {
      return res.status(400).json({ success: false, error: 'The workspace integrations secret is not configured on the server.' });
    }
    const wid = req.workspaceId;
    const ws = await dbService.getWorkspace(wid);
    const plain = workspaceIntegrations.decryptedFromWorkspace(ws);
    let token = String(plain.ghlWebhookSecret || '').trim();
    if (!token) {
      token = crypto.randomBytes(24).toString('hex');
      await workspaceIntegrations.saveWorkspaceIntegrations(wid, { ...plain, ghlWebhookSecret: token });
    }
    const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
    return res.json({ success: true, url: `${base}/api/webhooks/ghl?token=${encodeURIComponent(token)}` });
  } catch (e) {
    return res.status(500).json({ success: false, error: e && e.message ? e.message : 'Could not build the webhook URL.' });
  }
});

/** Full Instantly webhook URL; creates a workspace token when none is saved. */
router.post('/integrations/instantly-webhook-url', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can copy the webhook URL.' });
    }
    if (!workspaceIntegrations.isEncryptionAvailable()) {
      return res.status(400).json({ success: false, error: 'The workspace integrations secret is not configured on the server.' });
    }
    const wid = req.workspaceId;
    const ws = await dbService.getWorkspace(wid);
    const plain = workspaceIntegrations.decryptedFromWorkspace(ws);
    let token = String(plain.instantlyWebhookSecret || '').trim();
    if (!token) {
      token = crypto.randomBytes(24).toString('hex');
      await workspaceIntegrations.saveWorkspaceIntegrations(wid, {
        ...plain,
        instantlyWebhookSecret: token,
      });
    }
    const base = String(process.env.BASE_URL || '').trim().replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
    return res.json({
      success: true,
      url: `${base}/api/webhooks/instantly?token=${encodeURIComponent(token)}`,
    });
  } catch (e) {
    return res.status(500).json({
      success: false,
      error: e && e.message ? e.message : 'Could not build the webhook URL.',
    });
  }
});

/** Last GHL webhook events received for this workspace. */
router.get('/integrations/ghl-webhook-log', (req, res) => {
  if (!req.canManageWorkspace) return res.status(403).json({ success: false });
  return res.json({ success: true, entries: ghlWebhookLog.list(req.workspaceId) });
});

router.get('/integrations/test', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can test integrations.' });
    }
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const providers = await integrationProviderTests.runAllProviderTests(integrationEnv);
    const okCount = providers.filter((p) => p.ok).length;
    return res.json({
      success: true,
      providers,
      okCount,
      total: providers.length,
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e && e.message ? e.message : 'Test failed' });
  }
});

router.post('/integrations/test/:provider', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can test integrations.' });
    }
    const providerId = integrationProviderTests.resolveProviderId(req.params.provider);
    if (!providerId || !integrationProviderTests.PROVIDERS[providerId]) {
      return res.status(400).json({ success: false, error: `Unknown provider: ${req.params.provider}` });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const shouldSave = Object.keys(body).length > 0;
    if (shouldSave) {
      await saveIntegrationsFromRequest(req);
      try {
        dataPersistence.backupSqliteSnapshot();
      } catch (e) {
        console.warn('[persist] Post-save backup skipped:', e && e.message ? e.message : e);
      }
    }
    const integrationEnv = shouldSave
      ? await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId)
      : await integrationEnvForTest(req);
    const result = await integrationProviderTests.runProviderTest(providerId, integrationEnv);
    return res.json({
      success: result.ok,
      provider: providerId.toLowerCase(),
      saved: shouldSave,
      ...result,
    });
  } catch (e) {
    const status = e && e.code === 'NEED_SECRET' ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: e && e.message ? e.message : 'Test failed',
    });
  }
});

router.post('/integrations/test', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can test integrations.' });
    }
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const shouldSave = Object.keys(body).length > 0;
    if (shouldSave) {
      await saveIntegrationsFromRequest(req);
      try {
        dataPersistence.backupSqliteSnapshot();
      } catch (e) {
        console.warn('[persist] Post-save backup skipped:', e && e.message ? e.message : e);
      }
    }
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const providers = await integrationProviderTests.runAllProviderTests(integrationEnv);
    const okCount = providers.filter((p) => p.ok).length;
    return res.json({
      success: true,
      saved: shouldSave,
      providers,
      okCount,
      total: providers.length,
    });
  } catch (e) {
    const status = e && e.code === 'NEED_SECRET' ? 400 : 500;
    return res.status(status).json({
      success: false,
      error: e && e.message ? e.message : 'Test failed',
    });
  }
});

router.post('/team/invite', express.urlencoded({ extended: true }), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).render('error', {
        message: 'Only workspace owners and admins can invite members.',
        activePage: 'workspace',
      });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const email = String((req.body && req.body.email) || '')
      .trim()
      .toLowerCase();
    const roleRaw = String((req.body && req.body.role) || 'viewer')
      .trim()
      .toLowerCase();
    const allowedRoles = new Set(rolePermissions.EDITABLE_ROLES);
    const role = allowedRoles.has(roleRaw) ? roleRaw : 'viewer';
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.redirect('/workspace/team?invite=invalid_email');
    }
    if (!isAllowedWorkspaceEmail(email)) {
      return res.redirect('/workspace/team?invite=domain_restricted');
    }
    if (ws.members && ws.members[email]) {
      return res.redirect('/workspace/team?invite=already_member');
    }
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashInviteToken(token);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    const pending = Array.isArray(ws.pendingInvites) ? ws.pendingInvites : [];
    const filtered = pending.filter((x) => {
      if (!x || typeof x !== 'object') return false;
      const accepted = !!x.acceptedAt;
      const sameEmail = String(x.email || '').toLowerCase() === email;
      return !accepted && !sameEmail;
    });
    filtered.push({
      id: `inv_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      email,
      role,
      tokenHash,
      invitedBy: workspaceService.userEmail(req),
      invitedByName: requestUserName(req),
      invitedAt: nowIso,
      expiresAt,
      acceptedAt: '',
    });
    ws.pendingInvites = filtered.slice(-100);
    await dbService.saveWorkspace(wid, ws);
    const inviteLink = buildInvitePublicUrl(req, token);
    const emailQuery = await emailInviteQuery(req, ws, email, inviteLink, role);
    return res.redirect(
      `/workspace/team?invite=created&email=${encodeURIComponent(email)}&link=${encodeURIComponent(inviteLink)}${emailQuery}`,
    );
  } catch (e) {
    return res.redirect('/workspace/team?invite=error');
  }
});

router.get('/invite/:token', async (req, res, next) => {
  try {
    const token = String((req.params && req.params.token) || '').trim();
    if (!token) return res.redirect('/workspace/team?invite=invalid');
    const tokenHash = hashInviteToken(token);
    const me = workspaceService.userEmail(req).toLowerCase();
    const workspaceIds = await dbService.listWorkspaceIds();
    for (const wid of workspaceIds) {
      const ws = await dbService.getWorkspace(wid);
      if (!ws || typeof ws !== 'object') continue;
      const pending = Array.isArray(ws.pendingInvites) ? ws.pendingInvites : [];
      const idx = pending.findIndex((x) => x && x.tokenHash === tokenHash);
      if (idx === -1) continue;
      const inv = pending[idx];
      const invEmail = String(inv.email || '').toLowerCase();
      if (!invEmail || invEmail !== me) {
        return res.redirect('/workspace/team?invite=wrong_account');
      }
      if (inv.acceptedAt) {
        return res.redirect('/workspace/team?invite=already_used');
      }
      if (inv.expiresAt && Date.parse(inv.expiresAt) < Date.now()) {
        return res.redirect('/workspace/team?invite=expired');
      }
      const role = rolePermissions.EDITABLE_ROLES.includes(String(inv.role || 'viewer'))
        ? String(inv.role)
        : 'viewer';
      ws.members = {
        ...(ws.members || {}),
        [invEmail]: {
          role,
          joinedAt: new Date().toISOString(),
          invitedAt: inv.invitedAt || new Date().toISOString(),
          invitedBy: inv.invitedBy || '',
          userId: invEmail,
        },
      };
      if (Array.isArray(ws.roundRobinOrder)) {
        const has = ws.roundRobinOrder.some((x) => String(x || '').toLowerCase() === invEmail);
        if (!has && (role === 'sdr' || role === 'admin' || role === 'manager')) {
          ws.roundRobinOrder = [...ws.roundRobinOrder, invEmail];
        }
      }
      pending[idx] = { ...inv, acceptedAt: new Date().toISOString() };
      ws.pendingInvites = pending;
      await dbService.saveWorkspace(wid, ws);
      await dbService.addUserWorkspaceId(invEmail, wid);
      await dbService.saveUserPrefs(invEmail, { activeWorkspaceId: wid });
      if (
        onboardingConfig.onboardingForWorkspace(ws).enabled &&
        onboardingConfig.roleEligibleForAgencyOnboarding(role)
      ) {
        onboardingDrip
          .enrollMember({
            workspaceId: wid,
            email: invEmail,
            name: requestUserName(req),
            baseUrl: requestBaseUrl(req),
            inviterName: inv.invitedByName || inv.invitedBy || '',
            role,
          })
          .catch((e) => console.error('[ONBOARDING] enroll failed:', e.message));
      }
      if (req.session) {
        req.session.activeWorkspaceId = wid;
        req.session.workspaceId = wid;
      }
      return res.redirect('/workspace/team?invite=accepted');
    }
    return res.redirect('/workspace/team?invite=invalid');
  } catch (e) {
    next(e);
  }
});

/** Remove a pending (not yet accepted) invite. */
router.post('/team/invite/revoke', express.urlencoded({ extended: true }), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).render('error', {
        message: 'Only workspace owners and admins can revoke invites.',
        activePage: 'workspace',
      });
    }
    const wid = req.workspaceId;
    const inviteId = String((req.body && req.body.inviteId) || '').trim();
    if (!inviteId) return res.redirect('/workspace/team?invite=revoke_error');
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const pending = Array.isArray(ws.pendingInvites) ? ws.pendingInvites : [];
    const next = pending.filter((x) => {
      if (!x || String(x.id || '') !== inviteId) return true;
      if (x.acceptedAt) return true;
      return false;
    });
    if (next.length === pending.length) {
      return res.redirect('/workspace/team?invite=revoke_not_found');
    }
    ws.pendingInvites = next;
    await dbService.saveWorkspace(wid, ws);
    return res.redirect('/workspace/team?invite=revoked');
  } catch (e) {
    return res.redirect('/workspace/team?invite=revoke_error');
  }
});

/** Issue a new token for an existing pending invite (invalidates old link). */
router.post('/team/invite/regenerate', express.urlencoded({ extended: true }), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).render('error', {
        message: 'Only workspace owners and admins can regenerate invite links.',
        activePage: 'workspace',
      });
    }
    const wid = req.workspaceId;
    const inviteId = String((req.body && req.body.inviteId) || '').trim();
    if (!inviteId) return res.redirect('/workspace/team?invite=regen_error');
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const pending = Array.isArray(ws.pendingInvites) ? [...ws.pendingInvites] : [];
    const idx = pending.findIndex((x) => x && String(x.id || '') === inviteId);
    if (idx === -1) return res.redirect('/workspace/team?invite=regen_not_found');
    const inv = pending[idx];
    if (inv.acceptedAt) return res.redirect('/workspace/team?invite=already_accepted');
    const email = String(inv.email || '')
      .trim()
      .toLowerCase();
    if (!email) return res.redirect('/workspace/team?invite=regen_error');
    const token = crypto.randomBytes(24).toString('hex');
    const tokenHash = hashInviteToken(token);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString();
    pending[idx] = {
      ...inv,
      tokenHash,
      invitedBy: workspaceService.userEmail(req),
      invitedByName: requestUserName(req),
      invitedAt: nowIso,
      expiresAt,
    };
    ws.pendingInvites = pending;
    await dbService.saveWorkspace(wid, ws);
    const inviteLink = buildInvitePublicUrl(req, token);
    const emailQuery = await emailInviteQuery(req, ws, email, inviteLink, inv.role);
    return res.redirect(
      `/workspace/team?invite=created&email=${encodeURIComponent(email)}&link=${encodeURIComponent(inviteLink)}${emailQuery}`,
    );
  } catch (e) {
    return res.redirect('/workspace/team?invite=regen_error');
  }
});

function teamManagerOnly(req, res) {
  if (req.canManageWorkspace) return true;
  res.status(403).render('error', {
    message: 'Only workspace owners and admins can manage roles and access.',
    activePage: 'workspace',
  });
  return false;
}

/** Owners can't be changed or removed from here, and nobody edits their own seat. */
function memberEditBlock(ws, req, email) {
  const meta = ws.members && ws.members[email];
  if (!meta) return 'member_not_found';
  if (meta.role === 'owner' || workspaceService.roleForEmail(ws, email) === 'owner') return 'owner_locked';
  if (email === workspaceService.userEmail(req).toLowerCase()) return 'self_locked';
  return '';
}

/** Change a member's role (Admin / Manager / SDR / Viewer). Owner/admin only. */
router.post('/team/member/role', express.urlencoded({ extended: true }), async (req, res, next) => {
  try {
    if (!teamManagerOnly(req, res)) return;
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const role = String((req.body && req.body.role) || '').trim().toLowerCase();
    if (!rolePermissions.EDITABLE_ROLES.includes(role)) return res.redirect('/workspace/team?invite=role_error');
    const blocked = memberEditBlock(ws, req, email);
    if (blocked) return res.redirect(`/workspace/team?invite=${blocked}`);
    ws.members = { ...ws.members, [email]: { ...ws.members[email], role } };
    if (Array.isArray(ws.roundRobinOrder)) {
      const inPool = role === 'sdr' || role === 'admin' || role === 'manager';
      if (inPool) {
        const has = ws.roundRobinOrder.some((x) => String(x || '').toLowerCase() === email);
        if (!has) ws.roundRobinOrder = [...ws.roundRobinOrder, email];
      } else {
        ws.roundRobinOrder = ws.roundRobinOrder.filter((x) => String(x || '').toLowerCase() !== email);
      }
    }
    await dbService.saveWorkspace(wid, ws);
    return res.redirect(`/workspace/team?invite=role_saved&email=${encodeURIComponent(email)}`);
  } catch (e) {
    next(e);
  }
});

/** Remove a member from this workspace. Their leads and history stay. */
router.post('/team/member/remove', express.urlencoded({ extended: true }), async (req, res, next) => {
  try {
    if (!teamManagerOnly(req, res)) return;
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const blocked = memberEditBlock(ws, req, email);
    if (blocked) return res.redirect(`/workspace/team?invite=${blocked}`);
    const members = { ...ws.members };
    delete members[email];
    ws.members = members;
    if (Array.isArray(ws.roundRobinOrder)) {
      ws.roundRobinOrder = ws.roundRobinOrder.filter((x) => String(x || '').toLowerCase() !== email);
    }
    await dbService.saveWorkspace(wid, ws);
    return res.redirect(`/workspace/team?invite=member_removed&email=${encodeURIComponent(email)}`);
  } catch (e) {
    next(e);
  }
});

/** Change the role a pending invite will join with. */
router.post('/team/invite/role', express.urlencoded({ extended: true }), async (req, res, next) => {
  try {
    if (!teamManagerOnly(req, res)) return;
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const inviteId = String((req.body && req.body.inviteId) || '').trim();
    const role = String((req.body && req.body.role) || '').trim().toLowerCase();
    if (!rolePermissions.EDITABLE_ROLES.includes(role)) return res.redirect('/workspace/team?invite=role_error');
    const pending = Array.isArray(ws.pendingInvites) ? [...ws.pendingInvites] : [];
    const idx = pending.findIndex((x) => x && String(x.id || '') === inviteId && !x.acceptedAt);
    if (idx === -1) return res.redirect('/workspace/team?invite=regen_not_found');
    pending[idx] = { ...pending[idx], role };
    ws.pendingInvites = pending;
    await dbService.saveWorkspace(wid, ws);
    return res.redirect(`/workspace/team?invite=role_saved&email=${encodeURIComponent(pending[idx].email || '')}`);
  } catch (e) {
    next(e);
  }
});

/** Save which pages each role can open and which leads they see. */
router.post('/team/access', express.urlencoded({ extended: true }), async (req, res, next) => {
  try {
    if (!teamManagerOnly(req, res)) return;
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const perms = rolePermissions.fromForm(req.body);
    if (req.workspaceRole !== 'owner') perms.admin.pages.settings = true;
    ws.rolePermissions = perms;
    await dbService.saveWorkspace(wid, ws);
    return res.redirect('/workspace/team?invite=access_saved#team-access');
  } catch (e) {
    next(e);
  }
});

function requireOnboardingManager(req, res) {
  if (req.canManageWorkspace && req.workspaceId) return true;
  res.status(403).json({ success: false, error: 'Only workspace admins can edit teammate onboarding.' });
  return false;
}

router.post('/onboarding', express.json({ limit: '512kb' }), async (req, res, next) => {
  try {
    if (!requireOnboardingManager(req, res)) return;
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const onboarding = onboardingConfig.normalizeOnboarding((req.body && req.body.onboarding) || {});
    onboarding.updatedAt = new Date().toISOString();
    ws.onboarding = onboarding;
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, onboarding });
  } catch (e) {
    next(e);
  }
});

router.post('/onboarding/rewrite', express.json({ limit: '128kb' }), async (req, res) => {
  if (!requireOnboardingManager(req, res)) return;
  try {
    const b = req.body || {};
    const ws = await dbService.getWorkspace(req.workspaceId);
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const out = await onboardingAi.rewriteEmail({
      ws,
      kind: b.kind === 'invite' ? 'invite' : 'step',
      subject: String(b.subject || '').slice(0, 300),
      body: String(b.body || '').slice(0, 6000),
      title: String(b.title || '').slice(0, 200),
      hint: String(b.hint || '').slice(0, 400),
      instruction: String(b.instruction || '').slice(0, 600),
      integrationEnv,
    });
    res.json({ success: true, ...out });
  } catch (e) {
    res.status(400).json({ success: false, error: (e && e.message) || 'Rewrite failed' });
  }
});

router.post('/onboarding/generate-plan', express.json({ limit: '64kb' }), async (req, res) => {
  if (!requireOnboardingManager(req, res)) return;
  try {
    const b = req.body || {};
    const ws = await dbService.getWorkspace(req.workspaceId);
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const out = await onboardingAi.generatePlan({
      ws,
      instruction: String(b.instruction || '').slice(0, 800),
      days: b.days,
      integrationEnv,
    });
    res.json({ success: true, ...out });
  } catch (e) {
    res.status(400).json({ success: false, error: (e && e.message) || 'Could not generate a plan' });
  }
});

router.post('/onboarding/test', express.json({ limit: '512kb' }), async (req, res) => {
  if (!requireOnboardingManager(req, res)) return;
  try {
    const b = req.body || {};
    const ws = await dbService.getWorkspace(req.workspaceId);
    const toEmail = workspaceService.userEmail(req);
    if (!toEmail) return res.status(401).json({ success: false, error: 'Sign in again to send a test.' });
    await onboardingDrip.sendTestEmail({
      ws,
      toEmail,
      toName: requestUserName(req),
      subject: String(b.subject || '').slice(0, 300),
      body: String(b.body || '').slice(0, 6000),
      stepIndex: b.kind === 'invite' ? null : b.stepIndex,
      steps: Array.isArray(b.steps) ? b.steps : undefined,
      baseUrl: requestBaseUrl(req),
    });
    res.json({ success: true, sentTo: toEmail });
  } catch (e) {
    res.status(400).json({ success: false, error: (e && e.message) || 'Test send failed' });
  }
});

router.post('/onboarding/member', express.json({ limit: '16kb' }), async (req, res) => {
  if (!requireOnboardingManager(req, res)) return;
  try {
    const wid = req.workspaceId;
    const email = String((req.body && req.body.email) || '').trim().toLowerCase();
    const action = String((req.body && req.body.action) || '');
    const ws = await dbService.getWorkspace(wid);
    if (!ws || !ws.members || !ws.members[email]) {
      return res.status(404).json({ success: false, error: 'That person is not a member of this workspace.' });
    }
    if (action === 'stop') {
      await onboardingDrip.stopMember(wid, email);
    } else if (action === 'start' || action === 'restart') {
      const prev = await onboardingDrip.readEnrollment(wid, email);
      const memberRole = ws.members[email].role;
      await onboardingDrip.enrollMember({
        workspaceId: wid,
        email,
        name: (prev && prev.name) || ws.members[email].name || '',
        baseUrl: requestBaseUrl(req),
        inviterName: requestUserName(req) || workspaceService.userEmail(req),
        role: memberRole,
        restart: true,
        // Manual start from settings can enroll any role (ops override).
        force: true,
      });
    } else {
      return res.status(400).json({ success: false, error: 'Unknown action.' });
    }
    const members = await onboardingDrip.memberStatuses(await dbService.getWorkspace(wid));
    res.json({ success: true, member: members.find((m) => m.email === email) || null });
  } catch (e) {
    res.status(400).json({ success: false, error: (e && e.message) || 'Update failed' });
  }
});

/** @deprecated — use POST /workspaces/switch */
router.post('/switch', express.urlencoded({ extended: true }), async (req, res) => {
  const id = String(req.body.workspaceId || '').trim();
  if (!id) return res.redirect('/workspace/team');
  const email = workspaceService.userEmail(req);
  const ws = await dbService.getWorkspace(id);
  if (!email || !ws || !workspaceBootstrap.userCanAccessWorkspace(ws, email)) {
    return res.redirect('/workspace/team');
  }
  await dbService.saveUserPrefs(email, { activeWorkspaceId: id });
  if (req.session) {
    req.session.activeWorkspaceId = id;
    req.session.workspaceId = id;
  }
  res.redirect('/today');
});

/** POST JSON: ICP defaults (Today modal, Find preset). */
router.post('/icp', express.json(), async (req, res) => {
  try {
    const wid = req.workspaceId;
    await persistWorkspaceIcp(wid, {
      keyword: req.body && req.body.keyword,
      city: req.body && req.body.city,
      state: req.body && req.body.state,
      qty: req.body && req.body.qty,
    });
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

/** POST JSON: round-robin member order (admins + SDRs). */
router.post('/routing-order', express.json(), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can change round-robin order.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const incoming = req.body && Array.isArray(req.body.emails) ? req.body.emails : [];
    const normalized = workspaceService.normalizeRoundRobinOrder(ws, incoming);
    ws.roundRobinOrder = normalized;
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, emails: normalized });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

/** POST JSON: workspace default info pack. */
router.post('/info-pack-default', express.json({ limit: '256kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can change workspace settings.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    ws.infoPackDefault = parseInfoPackFromBody(req.body || {});
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, infoPackDefault: normalizeInfoPack(ws.infoPackDefault) });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: workspace audit landing page config. */
router.post('/audit-landing-page', express.json({ limit: '256kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can change workspace settings.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    ws.auditLandingPage = parseAuditLandingFromBody(req.body || {});
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, auditLandingPage: normalizeAuditLanding(ws.auditLandingPage) });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: revenue defaults (avg deal, timezone for morning brief). */
router.post('/settings', express.json(), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can change workspace settings.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    if (req.body && req.body.avgDealValue != null && req.body.avgDealValue !== '') {
      const n = parseFloat(String(req.body.avgDealValue).replace(/,/g, ''), 10);
      if (Number.isFinite(n) && n > 0) ws.avgDealValue = n;
    }
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'timezone')) {
      const rawTz = String(req.body.timezone || '').trim().slice(0, 64);
      ws.timezone = rawTz;
    }
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'accentColor')) {
      const raw = req.body.accentColor;
      if (raw != null && String(raw).trim() !== '') {
        const norm = normalizeWorkspaceAccentHex(raw);
        if (!norm) {
          return res.status(400).json({ success: false, error: 'Invalid accent color.' });
        }
        ws.accentColor = norm;
      }
    }
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'accentTextColor')) {
      const raw = req.body.accentTextColor;
      if (raw != null && String(raw).trim() !== '') {
        const norm = normalizeWorkspaceAccentHex(raw);
        if (!norm) {
          return res.status(400).json({ success: false, error: 'Invalid button text color.' });
        }
        ws.accentTextColor = norm;
      } else {
        ws.accentTextColor = '';
      }
    }
    if (req.body && Object.prototype.hasOwnProperty.call(req.body, 'coffeeCouponLink')) {
      const raw = String(req.body.coffeeCouponLink || '').trim();
      if (!raw) {
        ws.coffeeCouponLink = '';
      } else {
        let parsed = null;
        try {
          parsed = new URL(raw);
        } catch (e) {
          return res.status(400).json({ success: false, error: 'Coffee coupon link must be a valid URL.' });
        }
        if (!/^https?:$/i.test(parsed.protocol)) {
          return res.status(400).json({ success: false, error: 'Coffee coupon link must start with http:// or https://.' });
        }
        ws.coffeeCouponLink = parsed.toString();
      }
    }
    if (
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'phoneBank') ||
        Object.prototype.hasOwnProperty.call(req.body, 'phoneBankEntries') ||
        Object.prototype.hasOwnProperty.call(req.body, 'callMode') ||
        Object.prototype.hasOwnProperty.call(req.body, 'agentPhone') ||
        Object.prototype.hasOwnProperty.call(req.body, 'leadCallerId') ||
        Object.prototype.hasOwnProperty.call(req.body, 'perNumberHourCap') ||
        Object.prototype.hasOwnProperty.call(req.body, 'quietHoursStart') ||
        Object.prototype.hasOwnProperty.call(req.body, 'quietHoursEnd') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetryAutoNoAnswer') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetrySchedule') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetryDelayHours') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetryDelayDays') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetryAtHour') ||
        Object.prototype.hasOwnProperty.call(req.body, 'dialRetryQueueMode'))
    ) {
      const telephony = ws.telephony && typeof ws.telephony === 'object' ? { ...ws.telephony } : {};
      if (
        Object.prototype.hasOwnProperty.call(req.body, 'phoneBankEntries') ||
        Object.prototype.hasOwnProperty.call(req.body, 'phoneBank')
      ) {
        const bankEntries = mergePhoneBankPreservingInboundStats(
          normalizePhoneBankEntries(
            Object.prototype.hasOwnProperty.call(req.body, 'phoneBankEntries')
              ? req.body.phoneBankEntries
              : req.body.phoneBank,
          ),
          ws.telephony,
        );
        const bank = numberListFromEntries(bankEntries);
        telephony.numberBankEntries = bankEntries;
        telephony.numberBank = bank;
        const requestedActive = signalwire.normalizePhone(req.body.activeCallerId || req.body.activeFromNumber || '');
        if (requestedActive && bank.includes(requestedActive)) {
          telephony.activeFromNumber = requestedActive;
        } else if (telephony.activeFromNumber && bank.includes(telephony.activeFromNumber)) {
          // keep existing active number
        } else {
          telephony.activeFromNumber = bank[0] || '';
        }
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'callMode')) {
        telephony.callMode = normalizeCallMode(req.body.callMode);
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'agentPhone')) {
        const raw = String(req.body.agentPhone || '').trim();
        if (!raw) {
          telephony.agentPhone = '';
        } else {
          const n = signalwire.normalizePhone(req.body.agentPhone);
          if (!n) {
            return res
              .status(400)
              .json({ success: false, error: 'Agent phone must be a valid E.164 number (e.g. +15551234567).' });
          }
          const bank = numberListFromEntries(
            Array.isArray(telephony.numberBankEntries) ? telephony.numberBankEntries : [],
          );
          if (bank.includes(n)) {
            return res.status(400).json({
              success: false,
              error:
                'Your mobile (agent) must be your personal cell, not a workspace Phone bank / SignalWire number. That bank number is caller ID — SignalWire rings your cell first.',
            });
          }
          telephony.agentPhone = n;
        }
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'leadCallerId')) {
        const raw = String(req.body.leadCallerId || '').trim();
        if (!raw) {
          telephony.leadCallerId = '';
        } else {
          const n = signalwire.normalizePhone(req.body.leadCallerId);
          if (!n) {
            return res
              .status(400)
              .json({ success: false, error: 'Caller ID must be a valid E.164 number (e.g. +15551234567).' });
          }
          const bank = numberListFromEntries(
            Array.isArray(telephony.numberBankEntries) ? telephony.numberBankEntries : [],
          );
          const agent = signalwire.normalizePhone(telephony.agentPhone || '');
          if (agent && n === agent) {
            return res.status(400).json({
              success: false,
              error:
                'Your personal cell cannot be caller ID. Use a workspace Phone bank / SignalWire number. Set your cell under Agent mobile instead.',
            });
          }
          if (!bank.includes(n)) {
            return res.status(400).json({
              success: false,
              error: 'Caller ID must be a number in the workspace phone bank (SignalWire DID).',
            });
          }
          telephony.leadCallerId = n;
          if (bank.includes(n)) {
            telephony.activeFromNumber = n;
          }
        }
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'perNumberHourCap')) {
        const cap = parseInt(String(req.body.perNumberHourCap || '').trim(), 10);
        if (!Number.isFinite(cap) || cap < 1 || cap > 120) {
          return res.status(400).json({
            success: false,
            error: 'Per-number dial cap must be between 1 and 120 calls per hour.',
          });
        }
        telephony.perNumberHourCap = cap;
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'quietHoursStart')) {
        const s = String(req.body.quietHoursStart || '').trim();
        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(s)) {
          return res.status(400).json({ success: false, error: 'Quiet hours start must be HH:MM.' });
        }
        telephony.quietHoursStart = s.length === 4 ? `0${s}` : s;
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'quietHoursEnd')) {
        const s = String(req.body.quietHoursEnd || '').trim();
        if (!/^([01]?\d|2[0-3]):[0-5]\d$/.test(s)) {
          return res.status(400).json({ success: false, error: 'Quiet hours end must be HH:MM.' });
        }
        telephony.quietHoursEnd = s.length === 4 ? `0${s}` : s;
      }
      const dialRetryPatch = parseDialRetryFromBody(req.body);
      if (dialRetryPatch) {
        telephony.dialRetry = {
          ...(telephony.dialRetry && typeof telephony.dialRetry === 'object' ? telephony.dialRetry : {}),
          ...dialRetryPatch,
        };
      }
      ws.telephony = telephony;
    }
    let autoPoolKickoffSettings = null;
    if (
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolEnabled') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolMaxLeads') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolMinScore') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolTier') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolSenderOfferKey') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPool') ||
        Object.prototype.hasOwnProperty.call(req.body, 'lowReviewsThreshold') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingLowReviewsThreshold') ||
        Object.prototype.hasOwnProperty.call(req.body, 'roiProfile') ||
        Object.prototype.hasOwnProperty.call(req.body, 'workspaceGoal') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingRoiProfile') ||
        Object.prototype.hasOwnProperty.call(req.body, 'pipelineColumnPreset'))
    ) {
      const { normalizeAutoPoolSettings } = require('../services/prospectingAutoPool');
      const { normalizeLowReviewsThreshold } = require('../services/prospectGapLabels');
      const { normalizeRoiProfile } = require('../services/workspaceRoiProfile');
      const {
        normalizePipelineColumnPreset,
      } = require('../services/pipelineColumnPresets');
      const prospecting =
        ws.prospecting && typeof ws.prospecting === 'object' ? { ...ws.prospecting } : {};
      const prev = normalizeAutoPoolSettings(prospecting.autoPool);
      if (req.body.prospectingAutoPool && typeof req.body.prospectingAutoPool === 'object') {
        prospecting.autoPool = normalizeAutoPoolSettings({
          ...prev,
          ...req.body.prospectingAutoPool,
        });
      } else {
        const next = { ...prev };
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolEnabled')) {
          next.enabled =
            req.body.prospectingAutoPoolEnabled === true ||
            req.body.prospectingAutoPoolEnabled === 'true' ||
            req.body.prospectingAutoPoolEnabled === 1 ||
            req.body.prospectingAutoPoolEnabled === '1';
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolMaxLeads')) {
          next.maxLeads = parseInt(String(req.body.prospectingAutoPoolMaxLeads), 10);
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolMinScore')) {
          const raw = String(req.body.prospectingAutoPoolMinScore || '').trim();
          next.minScore = raw === '' ? null : parseFloat(raw);
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolTier')) {
          next.tier = String(req.body.prospectingAutoPoolTier || 'Hot').trim() || 'Hot';
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolSenderOfferKey')) {
          next.senderOfferKey = String(req.body.prospectingAutoPoolSenderOfferKey || '').trim();
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolAiIcpReview')) {
          next.aiIcpReview =
            req.body.prospectingAutoPoolAiIcpReview === true ||
            req.body.prospectingAutoPoolAiIcpReview === 'true' ||
            req.body.prospectingAutoPoolAiIcpReview === 1 ||
            req.body.prospectingAutoPoolAiIcpReview === '1';
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolFindMissingEmail')) {
          next.findMissingEmail =
            req.body.prospectingAutoPoolFindMissingEmail === true ||
            req.body.prospectingAutoPoolFindMissingEmail === 'true' ||
            req.body.prospectingAutoPoolFindMissingEmail === 1 ||
            req.body.prospectingAutoPoolFindMissingEmail === '1';
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolRequireEmail')) {
          next.requireEmail =
            req.body.prospectingAutoPoolRequireEmail === true ||
            req.body.prospectingAutoPoolRequireEmail === 'true' ||
            req.body.prospectingAutoPoolRequireEmail === 1 ||
            req.body.prospectingAutoPoolRequireEmail === '1';
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolMinIcpScore')) {
          next.minIcpScore = req.body.prospectingAutoPoolMinIcpScore;
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolServiceCities')) {
          next.serviceCities = String(req.body.prospectingAutoPoolServiceCities || '').trim();
        }
        if (Object.prototype.hasOwnProperty.call(req.body, 'prospectingAutoPoolServiceStates')) {
          next.serviceStates = String(req.body.prospectingAutoPoolServiceStates || '').trim();
        }
        prospecting.autoPool = normalizeAutoPoolSettings(next);
      }
      if (
        Object.prototype.hasOwnProperty.call(req.body, 'lowReviewsThreshold') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingLowReviewsThreshold')
      ) {
        const raw =
          req.body.lowReviewsThreshold != null
            ? req.body.lowReviewsThreshold
            : req.body.prospectingLowReviewsThreshold;
        prospecting.lowReviewsThreshold = normalizeLowReviewsThreshold(raw);
      }
      if (
        Object.prototype.hasOwnProperty.call(req.body, 'roiProfile') ||
        Object.prototype.hasOwnProperty.call(req.body, 'workspaceGoal') ||
        Object.prototype.hasOwnProperty.call(req.body, 'prospectingRoiProfile')
      ) {
        const raw =
          req.body.roiProfile != null
            ? req.body.roiProfile
            : req.body.workspaceGoal != null
              ? req.body.workspaceGoal
              : req.body.prospectingRoiProfile;
        const normalized = normalizeRoiProfile(raw);
        if (normalized) prospecting.roiProfile = normalized;
      }
      if (Object.prototype.hasOwnProperty.call(req.body, 'pipelineColumnPreset')) {
        const colPreset = normalizePipelineColumnPreset(req.body.pipelineColumnPreset);
        if (colPreset) {
          prospecting.pipelineColumnPreset = colPreset;
          // Reset this user's per-workspace column overrides so the new layout applies.
          try {
            const email = workspaceService.userEmail(req);
            if (email) {
              const {
                visibilityForPreset,
                densityForPreset,
              } = require('../services/pipelineColumnPresets');
              const { savePipelineTablePrefs } = require('../services/pipelineTablePrefs');
              await savePipelineTablePrefs(
                email,
                {
                  vis: visibilityForPreset(colPreset),
                  widths: {},
                  density: densityForPreset(colPreset),
                  updatedAt: Date.now(),
                },
                wid,
              );
            }
          } catch (_) {
            /* ignore prefs reset failures */
          }
        }
      }
      ws.prospecting = prospecting;
      if (prospecting.autoPool && prospecting.autoPool.enabled && !prev.enabled) {
        autoPoolKickoffSettings = prospecting.autoPool;
      }
    }
    if (
      req.body &&
      (Object.prototype.hasOwnProperty.call(req.body, 'autoAttachOnLeadCreate') ||
        Object.prototype.hasOwnProperty.call(req.body, 'cadenceAutoAttachOnLeadCreate') ||
        Object.prototype.hasOwnProperty.call(req.body, 'sequencesPaused') ||
        Object.prototype.hasOwnProperty.call(req.body, 'cadenceSequencesPaused'))
    ) {
      ws.cadenceSettings = workspaceCadenceSettings.normalizeSettings(req.body, ws.cadenceSettings);
      ws.cadenceSettingsUpdatedAt = new Date().toISOString();
      workspaceCadenceSettings.clearPausedWorkspaceCache();
    }
    await dbService.saveWorkspace(wid, ws);
    if (autoPoolKickoffSettings) {
      const { runAutoPool } = require('../services/prospectingAutoPool');
      setImmediate(() => {
        runAutoPool({ workspaceId: wid, settings: autoPoolKickoffSettings }).catch((e) => {
          console.error('[AUTO-POOL] enable kickoff failed:', e && e.message ? e.message : e);
        });
      });
    }
    res.json({
      success: true,
      runStarted: !!autoPoolKickoffSettings,
      cadenceSettings: workspaceCadenceSettings.settingsFromWorkspace(ws),
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

/** GET JSON: phone numbers in the SignalWire project (for phone bank dropdown / datalist). */
router.get('/phone-bank/available-numbers', async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only workspace admins can view this.' });
    }
    const { numbers, error } = await signalwire.listIncomingPhoneNumbers();
    res.json({ success: true, numbers: numbers || [], error: error || null });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

/** POST JSON: mark a number's CNAM request as submitted (and optionally notify webhook). */
router.post('/phone-bank/cnam-submit', express.json(), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can submit CNAM requests.' });
    }
    const wid = req.workspaceId;
    const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const telephony = ws.telephony && typeof ws.telephony === 'object' ? { ...ws.telephony } : {};
    let entries = normalizePhoneBankEntries(telephony.numberBankEntries || telephony.numberBank || []);
    const number = signalwire.normalizePhone(req.body && req.body.number);
    if (!number) return res.status(400).json({ success: false, error: 'Valid number required.' });
    entries = upsertEntryByNumber(entries, {
      number,
      callerName: req.body && req.body.callerName,
      cnamStatus: 'submitted',
      cnamNotes: req.body && req.body.cnamNotes,
      submittedAt: new Date().toISOString(),
    });
    telephony.numberBankEntries = entries;
    telephony.numberBank = numberListFromEntries(entries);
    if (!telephony.activeFromNumber) telephony.activeFromNumber = number;
    ws.telephony = telephony;
    await dbService.saveWorkspace(wid, ws);

    const hook = String(process.env.CNAM_REQUEST_WEBHOOK_URL || '').trim();
    if (hook) {
      try {
        await fetch(hook, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            event: 'cnam.request_submitted',
            workspaceId: wid,
            number,
            callerName: String((req.body && req.body.callerName) || ''),
            notes: String((req.body && req.body.cnamNotes) || ''),
            submittedAt: new Date().toISOString(),
          }),
        });
      } catch (_) {
        /* non-fatal */
      }
    }
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

/** POST JSON: create / rotate / disable client-facing phone analytics share link (read-only public URL). */
router.post('/phone-analytics-share', express.json(), async (req, res) => {
  try {
    if (!req.canManageWorkspace) {
      return res
        .status(403)
        .json({ success: false, error: 'Only workspace admins can manage the share link.' });
    }
    const action = String((req.body && req.body.action) || '').trim().toLowerCase();
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const telephony = ws.telephony && typeof ws.telephony === 'object' ? { ...ws.telephony } : {};

    function buildShareUrl(token) {
      const base = String(process.env.BASE_URL || '').trim() || `${req.protocol}://${req.get('host')}`;
      return `${base.replace(/\/+$/, '')}/share/phone-analytics/${encodeURIComponent(wid)}/${encodeURIComponent(token)}`;
    }

    if (action === 'disable') {
      delete telephony.phoneAnalyticsShareTokenHash;
      delete telephony.phoneAnalyticsShareCreatedAt;
      ws.telephony = telephony;
      await dbService.saveWorkspace(wid, ws);
      return res.json({ success: true, active: false, shareUrl: null });
    }

    if (action === 'rotate' || action === 'generate') {
      const token = crypto.randomBytes(24).toString('hex');
      telephony.phoneAnalyticsShareTokenHash = hashInviteToken(token);
      telephony.phoneAnalyticsShareCreatedAt = new Date().toISOString();
      ws.telephony = telephony;
      await dbService.saveWorkspace(wid, ws);
      return res.json({
        success: true,
        active: true,
        shareUrl: buildShareUrl(token),
        token,
        createdAt: telephony.phoneAnalyticsShareCreatedAt,
      });
    }

    return res.status(400).json({
      success: false,
      error: 'Use action "generate", "rotate", or "disable".',
    });
  } catch (e) {
    res.status(500).json({ success: false, error: e.message || 'Server error' });
  }
});

function workspaceOfferBundle(ws) {
  return workspaceSalesScripts.buildWorkspaceOfferLibrary(ws, SCRIPT_LIBRARY);
}

function restoreMissingOffers(ws, wantedKeys, clientOffers) {
  const restored = workspaceSalesScripts.restoreMissingOffers(ws, wantedKeys, clientOffers);
  if (restored.length) console.warn(`[scripts] restored missing offers for ${ws.id}: ${restored.join(', ')}`);
  return restored;
}

/** GET JSON: merged script library (defaults + workspace overrides). */
router.get('/scripts/merged.json', async (req, res, next) => {
  try {
    const ws = await dbService.getWorkspace(req.workspaceId);
    const { library, keys } = workspaceOfferBundle(ws);
    // Channel copy rides along so SMS consumers get the per-offer SMS script, not the call script.
    const channelLibrary = buildOutreachLibrary(library, keys);
    const withChannels = {};
    keys.forEach((key) => {
      if (!library[key]) return;
      withChannels[key] = {
        ...library[key],
        channels: (channelLibrary[key] && channelLibrary[key].channels) || {},
      };
    });
    res.json({ success: true, library: withChannels });
  } catch (e) {
    next(e);
  }
});

/** GET JSON: script library + block overrides (workspace-scoped). */
router.get('/scripts.json', async (req, res, next) => {
  try {
    const ws = await dbService.getWorkspace(req.workspaceId);
    const { catalog, keys } = workspaceOfferBundle(ws);
    const items = dedupeLibraryItems(salesScriptsStorage.getInitialLibraryItemsFromWorkspace(ws));
    if (Array.isArray(ws.salesScriptLibraryItems) && items.length !== ws.salesScriptLibraryItems.length) {
      ws.salesScriptLibraryItems = items;
      ws.salesScriptsUpdatedAt = new Date().toISOString();
      await dbService.saveWorkspace(req.workspaceId, ws);
    }
    const overrides =
      ws && ws.salesScriptBlockOverrides && typeof ws.salesScriptBlockOverrides === 'object'
        ? ws.salesScriptBlockOverrides
        : {};
    res.json({
      success: true,
      libraryItems: items,
      blockOverrides: overrides,
      offerCatalog: catalog,
      offerKeys: keys,
    });
  } catch (e) {
    next(e);
  }
});

/** GET JSON: workspace offer catalog + merged blocks. */
router.get('/scripts/offers.json', async (req, res, next) => {
  try {
    const ws = await dbService.getWorkspace(req.workspaceId);
    const bundle = workspaceOfferBundle(ws);
    res.json({
      success: true,
      catalog: bundle.catalog,
      keys: bundle.keys,
      library: bundle.library,
      blockOverrides: ws.salesScriptBlockOverrides || {},
      usesCustomCatalog: Array.isArray(ws.salesScriptOfferCatalog) && ws.salesScriptOfferCatalog.length > 0,
    });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: replace offer catalog + scripts with an industry preset. */
router.post('/scripts/apply-preset', express.json({ limit: '64kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const presetKey = String(req.body?.presetKey || '').trim().toLowerCase();
    if (!workspaceScriptBootstrap.KNOWN_PRESET_KEYS.has(presetKey)) {
      return res.status(400).json({ success: false, error: 'Unknown script preset.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const applied = workspaceScriptBootstrap.applyScriptPresetToWorkspace(ws, presetKey);
    if (!applied.ok) {
      return res.status(400).json({ success: false, error: applied.error || 'Could not apply preset.' });
    }
    await dbService.saveWorkspace(wid, ws);
    const nextBundle = workspaceOfferBundle(ws);
    res.json({
      success: true,
      presetKey: applied.presetKey,
      catalog: nextBundle.catalog,
      library: nextBundle.library,
      blockOverrides: ws.salesScriptBlockOverrides || {},
    });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: add a workspace offer script. */
router.post('/scripts/offers', express.json({ limit: '256kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const label = String(req.body?.label || '').trim();
    if (!label) return res.status(400).json({ success: false, error: 'Offer label is required.' });
    const bundle = workspaceOfferBundle(ws);
    const keys = new Set(bundle.catalog.map((c) => c.key));
    const entry = workspaceSalesScripts.normalizeOfferCatalogEntry(
      {
        label,
        tabLabel: req.body?.tabLabel,
        key: req.body?.key,
        senderBusinessName: req.body?.senderBusinessName,
        vertical: req.body?.vertical,
        auditLink: req.body?.auditLink,
      },
      keys,
    );
    if (!entry) return res.status(400).json({ success: false, error: 'Could not create offer.' });
    const catalog = [...bundle.catalog, entry];
    ws.salesScriptOfferCatalog = catalog;
    const text = String(req.body?.text || '').trim();
    if (text) {
      const prev =
        ws.salesScriptBlockOverrides && typeof ws.salesScriptBlockOverrides === 'object'
          ? ws.salesScriptBlockOverrides
          : {};
      ws.salesScriptBlockOverrides = {
        ...prev,
        [entry.key]: salesScriptsStorage.splitOfferScriptForSave(text),
      };
    }
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    const nextBundle = workspaceOfferBundle(ws);
    res.json({ success: true, entry, catalog: nextBundle.catalog, library: nextBundle.library });
  } catch (e) {
    next(e);
  }
});

/** PATCH JSON: replace offer catalog order/labels or rename one offer. */
router.patch('/scripts/offers', express.json({ limit: '128kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    if (Array.isArray(req.body?.catalog)) {
      ws.salesScriptOfferCatalog = workspaceSalesScripts.sanitizeOfferCatalogInput(req.body.catalog);
    } else if (req.body?.key && req.body?.outreachProfile && typeof req.body.outreachProfile === 'object') {
      const key = String(req.body.key).trim();
      restoreMissingOffers(ws, [key], req.body.offer ? [req.body.offer] : []);
      const catalog = workspaceSalesScripts.materializeOfferCatalog(ws, SCRIPT_LIBRARY);
      const idx = catalog.findIndex((row) => row.key === key);
      if (idx < 0) {
        return res.status(404).json({ success: false, error: 'Offer not found.' });
      }
      catalog[idx] = workspaceSalesScripts.patchOfferOutreachFields(
        catalog[idx],
        req.body.outreachProfile,
      );
      ws.salesScriptOfferCatalog = catalog;
    } else if (req.body?.key && req.body?.label) {
      const bundle = workspaceOfferBundle(ws);
      const key = String(req.body.key).trim();
      ws.salesScriptOfferCatalog = bundle.catalog.map((row) =>
        row.key === key
          ? {
              ...row,
              label: String(req.body.label).trim().slice(0, 120) || row.label,
              tabLabel: String(req.body.tabLabel || req.body.label || row.tabLabel).trim().slice(0, 120),
            }
          : row,
      );
    } else {
      return res.status(400).json({ success: false, error: 'catalog array, key+label, or key+outreachProfile required.' });
    }
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    const nextBundle = workspaceOfferBundle(ws);
    res.json({ success: true, catalog: nextBundle.catalog, library: nextBundle.library });
  } catch (e) {
    next(e);
  }
});

/** DELETE: remove an offer from this workspace catalog. */
router.delete('/scripts/offers/:key', async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const key = String(req.params.key || '').trim();
    const bundle = workspaceOfferBundle(ws);
    const nextCatalog = bundle.catalog.filter((row) => row.key !== key);
    if (nextCatalog.length === bundle.catalog.length) {
      return res.status(404).json({ success: false, error: 'Offer not found.' });
    }
    ws.salesScriptOfferCatalog = nextCatalog;
    if (ws.salesScriptBlockOverrides && ws.salesScriptBlockOverrides[key]) {
      const overrides = { ...ws.salesScriptBlockOverrides };
      delete overrides[key];
      ws.salesScriptBlockOverrides = overrides;
    }
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    const nextBundle = workspaceOfferBundle(ws);
    res.json({ success: true, catalog: nextBundle.catalog, library: nextBundle.library });
  } catch (e) {
    next(e);
  }
});

/** GET JSON: workspaces this user can push offer scripts into, plus recent pushes. */
router.get('/scripts/push-targets.json', async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const email = workspaceService.userEmail(req);
    const targets = await scriptPush.listPushTargets(email, req.workspaceId);
    const ws = await dbService.getWorkspace(req.workspaceId);
    res.json({
      success: true,
      targets,
      recent: (Array.isArray(ws && ws.scriptPushLog) ? ws.scriptPushLog : []).slice(0, 5),
    });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: copy selected offer scripts into other workspaces this user manages. */
router.post('/scripts/push', express.json({ limit: '32kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const result = await scriptPush.pushOffers({
      email: workspaceService.userEmail(req),
      sourceWid: req.workspaceId,
      offerKeys: req.body && req.body.offerKeys,
      targetIds: req.body && req.body.targetIds,
      includeSender: !!(req.body && req.body.includeSender),
    });
    if (!result.ok) return res.status(400).json({ success: false, error: result.error });
    res.json({ success: true, offers: result.offers, results: result.results });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: AI GHL auto-outreach workflow brainstorm + prompt generator. */
router.post('/ghl/workflow-coach', express.json({ limit: '128kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const body = req.body || {};
    const userMessage = typeof body.userMessage === 'string' ? body.userMessage.trim() : '';
    const chatHistory = Array.isArray(body.chatHistory) ? body.chatHistory : [];
    const senderOfferKey = typeof body.senderOfferKey === 'string' ? body.senderOfferKey.trim() : '';
    const ws = (await dbService.getWorkspace(req.workspaceId)) || { id: req.workspaceId, members: {} };
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(req.workspaceId);
    const result = await runGhlWorkflowCoach({
      workspace: ws,
      userMessage,
      chatHistory,
      senderOfferKey,
      integrationEnv,
    });
    res.json(result);
  } catch (e) {
    next(e);
  }
});

/** POST JSON: create draft auto-outreach workflow in GHL (API) or return prompt fallback. */
router.post('/ghl/create-auto-outreach-workflow', express.json({ limit: '32kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const publish = !!(req.body && req.body.publish);
    const result = await ghlWorkflowBuilder.buildAutoOutreachWorkflow(req.workspaceId, { publish });
    res.json({ success: true, ...result });
  } catch (e) {
    if (e && e.code === 'GHL_NOT_CONFIGURED') {
      return res.status(400).json({ success: false, error: e.message, code: e.code });
    }
    next(e);
  }
});

/** POST JSON: push a free-form / coach prompt into GHL when possible. */
router.post('/ghl/create-workflow-from-prompt', express.json({ limit: '256kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const body = req.body || {};
    const result = await ghlWorkflowBuilder.buildFromPrompt(req.workspaceId, {
      name: body.name,
      prompt: body.prompt,
      publish: !!body.publish,
    });
    res.json({ success: true, ...result });
  } catch (e) {
    if (e && (e.code === 'GHL_NOT_CONFIGURED' || e.code === 'NO_PROMPT')) {
      return res.status(400).json({ success: false, error: e.message, code: e.code });
    }
    next(e);
  }
});

/** POST JSON: scrape owner URL → LLM Acquisition Blueprint (workspace-scoped GTM). */
router.post('/acquisition-blueprint', express.json({ limit: '64kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const url = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
    const result = await acquisitionBlueprint.generateAcquisitionBlueprint({
      workspace: ws,
      url,
      integrationEnv,
    });
    if (!result.success) {
      return res.status(400).json(result);
    }
    ws.acquisitionBlueprint = result.blueprint;
    await dbService.saveWorkspace(wid, ws);
    res.json({
      success: true,
      blueprint: result.blueprint,
      openRouterConfigured: isOpenRouterConfigured(integrationEnv),
      firecrawlConfigured: acquisitionBlueprint.hasFirecrawlKey(integrationEnv),
    });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: apply Acquisition Blueprint draft → offers / salesIntake / first folder GHL goal. */
router.post('/acquisition-blueprint/apply', express.json({ limit: '32kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Manage permission required.' });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const existing = ws.acquisitionBlueprint;
    if (!existing || !existing.draft) {
      return res.status(400).json({
        success: false,
        error: 'Generate an Acquisition Blueprint first.',
      });
    }
    acquisitionBlueprint.applyBlueprintToWorkspace(ws, existing);
    await dbService.saveWorkspace(wid, ws);
    let folderApplied = null;
    try {
      folderApplied = await acquisitionBlueprint.applyBlueprintToFirstFolder(
        dbService,
        wid,
        ws.acquisitionBlueprint,
      );
    } catch (_) {
      folderApplied = null;
    }
    const bundle = workspaceOfferBundle(ws);
    res.json({
      success: true,
      blueprint: acquisitionBlueprint.normalizeBlueprintDoc(ws.acquisitionBlueprint),
      salesIntake: ws.salesIntake || {},
      catalog: bundle.catalog,
      folderApplied,
    });
  } catch (e) {
    next(e);
  }
});

/** GET JSON: reach scripts (arm's / car's / computer's). */
router.get('/scripts/reach.json', async (req, res, next) => {
  try {
    const ws = await dbService.getWorkspace(req.workspaceId);
    res.json({
      success: true,
      armsReach: workspaceSalesScripts.resolveArmsReachScripts(ws, {
        facebookPosts: ARMS_REACH_FACEBOOK_SEEDS,
        referralSeed: ARMS_REACH_REFERRAL_SEED,
        defaultOwner: ARMS_REACH_DEFAULT_OWNER_PLACEHOLDER,
        defaultReferrer: ARMS_REACH_DEFAULT_REFERRER_PLACEHOLDER,
      }),
      carsReach: {
        specialties: workspaceSalesScripts.resolveCarsReachSpecialties(ws, {
          specialties: CARS_REACH_SPECIALTIES,
        }),
        saved: workspaceSalesScripts.resolveCarsReachSaved(ws),
      },
      computersReach: {
        services: workspaceSalesScripts.resolveUpworkServices(ws, UPWORK_PROPOSAL_SERVICES),
      },
    });
  } catch (e) {
    next(e);
  }
});

/** PATCH JSON: persist reach script section for this workspace. */
router.patch('/scripts/reach', express.json({ limit: '512kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const section = String(req.body?.section || '').trim();
    const data = req.body?.data;
    if (!section || !data || typeof data !== 'object') {
      return res.status(400).json({ success: false, error: 'section and data are required.' });
    }
    let patch = {};
    if (section === 'armsReach') patch = workspaceSalesScripts.sanitizeArmsReachPatch(data);
    else if (section === 'carsReach') patch = workspaceSalesScripts.sanitizeCarsReachPatch(data);
    else if (section === 'computersReach') patch = workspaceSalesScripts.sanitizeComputersReachPatch(data);
    else return res.status(400).json({ success: false, error: 'Unknown section.' });
    ws.reachScripts = workspaceSalesScripts.mergeReachScripts(ws, section, patch);
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, reachScripts: ws.reachScripts });
  } catch (e) {
    next(e);
  }
});

/** PATCH JSON: merge script textarea overrides into workspace (all members). */
router.patch('/scripts/blocks', express.json({ limit: '500kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const blocks = req.body && req.body.blocks;
    const restored = restoreMissingOffers(ws, blocks && typeof blocks === 'object' ? Object.keys(blocks) : [], req.body?.offers);
    const { keys } = workspaceOfferBundle(ws);
    const patch = workspaceSalesScripts.sanitizeBlockOverridesForCatalog(blocks, keys);
    const dropped = Object.keys(blocks && typeof blocks === 'object' ? blocks : {}).filter((k) => !keys.includes(k));
    if (dropped.length && !Object.keys(patch).length) {
      return res.status(409).json({ success: false, error: 'This offer no longer exists — reload the page.', dropped });
    }
    const prev =
      ws.salesScriptBlockOverrides && typeof ws.salesScriptBlockOverrides === 'object'
        ? ws.salesScriptBlockOverrides
        : {};
    const merged = { ...prev };
    for (const k of Object.keys(patch)) {
      merged[k] = { ...(merged[k] || {}), ...patch[k] };
    }
    ws.salesScriptBlockOverrides = merged;
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, ...(restored.length ? { restored } : {}), ...(dropped.length ? { dropped } : {}) });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: add one saved library snippet. */
router.post('/scripts/library', express.json({ limit: '256kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const { keys } = workspaceOfferBundle(ws);
    const item = normalizeLibraryItem(req.body || {}, keys);
    if (!item) return res.status(400).json({ success: false, error: 'Text required.' });
    const cur = dedupeLibraryItems(Array.isArray(ws.salesScriptLibraryItems) ? ws.salesScriptLibraryItems : []);
    const appended = appendLibraryItemIdempotent(cur, item);
    ws.salesScriptLibraryItems = appended.items;
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, item: appended.item, libraryItems: appended.items, duplicate: appended.duplicate });
  } catch (e) {
    next(e);
  }
});

/** DELETE: remove a library item by id. */
router.delete('/scripts/library/:id', async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const id = String(req.params.id || '').trim();
    const cur = Array.isArray(ws.salesScriptLibraryItems) ? ws.salesScriptLibraryItems : [];
    const nextItems = cur.filter((x) => x && String(x.id) !== id);
    if (nextItems.length === cur.length) {
      return res.status(404).json({ success: false, error: 'Not found.' });
    }
    ws.salesScriptLibraryItems = nextItems;
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, libraryItems: nextItems });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: bulk-import library items (e.g. migrate from localStorage). */
router.post('/scripts/library/import', express.json({ limit: '512kb' }), async (req, res, next) => {
  try {
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    const incoming = req.body && req.body.items;
    const { keys } = workspaceOfferBundle(ws);
    const cleaned = sanitizeLibraryItems(incoming, keys);
    const cur = dedupeLibraryItems(Array.isArray(ws.salesScriptLibraryItems) ? ws.salesScriptLibraryItems : []);
    const existingKeys = new Set(cur.map((x) => libraryItemFingerprint(x)));
    const existingIds = new Set(cur.map((x) => x && x.id).filter(Boolean));
    let n = 0;
    for (const it of cleaned) {
      const fp = libraryItemFingerprint(it);
      if (existingKeys.has(fp)) continue;
      let id = it.id;
      if (existingIds.has(id)) {
        id = `sv_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
        it.id = id;
      }
      existingIds.add(id);
      existingKeys.add(fp);
      cur.push(it);
      n += 1;
    }
    ws.salesScriptLibraryItems = cur;
    ws.salesScriptsUpdatedAt = new Date().toISOString();
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, libraryItems: cur, imported: n });
  } catch (e) {
    next(e);
  }
});

/** POST JSON: custom sidebar links (iframe or new tab). */
router.post('/menu-links', express.json({ limit: '64kb' }), async (req, res, next) => {
  try {
    if (!req.canManageWorkspace) {
      return res.status(403).json({ success: false, error: 'Only admins can change workspace settings.' });
    }
    const parsed = parseCustomMenuLinksInput(req.body && req.body.links);
    if (!parsed.ok) {
      return res.status(400).json({ success: false, error: parsed.error });
    }
    const wid = req.workspaceId;
    let ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
    ws.customMenuLinks = parsed.links;
    await dbService.saveWorkspace(wid, ws);
    res.json({ success: true, links: parsed.links });
  } catch (e) {
    next(e);
  }
});

router.get('/branding', (req, res) => res.redirect(301, '/workspace/white-label'));

const whiteLabelUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024, files: 2 },
  fileFilter: (_req, file, cb) => {
    const ok = /^image\/(jpeg|jpg|png|webp|gif)$/i.test(String(file.mimetype || ''));
    cb(ok ? null : new Error('Upload a JPEG, PNG, WebP, or GIF image.'), ok);
  },
});

/** Mirror logo / hero onto the workspace’s Review-app network brand. */
async function syncWhiteLabelToNetworkBrand(req, ws, {
  logoBuffer = null,
  removeLogo = false,
  heroBuffer = null,
  removeHero = false,
} = {}) {
  const network = await networkStore.getOrCreateNetworkForWorkspace(req.workspaceId, {
    name: (ws && ws.name && String(ws.name).trim()) || 'Referral network',
    ownerEmail: workspaceService.userEmail(req),
  });
  const brand = { ...(network.brand || {}) };
  let changed = false;

  if (removeLogo) {
    brand.logoUrl = '';
    await networkStore.deleteBrandImage(network.id, 'logo').catch(() => null);
    changed = true;
  } else if (logoBuffer && Buffer.isBuffer(logoBuffer) && logoBuffer.length) {
    const prepared = await networkBrand.prepareImage('logo', logoBuffer);
    const stamp = await networkStore.saveBrandImage(network.id, 'logo', prepared);
    brand.logoUrl = `/m/brand/${network.id}/logo?v=${Date.parse(stamp) || Date.now()}`;
    changed = true;
  }

  if (removeHero) {
    brand.heroUrl = '';
    await networkStore.deleteBrandImage(network.id, 'hero').catch(() => null);
    changed = true;
  } else if (heroBuffer && Buffer.isBuffer(heroBuffer) && heroBuffer.length) {
    const prepared = await networkBrand.prepareImage('hero', heroBuffer);
    const stamp = await networkStore.saveBrandImage(network.id, 'hero', prepared);
    brand.heroUrl = `/m/brand/${network.id}/hero?v=${Date.parse(stamp) || Date.now()}`;
    changed = true;
  }

  const appName = whiteLabel.cleanAppName(ws && ws.whiteLabel && ws.whiteLabel.appName);
  if (appName && brand.appName !== appName) {
    brand.appName = appName;
    changed = true;
  }

  if (!changed) return { network, brand };
  const saved = await networkStore.saveNetwork({ ...network, brand });
  return { network: saved, brand };
}

/** POST multipart: app name, logo, Home banner, preferred theme. */
router.post('/white-label', (req, res) => {
  if (!req.canManageWorkspace) {
    return res.status(403).json({ success: false, error: 'Only workspace admins can change white label settings.' });
  }
  whiteLabelUpload.fields([
    { name: 'logo', maxCount: 1 },
    { name: 'hero', maxCount: 1 },
  ])(req, res, async (uploadErr) => {
    if (uploadErr) {
      const msg = uploadErr.code === 'LIMIT_FILE_SIZE' ? 'That image is over 8 MB.' : uploadErr.message;
      return res.status(400).json({ success: false, error: msg || 'Could not read that image.' });
    }
    try {
      const wid = req.workspaceId;
      const ws = (await dbService.getWorkspace(wid)) || { id: wid, members: {} };
      const next = whiteLabel.settings(ws);
      const body = req.body || {};
      const files = req.files || {};
      const logoFile = files.logo && files.logo[0];
      const heroFile = files.hero && files.hero[0];
      if (Object.prototype.hasOwnProperty.call(body, 'appName')) next.appName = whiteLabel.cleanAppName(body.appName);
      if (Object.prototype.hasOwnProperty.call(body, 'preferredTheme')) {
        const theme = whiteLabel.cleanPreferredTheme(body.preferredTheme);
        // Always bump so Review-app pins go stale even when re-saving the same choice.
        next.preferredThemeAt = String(Date.now());
        next.preferredTheme = theme;
      }
      const removeLogo = body.remove_logo === 'on' || body.remove_logo === '1';
      const removeHero = body.remove_hero === 'on' || body.remove_hero === '1';
      if (logoFile && logoFile.buffer) {
        next.logoVersion = await whiteLabel.saveLogo(wid, logoFile.buffer);
      } else if (removeLogo) {
        await whiteLabel.deleteLogo(wid);
        next.logoVersion = '';
      }
      ws.whiteLabel = next;
      await dbService.saveWorkspace(wid, ws);

      const synced = await syncWhiteLabelToNetworkBrand(req, { ...ws, id: wid, whiteLabel: next }, {
        logoBuffer: logoFile && logoFile.buffer,
        removeLogo,
        heroBuffer: heroFile && heroFile.buffer,
        removeHero,
      });

      const brand = whiteLabel.brandForWorkspace({ ...ws, id: wid });
      return res.json({
        success: true,
        appName: brand.appName,
        hasLogo: brand.hasLogo,
        logoUrl: brand.logoUrl,
        iconUrl: brand.iconUrl(512),
        preferredTheme: brand.preferredTheme,
        heroUrl: (synced && synced.brand && synced.brand.heroUrl) || '',
      });
    } catch (err) {
      console.error('[white-label] save failed:', err.message);
      return res.status(500).json({ success: false, error: 'Could not save. Try a different image.' });
    }
  });
});

/** PNG buffer for the Review-app open URL (White-label + Get the app QR). */
async function reviewAppQrPng(openUrl) {
  const url = String(openUrl || '').trim() || `${getPublicBaseUrl()}/today`;
  return QRCode.toBuffer(url, {
    type: 'png',
    width: 480,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#0f172a', light: '#ffffff' },
  });
}

router.get('/white-label/qr.png', async (req, res) => {
  try {
    let openUrl = `${getPublicBaseUrl(req)}/today`;
    try {
      const app = await ensureOwnerReferralApp(req);
      if (app && app.url) openUrl = String(app.url);
    } catch (_) { /* fall back to CRM today */ }
    const png = await reviewAppQrPng(openUrl);
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'private, max-age=300');
    return res.end(png);
  } catch (err) {
    console.error('[white-label] qr.png failed:', err && err.message ? err.message : err);
    return res.status(500).end();
  }
});

router.get('/:section', async (req, res, next) => {
  try {
    const section = String(req.params.section || '').toLowerCase();
    if (!WORKSPACE_SECTION_SLUGS.has(section)) {
      return next();
    }
    const locals = await loadWorkspacePageLocals(req, { section });
    const ws = locals.workspace;
    const managerSections = new Set(['phones', 'voicemail', 'revenue', 'cadences', 'info-packs', 'audit-page', 'menu-links', 'onboarding']);
    if (managerSections.has(section) && !req.canManageWorkspace) {
      return res.redirect(302, '/workspace/team');
    }
    if (section === 'pipeline' && (!req.canManageWorkspace || !ws || !ws.id)) {
      return res.redirect(302, '/workspace/team');
    }
    if (section === 'white-label' && (!ws || !ws.id)) {
      return res.redirect(302, '/workspace/team');
    }
    const meta = WORKSPACE_SECTION_META[section] || { title: 'Workspace', description: '' };
    const inviteStatus = section === 'team' ? String((req.query && req.query.invite) || '') : '';
    const inviteEmail = section === 'team' ? String((req.query && req.query.email) || '') : '';
    const inviteLink = section === 'team' ? String((req.query && req.query.link) || '') : '';
    const renderLocals = {
      ...locals,
      title: `${meta.title} · Workspace`,
      workspaceSection: section,
      workspaceSectionTitle: meta.title,
      workspaceSectionDescription: meta.description,
      inviteStatus,
      inviteEmail,
      inviteLink,
      inviteEmailed: section === 'team' && String((req.query && req.query.emailed) || '') === '1',
      inviteEmailError: section === 'team' ? String((req.query && req.query.email_error) || '').slice(0, 300) : '',
    };
    if (section === 'pipeline') {
      const {
        GOAL_CATALOG,
        resolveRoiProfile,
      } = require('../services/workspaceRoiProfile');
      const {
        PRESET_CATALOG,
        defaultPresetForWorkspace,
      } = require('../services/pipelineColumnPresets');
      renderLocals.workspaceGoalCatalog = GOAL_CATALOG;
      renderLocals.workspaceRoiProfile = resolveRoiProfile(ws);
      renderLocals.pipelineColumnPresetCatalog = PRESET_CATALOG;
      renderLocals.workspacePipelineColumnPreset = defaultPresetForWorkspace(ws);
    }
    if (section === 'team') {
      renderLocals.roleAccess = {
        matrix: rolePermissions.resolve(ws),
        pages: rolePermissions.PAGES,
        roles: rolePermissions.EDITABLE_ROLES,
        labels: rolePermissions.ROLE_LABELS,
        hints: rolePermissions.ROLE_HINTS,
        myEmail: workspaceService.userEmail(req).toLowerCase(),
        myRole: req.workspaceRole || '',
      };
    }
    if (section === 'info-packs') {
      renderLocals.folders = await dbService.listFolders(req.workspaceId);
      renderLocals.mailPlaybooks = listPlaybooks();
      renderLocals.infoPackDefault = normalizeInfoPack(
        ws && ws.infoPackDefault ? ws.infoPackDefault : BUILTIN_DEFAULT,
      );
      renderLocals.preselectFolderKey = String((req.query && req.query.folder) || '').trim();
      renderLocals.kieImageReady = kieImageClient.isConfigured();
    }
    if (section === 'white-label') {
      renderLocals.whiteLabelSettings = whiteLabel.settings(ws);
      let appOpenUrl = `${getPublicBaseUrl(req)}/today`;
      let appOpenPath = '/today';
      let reviewHeroUrl = '';
      try {
        const app = await ensureOwnerReferralApp(req);
        if (app && app.url) {
          appOpenUrl = app.url;
          appOpenPath = app.path || appOpenPath;
        }
        if (app && app.network && app.network.brand && app.network.brand.heroUrl) {
          reviewHeroUrl = String(app.network.brand.heroUrl);
        }
      } catch (err) {
        console.warn('[white-label] review app link unavailable:', err.message);
      }
      renderLocals.appOpenUrl = appOpenUrl;
      renderLocals.appOpenPath = appOpenPath;
      renderLocals.reviewHeroUrl = reviewHeroUrl;
      renderLocals.reviewAppHost = String(appOpenUrl || '').replace(/^https?:\/\//, '');
      // Inline QR so the White-label page never depends on a second /qr.png fetch
      // (auth redirects / empty 500s show as a broken image icon in that slot).
      try {
        const png = await reviewAppQrPng(appOpenUrl);
        renderLocals.reviewAppQrDataUrl = `data:image/png;base64,${png.toString('base64')}`;
      } catch (err) {
        console.warn('[white-label] inline QR unavailable:', err.message);
        renderLocals.reviewAppQrDataUrl = '';
      }
    }
    if (section === 'ai-apps') {
      renderLocals.currentUserEmail = workspaceService.userEmail(req);
      renderLocals.aiAppDisconnected = String((req.query && req.query.disconnected) || '') === '1';
    }
    if (section === 'audit-page') {
      renderLocals.auditLandingPage = normalizeAuditLanding(
        ws && ws.auditLandingPage ? ws.auditLandingPage : DEFAULT_AUDIT_LANDING,
      );
    }
    if (section === 'onboarding') {
      const { ready } = await onboardingDrip.workspaceEmailEnv(req.workspaceId);
      renderLocals.onboardingEditor = {
        config: onboardingConfig.onboardingForWorkspace(ws),
        defaults: onboardingConfig.normalizeOnboarding(onboardingConfig.DEFAULT_ONBOARDING),
        events: onboardingConfig.ACTIVATION_EVENTS,
        links: onboardingConfig.SUGGESTED_LINKS,
        placeholders: onboardingConfig.PLACEHOLDERS,
        maxSteps: onboardingConfig.MAX_STEPS,
        emailReady: ready,
        members: ws && ws.id ? await onboardingDrip.memberStatuses(ws) : [],
      };
    }
    res.render('workspace', renderLocals);
  } catch (e) {
    next(e);
  }
});

module.exports = router;
