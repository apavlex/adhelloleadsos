/**
 * Per-workspace API keys and URLs. Same resolved values apply to every member (owner, admin, SDR, viewer).
 * Resolution for SHARED_GROUPS (scrapers, enrichers, AI, Lob, Instantly — not CRM/SMS/email):
 *   1) this workspace's own key
 *   2) other workspaces with the same owner (so AdHello ↔ HomeElk share BetterContact, Lob, etc.)
 *   3) AdHello agency workspace (slug adhello-agency / SHARED_INTEGRATIONS_WORKSPACE_ID)
 *   4) process.env
 */

const dbService = require('./database');
const tregSearchMode = require('./tregSearchMode');
const { emailAliases } = require('./workspaceService');
const { decryptIntegrations, encryptIntegrations, isEncryptionAvailable } = require('./workspaceIntegrationSecrets');

/** Keys stored in encrypted blob (plain object before encrypt). */
const INTEGRATION_FIELDS = [
  'rapidapiKey',
  'rapidapiHost',
  'rapidapiLocalBusinessEndpoint',
  'rapidapiSearchQueryParam',
  'rapidapiSearchLimitParam',
  'rapidapiWebsiteKey',
  'rapidapiWebsiteHost',
  'rapidapiWebsiteEndpoint',
  'rapidapiWebsiteUrlParam',
  'rapidapiWebsiteMethod',
  'apifyApiToken',
  'outscraperApiKey',
  'outscraperApiBase',
  'searchapiApiKey',
  'serpapiApiKey',
  'mapsSearchPrimary',
  'contactEnrichPrimary',
  'firecrawlApiKey',
  'oxylabsUsername',
  'oxylabsPassword',
  'enrichPrimary',
  'crawl4aiBaseUrl',
  'crawl4aiApiToken',
  'bettercontactApiKey',
  'moltsetsApiKey',
  'moltsetsApiBase',
  'permitStackApiKey',
  'pagespeedApiKey',
  'dataforseoLogin',
  'dataforseoApiPassword',
  'ghlApiKey',
  'ghlLocationId',
  'ghlCompanyId',
  'ghlAgencyApiKey',
  'ghlSnapshotId',
  'ghlWebhookSecret',
  'ghlEmailFrom',
  'ghlSmsFromNumber',
  'instantlyApiKey',
  'instantlyWebhookSecret',
  'lobApiKey',
  'lobFromName',
  'lobFromAddressLine1',
  'lobFromCity',
  'lobFromState',
  'lobFromZip',
  'lobPostcardFrontUrl',
  'lobPostcardBackUrl',
  'lobLetterPdfUrl',
  'commsApiKey',
  'commsWebhookSecret',
  'commsDefaultChannel',
  'saperlyApiKey',
  'saperlyFromNumberId',
  'saperlyWebhookSecret',
  'tikhubApiKey',
  'tikhubApiBase',
  'monidApiKey',
  'monidApiBase',
  'openrouterApiKey',
  'openrouterModel',
  'xaiApiKey',
  'xaiModel',
  'smsPrimary',
  'tregToken',
];

/** Map stored field → process.env name used by provider clients */
const FIELD_TO_ENV = {
  rapidapiKey: 'RAPIDAPI_KEY',
  rapidapiHost: 'RAPIDAPI_HOST',
  rapidapiLocalBusinessEndpoint: 'RAPIDAPI_LOCAL_BUSINESS_ENDPOINT',
  rapidapiSearchQueryParam: 'RAPIDAPI_SEARCH_QUERY_PARAM',
  rapidapiSearchLimitParam: 'RAPIDAPI_SEARCH_LIMIT_PARAM',
  rapidapiWebsiteKey: 'RAPIDAPI_WEBSITE_KEY',
  rapidapiWebsiteHost: 'RAPIDAPI_WEBSITE_HOST',
  rapidapiWebsiteEndpoint: 'RAPIDAPI_WEBSITE_ENDPOINT',
  rapidapiWebsiteUrlParam: 'RAPIDAPI_WEBSITE_URL_PARAM',
  rapidapiWebsiteMethod: 'RAPIDAPI_WEBSITE_METHOD',
  apifyApiToken: 'APIFY_API_TOKEN',
  outscraperApiKey: 'OUTSCRAPER_API_KEY',
  outscraperApiBase: 'OUTSCRAPER_API_BASE',
  searchapiApiKey: 'SEARCHAPI_API_KEY',
  serpapiApiKey: 'SERPAPI_API_KEY',
  mapsSearchPrimary: 'SEARCH_MAPS_PRIMARY',
  contactEnrichPrimary: 'CONTACT_ENRICH_PRIMARY',
  firecrawlApiKey: 'FIRECRAWL_API_KEY',
  oxylabsUsername: 'OXYLABS_USERNAME',
  oxylabsPassword: 'OXYLABS_PASSWORD',
  enrichPrimary: 'ENRICH_PRIMARY',
  crawl4aiBaseUrl: 'CRAWL4AI_BASE_URL',
  crawl4aiApiToken: 'CRAWL4AI_API_TOKEN',
  bettercontactApiKey: 'BETTERCONTACT_API_KEY',
  moltsetsApiKey: 'MOLTSETS_API_KEY',
  moltsetsApiBase: 'MOLTSETS_API_BASE',
  permitStackApiKey: 'PERMITSTACK_API_KEY',
  pagespeedApiKey: 'PAGESPEED_API_KEY',
  dataforseoLogin: 'DATAFORSEO_LOGIN',
  dataforseoApiPassword: 'DATAFORSEO_API_PASSWORD',
  ghlApiKey: 'GHL_API_KEY',
  ghlLocationId: 'GHL_LOCATION_ID',
  ghlCompanyId: 'GHL_COMPANY_ID',
  ghlAgencyApiKey: 'GHL_AGENCY_API_KEY',
  ghlSnapshotId: 'GHL_SNAPSHOT_ID',
  ghlWebhookSecret: 'GHL_WEBHOOK_SECRET',
  ghlEmailFrom: 'GHL_EMAIL_FROM',
  ghlSmsFromNumber: 'GHL_SMS_FROM_NUMBER',
  instantlyApiKey: 'INSTANTLY_API_KEY',
  instantlyWebhookSecret: 'INSTANTLY_WEBHOOK_SECRET',
  lobApiKey: 'LOB_API_KEY',
  lobFromName: 'LOB_FROM_NAME',
  lobFromAddressLine1: 'LOB_FROM_ADDRESS_LINE1',
  lobFromCity: 'LOB_FROM_CITY',
  lobFromState: 'LOB_FROM_STATE',
  lobFromZip: 'LOB_FROM_ZIP',
  lobPostcardFrontUrl: 'LOB_POSTCARD_FRONT_URL',
  lobPostcardBackUrl: 'LOB_POSTCARD_BACK_URL',
  lobLetterPdfUrl: 'LOB_LETTER_PDF_URL',
  commsApiKey: 'COMMS_API_KEY',
  commsWebhookSecret: 'COMMS_WEBHOOK_SECRET',
  commsDefaultChannel: 'COMMS_DEFAULT_CHANNEL',
  saperlyApiKey: 'SAPERLY_API_KEY',
  saperlyFromNumberId: 'SAPERLY_FROM_NUMBER_ID',
  saperlyWebhookSecret: 'SAPERLY_WEBHOOK_SECRET',
  tikhubApiKey: 'TIKHUB_API_KEY',
  tikhubApiBase: 'TIKHUB_API_BASE',
  monidApiKey: 'MONID_API_KEY',
  monidApiBase: 'MONID_API_BASE',
  openrouterApiKey: 'OPENROUTER_API_KEY',
  openrouterModel: 'OPENROUTER_MODEL',
  xaiApiKey: 'XAI_API_KEY',
  xaiModel: 'XAI_MODEL',
  smsPrimary: 'SMS_PRIMARY',
  tregToken: 'TREG_TOKEN',
};

/**
 * Decrypt workspace.integrationsCipher into a field object, or {}.
 * @param {object|null} workspace
 */
function decryptedFromWorkspace(workspace) {
  if (!workspace || !workspace.integrationsCipher) return {};
  const dec = decryptIntegrations(workspace.integrationsCipher);
  if (!dec || typeof dec !== 'object') return {};
  return dec;
}

/**
 * Merge workspace secrets with process.env for use as a flat env-like object.
 * Workspace non-empty string wins for each mapped field.
 * @param {string} [workspaceId]
 * @returns {Promise<Record<string, string>>}
 */
async function getResolvedIntegrationEnv(workspaceId) {
  const wid = workspaceId || 'default';
  const ws = await dbService.getWorkspace(wid);
  const own = decryptedFromWorkspace(ws);
  let fromWs = own;
  if (ws && !ws.isDemo) {
    const ownerShared = await ownerSiblingSharedFields(wid, ws);
    const agencyShared = await sharedSource(wid);
    fromWs = withSharedKeys(withSharedKeys(own, ownerShared), agencyShared);
  }
  const out = {};
  for (const field of INTEGRATION_FIELDS) {
    const envName = FIELD_TO_ENV[field];
    const v = fromWs[field];
    if (typeof v === 'string' && v.trim()) {
      out[envName] = v.trim();
    } else {
      const ev = process.env[envName];
      out[envName] = typeof ev === 'string' ? ev : ev != null ? String(ev) : '';
    }
  }
  if (ws && ws.isDemo) {
    // Non-empty so ghlClient doesn't fall back to the server's real keys; providers reject it.
    for (const envName of DEMO_BLOCKED_ENV) out[envName] = 'demo-disabled';
    out.DEMO_WORKSPACE = '1';
  } else if (ws && ws.trial && !ws.trial.activatedAt) {
    // Trials may text/email/mail with their own accounts, never with shared/agency keys.
    for (const field of INTEGRATION_FIELDS) {
      const envName = FIELD_TO_ENV[field];
      if (!DEMO_BLOCKED_ENV.includes(envName)) continue;
      const v = own[field];
      if (!(typeof v === 'string' && v.trim())) out[envName] = TRIAL_DISABLED;
    }
  }
  try {
    tregSearchMode.applyToEnv(wid, out, ws);
  } catch (err) {
    out.SEARCH_ENGINE = 'default';
    if (wid) out.ADHELLO_WORKSPACE_ID = String(wid);
    console.warn('[integrations] search engine preference unread:', err && err.message ? err.message : err);
  }
  return out;
}

const TRIAL_DISABLED = 'trial-disabled';

/**
 * Lead search, scraping, AI, Lob, and Instantly keys workspaces borrow when they have none.
 * Each group is all-or-nothing so a workspace's own key is never paired with another host/endpoint.
 * CRM, SMS, and email stay per-workspace (different locations / from-numbers).
 * Lob design URLs stay per-workspace (brand art); Instantly webhook secrets stay per-workspace.
 */
const SHARED_GROUPS = [
  ['rapidapiKey', 'rapidapiHost', 'rapidapiLocalBusinessEndpoint', 'rapidapiSearchQueryParam', 'rapidapiSearchLimitParam'],
  ['rapidapiWebsiteKey', 'rapidapiWebsiteHost', 'rapidapiWebsiteEndpoint', 'rapidapiWebsiteUrlParam', 'rapidapiWebsiteMethod'],
  ['apifyApiToken'],
  ['outscraperApiKey', 'outscraperApiBase'],
  ['searchapiApiKey'],
  ['serpapiApiKey'],
  ['firecrawlApiKey'],
  ['oxylabsUsername', 'oxylabsPassword'],
  ['crawl4aiBaseUrl', 'crawl4aiApiToken'],
  ['bettercontactApiKey'],
  ['moltsetsApiKey', 'moltsetsApiBase'],
  ['permitStackApiKey'],
  ['pagespeedApiKey'],
  ['dataforseoLogin', 'dataforseoApiPassword'],
  ['tikhubApiKey', 'tikhubApiBase'],
  ['monidApiKey', 'monidApiBase'],
  ['openrouterApiKey', 'openrouterModel'],
  ['xaiApiKey', 'xaiModel'],
  ['tregToken'],
  ['instantlyApiKey'],
  ['lobApiKey', 'lobFromName', 'lobFromAddressLine1', 'lobFromCity', 'lobFromState', 'lobFromZip'],
];

const SHARED_SOURCE_SLUG = 'adhello-agency';
const SHARED_CACHE_MS = 30000;
let sharedCache = null;
/** @type {{ at: number, byOwner: Map<string, Record<string, string>|null> }|null} */
let ownerSharedCache = null;

function hasValue(v) {
  return typeof v === 'string' && v.trim() !== '';
}

function ownersMatch(a, b) {
  const left = emailAliases(a);
  const right = new Set(emailAliases(b));
  if (!left.length || !right.size) return false;
  return left.some((em) => right.has(em));
}

function clearSharedCaches() {
  sharedCache = null;
  ownerSharedCache = null;
}

/** Agency workspace id + decrypted keys, or null. Cached briefly; cleared when any workspace saves keys. */
async function loadSharedSource() {
  if (sharedCache && Date.now() - sharedCache.at < SHARED_CACHE_MS) return sharedCache.value;
  let value = null;
  try {
    const wid =
      String(process.env.SHARED_INTEGRATIONS_WORKSPACE_ID || '').trim() ||
      (await dbService.getWorkspaceIdForSlug(SHARED_SOURCE_SLUG));
    const ws = wid ? await dbService.getWorkspace(wid) : null;
    if (ws && !ws.archivedAt) value = { workspaceId: wid, fields: decryptedFromWorkspace(ws) };
  } catch (e) {
    console.warn('[workspaceIntegrations] shared keys unavailable:', e && e.message);
  }
  sharedCache = { at: Date.now(), value };
  return value;
}

async function sharedSource(workspaceId) {
  const src = await loadSharedSource();
  return src && src.workspaceId !== workspaceId ? src.fields : null;
}

/**
 * Merge SHARED_GROUPS from other workspaces owned by the same person.
 * @param {string} workspaceId
 * @param {object} [workspaceDoc] optional already-loaded workspace
 * @returns {Promise<Record<string, string>|null>}
 */
async function ownerSiblingSharedFields(workspaceId, workspaceDoc) {
  const wid = workspaceId || 'default';
  const ws = workspaceDoc || (await dbService.getWorkspace(wid));
  const owner = String((ws && ws.ownerUserId) || '')
    .trim()
    .toLowerCase();
  if (!owner) return null;

  if (
    ownerSharedCache &&
    Date.now() - ownerSharedCache.at < SHARED_CACHE_MS &&
    ownerSharedCache.byOwner &&
    ownerSharedCache.byOwner.has(owner)
  ) {
    return ownerSharedCache.byOwner.get(owner) || null;
  }

  let merged = {};
  try {
    const ids = await dbService.listWorkspaceIds();
    for (const id of ids) {
      if (!id || id === wid) continue;
      // eslint-disable-next-line no-await-in-loop
      const other = await dbService.getWorkspace(id);
      if (!other || other.isDemo || other.archivedAt) continue;
      if (!ownersMatch(owner, other.ownerUserId)) continue;
      merged = withSharedKeys(merged, decryptedFromWorkspace(other));
    }
  } catch (e) {
    console.warn('[workspaceIntegrations] owner shared keys unavailable:', e && e.message);
    merged = {};
  }

  const value = Object.keys(merged).some((k) => hasValue(merged[k])) ? merged : null;
  if (!ownerSharedCache || Date.now() - ownerSharedCache.at >= SHARED_CACHE_MS) {
    ownerSharedCache = { at: Date.now(), byOwner: new Map() };
  }
  ownerSharedCache.byOwner.set(owner, value);
  return value;
}

/**
 * AdHello admin agency workspace keys (slug `adhello-agency` or
 * SHARED_INTEGRATIONS_WORKSPACE_ID), always — even when the caller is that workspace.
 * Used when a feature must bill/run on the platform Outscraper (etc.) key.
 * @returns {Promise<{ workspaceId: string, fields: Record<string, string> }|null>}
 */
async function getAgencySharedSource() {
  return loadSharedSource();
}

/**
 * Resolve selected integration fields from the AdHello agency workspace, then process.env.
 * Does not blend in the caller's workspace keys — platform-owned providers only.
 * @param {string[]} fieldNames INTEGRATION_FIELDS keys, e.g. ['outscraperApiKey','outscraperApiBase']
 * @returns {Promise<Record<string, string>>} env-style map (OUTSCRAPER_API_KEY, …)
 */
async function resolveAgencyProviderEnv(fieldNames) {
  const names = Array.isArray(fieldNames) ? fieldNames : [];
  const src = await loadSharedSource();
  const fields = (src && src.fields) || {};
  const out = {};
  for (const field of names) {
    const envName = FIELD_TO_ENV[field];
    if (!envName) continue;
    const fromAgency = fields[field];
    if (typeof fromAgency === 'string' && fromAgency.trim()) {
      out[envName] = fromAgency.trim();
      continue;
    }
    const fromProcess = process.env[envName];
    out[envName] = typeof fromProcess === 'string' ? fromProcess.trim() : '';
  }
  if (src && src.workspaceId) out.AGENCY_SHARED_WORKSPACE_ID = src.workspaceId;
  return out;
}

function withSharedKeys(own, shared) {
  if (!shared) return own;
  const out = { ...own };
  SHARED_GROUPS.forEach((group) => {
    if (group.some((f) => hasValue(own[f]))) return;
    group.forEach((f) => {
      if (hasValue(shared[f])) out[f] = shared[f];
    });
  });
  return out;
}

/** Labels of providers this workspace is borrowing from owner siblings or the agency workspace. */
async function sharedProvidersFor(workspaceId) {
  const wid = workspaceId || 'default';
  const ws = await dbService.getWorkspace(wid);
  if (!ws || ws.isDemo) return [];
  const own = decryptedFromWorkspace(ws);
  const ownerShared = await ownerSiblingSharedFields(wid, ws);
  const agencyShared = await sharedSource(wid);
  const pooled = withSharedKeys(withSharedKeys({}, ownerShared), agencyShared);
  if (!Object.keys(pooled).length) return [];
  const labels = {
    rapidapiKey: 'RapidAPI (Maps)',
    rapidapiWebsiteKey: 'RapidAPI (website)',
    apifyApiToken: 'Apify',
    outscraperApiKey: 'Outscraper',
    searchapiApiKey: 'SearchAPI.io',
    serpapiApiKey: 'SerpAPI',
    firecrawlApiKey: 'Firecrawl',
    oxylabsUsername: 'Oxylabs',
    crawl4aiBaseUrl: 'Crawl4AI',
    bettercontactApiKey: 'BetterContact',
    moltsetsApiKey: 'MoltSets',
    permitStackApiKey: 'PermitStack',
    pagespeedApiKey: 'PageSpeed',
    dataforseoLogin: 'DataForSEO',
    tikhubApiKey: 'TikHub',
    monidApiKey: 'Monid',
    openrouterApiKey: 'OpenRouter AI',
    xaiApiKey: 'xAI / Grok',
    tregToken: 'Treg',
    instantlyApiKey: 'Instantly',
    lobApiKey: 'Lob',
  };
  return SHARED_GROUPS.filter((group) => !group.some((f) => hasValue(own[f])) && hasValue(pooled[group[0]])).map(
    (group) => labels[group[0]] || group[0],
  );
}

/** Messaging / CRM credentials a demo workspace must never use (fake leads, client-facing demos). */
const DEMO_BLOCKED_ENV = [
  'GHL_API_KEY',
  'GHL_LOCATION_ID',
  'GHL_AGENCY_API_KEY',
  'GHL_COMPANY_ID',
  'GHL_SMS_FROM_NUMBER',
  'GHL_EMAIL_FROM',
  'INSTANTLY_API_KEY',
  'COMMS_API_KEY',
  'SAPERLY_API_KEY',
  'LOB_API_KEY',
];

/**
 * Build next encrypted payload from POST body + existing secrets (empty field = keep previous).
 * @param {object} existingPlain
 * @param {object} body — trimmed strings from form
 */
function mergeIntegrationUpdates(existingPlain, body) {
  const next = { ...(existingPlain || {}) };
  for (const field of INTEGRATION_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(body, field)) continue;
    const raw = body[field];
    if (raw == null) continue;
    let s = String(raw).trim();
    if (s === '') continue;
    // Location IDs must not contain spaces (pasted values sometimes include them).
    if (field === 'ghlLocationId') s = s.replace(/\s+/g, '');
    next[field] = s;
  }
  return next;
}

/**
 * Explicit clear: set field to empty in `next` when body has `field_clear=1` (checkbox).
 * @param {object} existingPlain
 * @param {object} body
 */
function applyClears(existingPlain, body) {
  const next = { ...(existingPlain || {}) };
  for (const field of INTEGRATION_FIELDS) {
    const clearKey = `${field}_clear`;
    if (body[clearKey] === '1' || body[clearKey] === 'on') {
      delete next[field];
    }
  }
  return next;
}

async function saveWorkspaceIntegrations(workspaceId, plain) {
  const wid = workspaceId || 'default';
  const ws = (await dbService.getWorkspace(wid)) || { id: wid };
  const cipher = encryptIntegrations(plain);
  await dbService.saveWorkspace(wid, {
    ...ws,
    integrationsCipher: cipher,
    integrationsUpdatedAt: new Date().toISOString(),
  });
  clearSharedCaches();
}

/**
 * Masks for UI: which keys are set (no lengths leaked beyond "set").
 */
function integrationMasks(workspace) {
  const p = decryptedFromWorkspace(workspace);
  const masks = {};
  /** Only mask values that are secrets; show plain text for hosts/URLs/param names. */
  const maskSecret = new Set([
    'rapidapiKey',
    'rapidapiWebsiteKey',
    'apifyApiToken',
    'outscraperApiKey',
    'searchapiApiKey',
    'serpapiApiKey',
    'firecrawlApiKey',
    'oxylabsPassword',
    'crawl4aiApiToken',
    'bettercontactApiKey',
    'moltsetsApiKey',
    'permitStackApiKey',
    'pagespeedApiKey',
    'dataforseoApiPassword',
    'ghlApiKey',
    'ghlAgencyApiKey',
    'instantlyApiKey',
    'instantlyWebhookSecret',
    'ghlWebhookSecret',
    'lobApiKey',
    'commsApiKey',
    'commsWebhookSecret',
    'saperlyApiKey',
    'saperlyWebhookSecret',
    'tikhubApiKey',
    'monidApiKey',
    'openrouterApiKey',
    'xaiApiKey',
    'tregToken',
  ]);
  for (const field of INTEGRATION_FIELDS) {
    const raw = p[field];
    const trimmed = raw != null ? String(raw).trim() : '';
    if (!trimmed) {
      masks[field] = '';
      continue;
    }
    masks[field] = maskSecret.has(field) ? '••••••••' : trimmed;
  }
  return masks;
}

/** @returns {'empty'|'locked'|'decrypt_failed'|'ok'} */
function integrationsStorageState(workspace) {
  if (!workspace || !workspace.integrationsCipher) return 'empty';
  if (!isEncryptionAvailable()) return 'locked';
  const dec = decryptIntegrations(workspace.integrationsCipher);
  if (dec === null) return 'decrypt_failed';
  return 'ok';
}

/**
 * Resolve workspace id from a GHL sub-account location id (stored in integrations).
 * @param {string} locationId
 * @returns {Promise<string|null>}
 */
async function findWorkspaceIdByGhlLocationId(locationId) {
  const loc = String(locationId || '').trim();
  if (!loc) return null;
  const ids = await dbService.listWorkspaceIds();
  for (const wid of ids) {
  // eslint-disable-next-line no-await-in-loop
    const env = await getResolvedIntegrationEnv(wid);
    const configured = String(env.GHL_LOCATION_ID || '').trim();
    if (configured && configured === loc) return wid;
  }
  const envDefault = await getResolvedIntegrationEnv('default');
  if (String(envDefault.GHL_LOCATION_ID || '').trim() === loc) return 'default';
  return null;
}

async function findWorkspaceIdByGhlWebhookSecret(token) {
  const t = String(token || '').trim();
  if (t.length < 8) return null;
  const ids = await dbService.listWorkspaceIds();
  for (const wid of ids) {
    // eslint-disable-next-line no-await-in-loop
    const ws = await dbService.getWorkspace(wid);
    const secret = String(decryptedFromWorkspace(ws).ghlWebhookSecret || '').trim();
    if (secret && secret === t) return wid;
  }
  return null;
}

async function findWorkspaceIdByInstantlyWebhookSecret(token) {
  const t = String(token || '').trim();
  if (t.length < 8) return null;
  const ids = await dbService.listWorkspaceIds();
  for (const wid of ids) {
    // eslint-disable-next-line no-await-in-loop
    const ws = await dbService.getWorkspace(wid);
    const secret = String(decryptedFromWorkspace(ws).instantlyWebhookSecret || '').trim();
    if (secret && secret === t) return wid;
  }
  return null;
}

module.exports = {
  INTEGRATION_FIELDS,
  findWorkspaceIdByGhlWebhookSecret,
  findWorkspaceIdByInstantlyWebhookSecret,
  FIELD_TO_ENV,
  decryptedFromWorkspace,
  getResolvedIntegrationEnv,
  getAgencySharedSource,
  resolveAgencyProviderEnv,
  sharedProvidersFor,
  SHARED_GROUPS,
  SHARED_SOURCE_SLUG,
  mergeIntegrationUpdates,
  applyClears,
  saveWorkspaceIntegrations,
  integrationMasks,
  integrationsStorageState,
  isEncryptionAvailable,
  encryptIntegrations,
  findWorkspaceIdByGhlLocationId,
};
