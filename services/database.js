const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const { clampPipelineStage, PIPELINE_SCHEMA_VERSION } = require('./pipelineConstants');
const {
  normalizeEmail,
  normalizeDomain,
  normalizePhone,
  normalizeName,
  normalizeGeo,
  computeDedupeKey,
  findExistingLead,
  leadMapsPlaceKey,
  shouldResyncIngestSource,
  shouldApplyIncomingFolderKey,
} = require('./leadDedupe');
const { normalizeLeadForPanel } = require('./leadPanelNormalize');
const { applyLoyaltyProgramOverwrite } = require('./loyaltyProgramNormalize');
const { mergeContactLists } = require('./leadEmailContacts');
const { normalizeWorkspaceAccentHex } = require('../lib/workspaceAccent');
const { isLeadRunJobStale } = require('./leadRunProgress');

const TAG_COLOR_PALETTE = ['#EAB308', '#3B82F6', '#10B981', '#F43F5E', '#8B5CF6', '#F97316', '#06B6D4', '#EC4899'];

function normalizeTagColor(raw, fallback) {
  return normalizeWorkspaceAccentHex(raw) || (fallback ? normalizeWorkspaceAccentHex(fallback) : null) || '#94A3B8';
}

// ── SQLite setup ──────────────────────────────────────────────────────────────
function resolveDbDir() {
  const custom = process.env.APP_DATA_DIR && String(process.env.APP_DATA_DIR).trim();
  return custom ? path.resolve(custom) : path.join(__dirname, '..', 'data');
}

const DB_DIR = resolveDbDir();
if (!fs.existsSync(DB_DIR)) {
  fs.mkdirSync(DB_DIR, { recursive: true });
}
const DB_PATH = path.join(DB_DIR, 'app.db');

/**
 * Workspace lead list cache — warms after Today / first nav so sidebar hops stay fast.
 * Every lead row write/delete goes through kvSet/kvDelete, which patch the cached lists in place,
 * so the TTL only bounds how long an accidental in-place mutation of a cached lead can linger.
 */
const LEADS_LIST_CACHE_TTL_MS = Math.max(
  1000,
  parseInt(process.env.LEADS_LIST_CACHE_TTL_MS || '600000', 10) || 600000,
);
const _leadsListCache = new Map();
/** In-flight cold scans — workspace switch warm + landing page share one SQLite pass. */
const _leadsListInflight = new Map();
const LEGACY_DEFAULT_WORKSPACE_KEY = 'sys:legacy_default_workspace_id';

function isLeadStorageKey(key) {
  return typeof key === 'string' && /^lead:/i.test(key);
}

/** Cheap prefilter for Engagement inbox — avoids full-workspace JSON.parse on cold hops. */
function leadLikelyHasEngagement(lead) {
  if (!lead || typeof lead !== 'object') return false;
  if (Array.isArray(lead.inboundEvents) && lead.inboundEvents.length) return true;
  const sig = lead.engagementSignals;
  if (sig && typeof sig === 'object') {
    if (sig.lastSignalAt) return true;
    if (
      sig.smsRepliedAt ||
      sig.emailRepliedAt ||
      sig.emailOpenedAt ||
      sig.linkClickedAt ||
      sig.auditOpenedAt ||
      sig.mailScannedAt
    ) {
      return true;
    }
  }
  const updates = lead.updates;
  if (Array.isArray(updates)) {
    for (let i = 0; i < updates.length; i++) {
      const u = updates[i];
      if (u && u.type === 'engagement_signal') return true;
    }
  }
  return false;
}

/** Cheap prefilter for Activity feed — skips empty prospects. */
function leadLikelyHasActivityTail(lead) {
  if (!lead || typeof lead !== 'object') return false;
  if (Array.isArray(lead.updates) && lead.updates.length) return true;
  if (Array.isArray(lead.logs) && lead.logs.length) return true;
  if (Array.isArray(lead.inboundEvents) && lead.inboundEvents.length) return true;
  return false;
}

/**
 * Sort key for newest-first lead lists.
 * - Legacy/test keys: `lead:<decimal ms>`
 * - Production saveLead keys: `lead:${Date.now().toString(36)}${random6}`
 */
function leadKeySortTs(key) {
  const raw = String(String(key || '').split(':')[1] || '');
  if (/^\d+$/.test(raw)) {
    const ts = parseInt(raw, 10);
    return Number.isFinite(ts) ? ts : 0;
  }
  // Base36 epoch ms is 8 chars through ~2059; random suffix is appended after.
  if (/^[0-9a-z]{8,}$/i.test(raw)) {
    const ts = parseInt(raw.slice(0, 8), 36);
    return Number.isFinite(ts) ? ts : 0;
  }
  return 0;
}

/** Legacy `default`/empty lead workspace → alias id (same rule as getAllLeads filtering). */
function normalizeLeadWorkspaceWithAlias(leadWorkspaceId, aliasStr) {
  const x = leadWorkspaceId || 'default';
  if ((x === 'default' || x === '') && aliasStr) return aliasStr;
  return x;
}

function readLegacyDefaultAlias() {
  const aliasVal = kvGet(LEGACY_DEFAULT_WORKSPACE_KEY);
  return typeof aliasVal === 'string' ? aliasVal.trim() : '';
}

/** O(1) key → index lookup for warm list-cache patches (enrichment of 1k+ leads). */
function rebuildLeadsByKey(entry) {
  const byKey = new Map();
  const leads = entry.leads;
  for (let i = 0; i < leads.length; i++) {
    const l = leads[i];
    if (l && l.key) byKey.set(l.key, i);
  }
  entry.byKey = byKey;
  return byKey;
}

function leadsByKeyFor(entry) {
  if (entry.byKey instanceof Map && entry.byKey.size === entry.leads.length) return entry.byKey;
  return rebuildLeadsByKey(entry);
}

/**
 * Keep cached workspace lead lists in sync with a lead row write (value = stored JSON) or delete (null).
 * @param {string} key
 * @param {string|null} value
 * @param {object|null} [parsedHint] already-parsed lead object — skips a second JSON.parse on hot write paths
 */
function patchLeadsListCacheForRow(key, value, parsedHint) {
  if (_leadsListCache.size === 0) return;
  let parsed = null;
  if (value != null) {
    if (parsedHint && typeof parsedHint === 'object') {
      parsed = parsedHint;
    } else {
      try {
        parsed = typeof value === 'string' ? JSON.parse(value) : value;
      } catch {
        parsed = null;
      }
    }
    if (!parsed || typeof parsed !== 'object') parsed = null;
  }
  const targetWid = parsed ? normalizeLeadWorkspaceWithAlias(parsed.workspaceId, readLegacyDefaultAlias()) : null;
  for (const [wid, entry] of _leadsListCache) {
    const leads = entry.leads;
    const byKey = leadsByKeyFor(entry);
    const idx = byKey.has(key) ? byKey.get(key) : -1;
    if (wid === targetWid) {
      // Match JSON.parse(JSON.stringify(lead)) shape — drop undefined so hint objects equal cold scans.
      const row = { ...parsed, key, workspaceId: wid };
      for (const k of Object.keys(row)) {
        if (row[k] === undefined) delete row[k];
      }
      if (idx >= 0) {
        leads[idx] = row;
      } else {
        const ts = leadKeySortTs(key);
        let at = leads.findIndex((l) => leadKeySortTs(l.key) < ts);
        if (at < 0) at = leads.length;
        leads.splice(at, 0, row);
        rebuildLeadsByKey(entry);
      }
    } else if (idx >= 0) {
      leads.splice(idx, 1);
      rebuildLeadsByKey(entry);
    }
  }
}

function onKvWrite(key, value, parsedHint) {
  if (key === LEGACY_DEFAULT_WORKSPACE_KEY) {
    _leadsListCache.clear();
    return;
  }
  if (isLeadStorageKey(key)) patchLeadsListCacheForRow(key, value, parsedHint);
}

function getPersistenceStats() {
  let dbSizeBytes = 0;
  let dbExists = false;
  try {
    dbExists = fs.existsSync(DB_PATH);
    if (dbExists) dbSizeBytes = fs.statSync(DB_PATH).size;
  } catch {
    /* ignore */
  }
  let kvCount = 0;
  let leadKeyCount = 0;
  try {
    const row = sqlite.prepare('SELECT COUNT(*) AS c FROM kv').get();
    kvCount = row && row.c != null ? row.c : 0;
    leadKeyCount = kvList('lead:').length;
  } catch {
    /* db not ready */
  }
  return {
    dbDir: DB_DIR,
    dbPath: DB_PATH,
    dbExists,
    dbSizeBytes,
    kvCount,
    leadKeyCount,
  };
}

const sqlite = new Database(DB_PATH);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
// Enrichment / search can write hundreds of lead rows; wait briefly instead of failing under load.
sqlite.pragma('busy_timeout = 5000');
// Shrink the WAL back down after checkpoints instead of leaving it at its high-water mark on the small disk.
sqlite.pragma('journal_size_limit = 67108864');

// ── Schema ────────────────────────────────────────────────────────────────────
sqlite.exec(`
  CREATE TABLE IF NOT EXISTS kv (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_kv_key_prefix ON kv(key);

  /* Scope lead scans by workspace so a 10k-lead account does not slow every other workspace.
     Wrap value in json_valid so corrupt rows can still be written (expression indexes run on INSERT). */
  CREATE INDEX IF NOT EXISTS idx_kv_lead_workspace
    ON kv(json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId'))
    WHERE key LIKE 'lead:%';

  CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL DEFAULT 'ceo',
    role TEXT NOT NULL CHECK(role IN ('user','assistant','system')),
    content TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'web',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id, created_at);

  CREATE TABLE IF NOT EXISTS team_activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    actor_email TEXT NOT NULL,
    actor_name TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL,
    action TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    lead_key TEXT,
    lead_title TEXT,
    lead_count INTEGER NOT NULL DEFAULT 0,
    meta TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_team_activity_ws_time ON team_activity(workspace_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_team_activity_ws_actor_time ON team_activity(workspace_id, actor_email, created_at);
  CREATE INDEX IF NOT EXISTS idx_team_activity_lead ON team_activity(workspace_id, lead_key, created_at);

  CREATE TABLE IF NOT EXISTS lead_attribution (
    workspace_id TEXT NOT NULL,
    lead_key TEXT NOT NULL,
    created_by TEXT,
    created_at INTEGER,
    last_by TEXT,
    last_at INTEGER,
    PRIMARY KEY (workspace_id, lead_key)
  );

  CREATE INDEX IF NOT EXISTS idx_lead_attr_last_by ON lead_attribution(workspace_id, last_by);
  CREATE INDEX IF NOT EXISTS idx_lead_attr_created_by ON lead_attribution(workspace_id, created_by);

  CREATE TABLE IF NOT EXISTS outbound_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    source TEXT NOT NULL DEFAULT 'manual',
    campaign_id TEXT,
    lead_key TEXT,
    lead_title TEXT,
    recipient TEXT,
    subject TEXT,
    body TEXT,
    provider TEXT,
    provider_message_id TEXT,
    status TEXT NOT NULL DEFAULT 'sent',
    error TEXT,
    actor_email TEXT,
    actor_name TEXT,
    dedupe_key TEXT,
    created_at INTEGER NOT NULL,
    status_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_outmsg_ws_time ON outbound_messages(workspace_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_outmsg_campaign ON outbound_messages(campaign_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_outmsg_provider_id ON outbound_messages(provider_message_id);
  CREATE UNIQUE INDEX IF NOT EXISTS idx_outmsg_dedupe ON outbound_messages(workspace_id, dedupe_key);

  CREATE TABLE IF NOT EXISTS outbound_campaigns (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    channel TEXT NOT NULL,
    name TEXT,
    subject TEXT,
    template TEXT,
    planned INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    actor_email TEXT,
    actor_name TEXT,
    created_at INTEGER NOT NULL,
    finished_at INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_outcamp_ws_time ON outbound_campaigns(workspace_id, created_at);
`);

// Rebuild lead workspace index if an older expression (no json_valid) was already created.
(() => {
  const row = sqlite
    .prepare("SELECT sql FROM sqlite_master WHERE type='index' AND name='idx_kv_lead_workspace'")
    .get();
  if (row && row.sql && !/json_valid/i.test(String(row.sql))) {
    sqlite.exec('DROP INDEX IF EXISTS idx_kv_lead_workspace');
    sqlite.exec(`
      CREATE INDEX IF NOT EXISTS idx_kv_lead_workspace
        ON kv(json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId'))
        WHERE key LIKE 'lead:%';
    `);
  }
})();

// ── Helpers ───────────────────────────────────────────────────────────────────
function safeParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function isBlankValue(v) {
  if (v == null) return true;
  if (typeof v === 'string') {
    const s = v.trim();
    return s === '' || s.toLowerCase() === 'n/a' || s === '—' || s === '-';
  }
  return false;
}

function appendUpdates(existingUpdates, incomingUpdates) {
  const base = Array.isArray(existingUpdates) ? existingUpdates : [];
  const add = Array.isArray(incomingUpdates) ? incomingUpdates : [];
  if (add.length === 0) return base;
  return [...base, ...add];
}

function mergePreferExisting(existing, incoming) {
  const out = {};
  for (const [k, v] of Object.entries(incoming || {})) {
    if (k === 'key' || k === 'workspaceId' || k === 'createdAt') continue;
    if (k === 'logs' || k === 'chatHistory') continue;
    if (k === 'updates') continue;
    if (k === 'listing') continue;
    if (k === 'importFields' && incoming.importFields && typeof incoming.importFields === 'object') {
      out.importFields = { ...(existing.importFields || {}), ...incoming.importFields };
      continue;
    }
    if (k === 'pipelineStage' || k === 'status') continue;
    if (k === 'folderKey') {
      const incomingFolder = v != null ? String(v).trim() : '';
      if (incomingFolder && shouldApplyIncomingFolderKey(existing, incoming)) {
        out.folderKey = incomingFolder;
      }
      continue;
    }
    if (k === 'forceFolderKey') continue;
    if (k === 'contacts' && Array.isArray(v)) {
      const cur = Array.isArray(existing && existing.contacts) ? existing.contacts : [];
      const merged = mergeContactLists(cur, v);
      if (merged.length !== cur.length) out.contacts = merged;
      continue;
    }
    if (isBlankValue(v)) continue;
    const cur = existing ? existing[k] : undefined;
    if (isBlankValue(cur)) out[k] = v;
  }

  if (!existing) return out;

  const incEmail = String(incoming?.email || '').trim();
  if (
    !isBlankValue(incEmail) &&
    incEmail.includes('@') &&
    !isBlankValue(existing.email) &&
    incEmail.toLowerCase() !== String(existing.email).trim().toLowerCase()
  ) {
    const base = out.contacts || (Array.isArray(existing.contacts) ? existing.contacts : []);
    const withEmail = mergeContactLists(base, [
      { role: 'Email', name: '', phone: '', email: incEmail.toLowerCase(), primary: false },
    ]);
    if (withEmail.length !== base.length) out.contacts = withEmail;
  }

  if (!isBlankValue(incoming?.status) && isBlankValue(existing.status)) out.status = incoming.status;
  if (incoming?.pipelineStage !== undefined && existing.pipelineStage == null) out.pipelineStage = incoming.pipelineStage;

  const incRev = parseInt(String(incoming?.reviewsCount ?? ''), 10);
  const curRev = parseInt(String(existing?.reviewsCount ?? ''), 10);
  if (Number.isFinite(incRev) && incRev > 0 && (!Number.isFinite(curRev) || curRev === 0)) {
    out.reviewsCount = incoming.reviewsCount;
  } else if (
    shouldResyncIngestSource(incoming?.source) &&
    Number.isFinite(incRev) &&
    incRev > 0 &&
    incRev !== curRev
  ) {
    out.reviewsCount = incoming.reviewsCount;
  }
  const incRating = parseFloat(String(incoming?.totalScore ?? ''));
  const curRating = parseFloat(String(existing?.totalScore ?? ''));
  if (Number.isFinite(incRating) && incRating > 0 && (!Number.isFinite(curRating) || curRating === 0)) {
    out.totalScore = incoming.totalScore;
  } else if (
    shouldResyncIngestSource(incoming?.source) &&
    Number.isFinite(incRating) &&
    incRating > 0 &&
    incRating !== curRating
  ) {
    out.totalScore = incoming.totalScore;
  }
  if (isBlankValue(existing?.gbpClaimStatus) && !isBlankValue(incoming?.gbpClaimStatus)) {
    out.gbpClaimStatus = incoming.gbpClaimStatus;
  }
  applyLoyaltyProgramOverwrite(out, incoming);
  if (isBlankValue(existing?.gbpOptimizationScore) && !isBlankValue(incoming?.gbpOptimizationScore)) {
    out.gbpOptimizationScore = incoming.gbpOptimizationScore;
  }

  const incSnippets = Array.isArray(incoming?.reviewSnippets)
    ? incoming.reviewSnippets.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  const curSnippets = Array.isArray(existing?.reviewSnippets)
    ? existing.reviewSnippets.map((s) => String(s || '').trim()).filter(Boolean)
    : [];
  if (
    incSnippets.length &&
    (!curSnippets.length || shouldResyncIngestSource(incoming?.source))
  ) {
    out.reviewSnippets = incSnippets;
  }

  if (shouldResyncIngestSource(incoming?.source) && typeof incoming?.sponsored === 'boolean') {
    out.sponsored = incoming.sponsored;
  }

  const incCat = String(incoming?.categoryName || '').trim();
  const curCat = String(existing?.categoryName || '').trim();
  const genericCategory = /^(n\/a|na|imported|google maps|directory listing)$/i;
  if (
    incCat &&
    !genericCategory.test(incCat) &&
    (!curCat || genericCategory.test(curCat) || shouldResyncIngestSource(incoming?.source))
  ) {
    out.categoryName = incCat;
  }

  if (shouldResyncIngestSource(incoming?.source)) {
    for (const field of ['address', 'city', 'state', 'zip', 'postalCode', 'website', 'url', 'phone', 'email']) {
      if (!isBlankValue(incoming[field])) out[field] = incoming[field];
    }
    const mapsKey = leadMapsPlaceKey(incoming);
    if (mapsKey) out.mapsPlaceKey = mapsKey;
  }

  if (incoming?.listing && typeof incoming.listing === 'object') {
    const curListing =
      existing?.listing && typeof existing.listing === 'object' ? { ...existing.listing } : {};
    for (const [lk, lv] of Object.entries(incoming.listing)) {
      if (isBlankValue(lv)) continue;
      if (isBlankValue(curListing[lk])) curListing[lk] = lv;
      else if (shouldResyncIngestSource(incoming?.source)) curListing[lk] = lv;
    }
    out.listing = curListing;
  }

  return out;
}

// ── KV helpers (SQLite-backed) ────────────────────────────────────────────────
function kvGet(key) {
  const row = sqlite.prepare('SELECT value FROM kv WHERE key = ?').get(key);
  return row ? row.value : null;
}

function kvSet(key, value, parsedHint) {
  sqlite.prepare('INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, datetime(\'now\'))').run(key, value);
  onKvWrite(key, value, parsedHint);
}

function kvList(prefix = '') {
  const rows = sqlite.prepare('SELECT key FROM kv WHERE key LIKE ? ORDER BY key').all(`${prefix}%`);
  return rows.map(r => r.key);
}

/** Batch-read KV values (avoids N round-trips when loading many leads). */
function kvGetMany(keys) {
  if (!Array.isArray(keys) || keys.length === 0) return new Map();
  const uniq = [...new Set(keys.filter(Boolean))];
  const out = new Map();
  const CHUNK = 200;
  for (let i = 0; i < uniq.length; i += CHUNK) {
    const slice = uniq.slice(i, i + CHUNK);
    const ph = slice.map(() => '?').join(',');
    const rows = sqlite.prepare(`SELECT key, value FROM kv WHERE key IN (${ph})`).all(...slice);
    rows.forEach((r) => out.set(r.key, r.value));
  }
  return out;
}

function kvDelete(key) {
  sqlite.prepare('DELETE FROM kv WHERE key = ?').run(key);
  onKvWrite(key, null);
}

// ── Workspace helper ──────────────────────────────────────────────────────────
const WORKSPACE_SCRIPT_FIELDS = [
  'salesScriptOfferCatalog',
  'salesScriptBlockOverrides',
  'salesScriptLibraryItems',
  'reachScripts',
  'salesScriptsPresetKey',
  'salesScriptsSeededAt',
  'salesScriptsUpdatedAt',
];

/**
 * Background jobs and slow requests save whole workspace docs they loaded minutes ago.
 * Script edits stamp salesScriptsUpdatedAt, so an older stamp means the caller's script
 * fields are stale — keep the stored ones instead of rolling the user's edits back.
 */
function keepNewerScriptFields(next, storedRaw) {
  if (!storedRaw) return next;
  let stored;
  try {
    stored = typeof storedRaw === 'string' ? JSON.parse(storedRaw) : storedRaw;
  } catch {
    return next;
  }
  const storedAt = String((stored && stored.salesScriptsUpdatedAt) || '');
  if (!storedAt) return next;
  const nextAt = String(next.salesScriptsUpdatedAt || '');
  if (nextAt && nextAt >= storedAt) return next;
  for (const field of WORKSPACE_SCRIPT_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(stored, field)) next[field] = stored[field];
    else delete next[field];
  }
  return next;
}

function assertLeadScopedWorkspaceId(workspaceId, methodName) {
  const ok = workspaceId != null && String(workspaceId).trim() !== '';
  if (ok) return;
  const label = methodName || 'Lead-scoped query';
  const msg = `[workspace] ${label} requires workspaceId`;
  if (process.env.NODE_ENV !== 'production') throw new Error(msg);
  console.warn(msg);
}

// ── Module exports (identical API surface) ────────────────────────────────────
module.exports = {
  getPersistenceStats,
  getDbPath() {
    return DB_PATH;
  },
  /** Raw handle for storage maintenance (checkpoints, backups, retention). */
  getSqlite() {
    return sqlite;
  },

  async saveSearch(searchData) {
    // Use searchId from data if provided, otherwise generate timestamp key
    const key = searchData.searchId ? `search:${searchData.searchId}` : `search:${Date.now()}`;
    kvSet(key, JSON.stringify(searchData));
    return key;
  },

  async getSearch(key) {
    const raw = kvGet(key);
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  },

  async listSearches() {
    const keys = kvList('search:');
    return keys.sort((a, b) => {
      const tsA = parseInt(a.split(':')[1]);
      const tsB = parseInt(b.split(':')[1]);
      return tsB - tsA;
    });
  },

  async getAllSearches() {
    const keys = await this.listSearches();
    const searches = [];
    for (const key of keys) {
      const data = await this.getSearch(key);
      if (data) {
        searches.push({ key, ...data });
      }
    }
    return searches;
  },

  async deleteSearch(key) {
    kvDelete(key);
  },

  // --- Leads (bookmarked businesses) ---

  async _resolveWorkspaceIdForWrite(raw) {
    let wid = raw != null && raw !== '' ? String(raw).trim() : '';
    if (wid === 'default' || wid === '') {
      const alias = kvGet('sys:legacy_default_workspace_id');
      const a = typeof alias === 'string' ? alias.trim() : '';
      if (a) return a;
    }
    return wid || '';
  },

  /** Match getAllLeads workspace filter — legacy `default`/empty → alias id. */
  _normalizeLeadWorkspaceId(leadWorkspaceId) {
    return normalizeLeadWorkspaceWithAlias(leadWorkspaceId, readLegacyDefaultAlias());
  },

  async leadBelongsToWorkspace(lead, workspaceId) {
    if (!lead) return false;
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    if (!wid) return false;
    return this._normalizeLeadWorkspaceId(lead.workspaceId) === wid;
  },

  async saveLeadWithMeta(leadData) {
    const resolved = await this._resolveWorkspaceIdForWrite(leadData.workspaceId);
    assertLeadScopedWorkspaceId(resolved, 'saveLead');
    const wid = resolved;
    const incoming = { ...(leadData || {}), workspaceId: wid };
    incoming.emailNorm = normalizeEmail(incoming.email);
    incoming.domainNorm = normalizeDomain(incoming.website);
    incoming.phoneNorm = normalizePhone(incoming.phone);
    incoming.nameNorm = normalizeName(incoming.title);
    incoming.geoNorm = normalizeGeo(incoming.city, incoming.state);
    incoming.mapsPlaceKey = leadMapsPlaceKey(incoming) || undefined;

    const { analyzeLead } = require('./omnichannel');
    const channelAnalysis = analyzeLead(incoming);
    if (channelAnalysis.labels.length > 0) {
      incoming.labels = channelAnalysis.labels;
    }
    if (channelAnalysis.next_channel) {
      incoming.next_channel = channelAnalysis.next_channel;
    }

    incoming.dedupeKey = computeDedupeKey(incoming);

    const leads = await this.getAllLeads(wid);
    const existing = findExistingLead(leads, incoming, wid);

    if (existing) {
      const patch = mergePreferExisting(existing, incoming);

      patch.emailNorm = existing.emailNorm || incoming.emailNorm || undefined;
      patch.domainNorm = existing.domainNorm || incoming.domainNorm || undefined;
      patch.phoneNorm = existing.phoneNorm || incoming.phoneNorm || undefined;
      patch.nameNorm = existing.nameNorm || incoming.nameNorm || undefined;
      patch.geoNorm = existing.geoNorm || incoming.geoNorm || undefined;
      patch.dedupeKey = existing.dedupeKey || incoming.dedupeKey || undefined;
      patch.mapsPlaceKey = existing.mapsPlaceKey || incoming.mapsPlaceKey || undefined;

      patch.updates = appendUpdates(existing.updates, incoming.updates);

      patch.logs = [
        {
          type: 'merge',
          message: `Merged incoming lead data from ${incoming.source || 'ingest'}`,
          timestamp: new Date().toISOString(),
        },
      ];

      await this.updateLead(existing.key, patch, wid);
      return { key: existing.key, merged: true, lead: { ...existing, ...patch, key: existing.key } };
    }

    // Include random suffix — Date.now() alone can collide when creating leads in a tight loop.
    const key = `lead:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const { forceFolderKey: _forceFolderKey, ...incomingClean } = incoming;
    const newLead = {
      ...incomingClean,
      createdAt: new Date().toISOString(),
      pipelineSchemaVersion: PIPELINE_SCHEMA_VERSION,
      pipelineStage: clampPipelineStage(
        leadData.pipelineStage !== undefined && leadData.pipelineStage !== null
          ? leadData.pipelineStage
          : 1
      ),
      status: leadData.status || 'Lead Captured',
      logs: [{
        type: 'creation',
        message: `Lead created from ${leadData.source || 'ingest'}`,
        timestamp: new Date().toISOString()
      }]
    };

    if (wid) {
      try {
        const pss = require('./pipelineStagesService');
        const stages = await pss.ensureWorkspaceStagesSeeded(wid);
        if (stages.length) {
          const sid =
            incoming.stageId && stages.some((s) => s.id === incoming.stageId)
              ? incoming.stageId
              : pss.resolveStageIdForLead({ ...incoming, stageId: incoming.stageId }, stages);
          Object.assign(newLead, pss.patchLeadStageFields(incoming, stages, sid));
          const legacyNum = parseInt(incoming.pipelineStage, 10);
          if (Number.isFinite(legacyNum)) {
            newLead.legacyStageNumber = legacyNum;
          }
        }
      } catch (e) {
        console.warn('[saveLead] pipeline attach:', e.message);
      }
    }

    try {
      const phoneLineType = require('./phoneLineType');
      const linePatch = await phoneLineType.refreshIfNeeded(newLead, null);
      if (linePatch) Object.assign(newLead, linePatch);
    } catch (e) {
      console.warn('[saveLead] phone line type refresh skipped:', e && e.message);
    }

    kvSet(key, JSON.stringify(newLead), newLead);
    return { key, merged: false, lead: { key, ...newLead } };
  },

  async saveLead(leadData) {
    const result = await this.saveLeadWithMeta(leadData);
    return result.key;
  },

  async findLeadByEmail(email, workspaceId) {
    if (!email || email === 'N/A') return null;
    const em = String(email).trim().toLowerCase();
    const wid =
      workspaceId != null && workspaceId !== ''
        ? await this._resolveWorkspaceIdForWrite(workspaceId)
        : null;
    const leads = wid ? await this.getAllLeads(wid) : await this.getAllLeadsUnscoped();
    return (
      leads.find((l) => {
        if (!l.email || String(l.email).toLowerCase() !== em) return false;
        return true;
      }) || null
    );
  },

  async findLeadByIp(ip, workspaceId) {
    if (!ip) return null;
    const wid =
      workspaceId != null && workspaceId !== ''
        ? await this._resolveWorkspaceIdForWrite(workspaceId)
        : null;
    const leads = wid ? await this.getAllLeads(wid) : await this.getAllLeadsUnscoped();
    return (
      leads.find((l) => {
        if (l.ip !== ip) return false;
        return true;
      }) || null
    );
  },

  async getLead(key, workspaceId) {
    const storageKey =
      (await this.resolveLeadStorageKey(key, workspaceId)) || String(key || '').trim();
    if (!storageKey) return null;
    const raw = kvGet(storageKey);
    if (!raw) return null;
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return null;
    return normalizeLeadForPanel({
      ...parsed,
      key: parsed.key || storageKey,
    });
  },

  /**
   * Load many leads with one KV read. Direct storage-key hits skip the per-lead
   * fallback scan that made large Instantly sends sit at 0.
   */
  async getLeadsByKeys(keys, workspaceId) {
    const unique = [...new Set((keys || []).map((k) => String(k || '').trim()).filter(Boolean))];
    const storageCandidates = (raw) => {
      const variants = [raw];
      if (/^lead:/i.test(raw)) variants.push(raw.replace(/^lead:/i, ''));
      else variants.push(`lead:${raw}`);
      return [...new Set(variants.map((v) => (/^lead:/i.test(v) ? v : `lead:${v}`)))];
    };
    const candidates = [];
    unique.forEach((raw) => {
      storageCandidates(raw).forEach((key) => candidates.push(key));
    });
    const rawByKey = kvGetMany(candidates);
    const found = [];
    const unresolved = [];
    unique.forEach((raw) => {
      let hit = null;
      let storageKey = '';
      storageCandidates(raw).some((candidate) => {
        if (!rawByKey.has(candidate)) return false;
        hit = rawByKey.get(candidate);
        storageKey = candidate;
        return true;
      });
      if (hit == null) {
        unresolved.push(raw);
        return;
      }
      try {
        const parsed = typeof hit === 'string' ? JSON.parse(hit) : hit;
        if (!parsed || typeof parsed !== 'object') {
          unresolved.push(raw);
          return;
        }
        found.push(
          normalizeLeadForPanel({
            ...parsed,
            key: parsed.key || storageKey,
          }),
        );
      } catch {
        unresolved.push(raw);
      }
    });
    for (const raw of unresolved) {
      // eslint-disable-next-line no-await-in-loop
      const lead = await this.getLead(raw, workspaceId);
      if (lead) found.push(lead);
    }
    return found;
  },

  /**
   * Title + workspace for many lead keys in one query (no full-lead parse).
   * @returns {Map<string, {title: string, workspaceId: string}>}
   */
  getLeadTitlesByKeys(keys) {
    const unique = [...new Set((keys || []).map((k) => String(k || '').trim()).filter(Boolean))];
    const out = new Map();
    for (let i = 0; i < unique.length; i += 400) {
      const chunk = unique.slice(i, i + 400);
      const rows = sqlite
        .prepare(
          `SELECT key,
             CASE WHEN json_valid(value) THEN json_extract(value, '$.title') END AS title,
             CASE WHEN json_valid(value) THEN json_extract(value, '$.workspaceId') END AS workspaceId
           FROM kv WHERE key IN (${chunk.map(() => '?').join(',')})`,
        )
        .all(...chunk);
      rows.forEach((r) => {
        out.set(r.key, { title: r.title == null ? '' : String(r.title), workspaceId: r.workspaceId == null ? '' : String(r.workspaceId) });
      });
    }
    return out;
  },

  async listLeads(workspaceId) {
    return this.getAllLeads(workspaceId);
  },

  /** How many workspace lead cold-scans are running (for warm/switch backpressure). */
  countLeadsListInflight() {
    return _leadsListInflight.size;
  },

  /**
   * Warm in-memory lead list when present (no SQLite). Used by background form sync
   * so Reviews/Q&A hops are not blocked by a cold full-workspace scan.
   */
  peekCachedLeads(workspaceId) {
    const wid = String(workspaceId || '').trim();
    if (!wid) return null;
    const cached = _leadsListCache.get(wid);
    if (!cached || Date.now() - cached.at >= LEADS_LIST_CACHE_TTL_MS) return null;
    // Empty warm lists are useless to callers (and `[]` is truthy) — treat as a miss.
    if (!Array.isArray(cached.leads) || cached.leads.length === 0) return null;
    return cached.leads.slice();
  },

  async getAllLeads(workspaceId) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'getAllLeads');
    const cached = _leadsListCache.get(wid);
    if (cached && Date.now() - cached.at < LEADS_LIST_CACHE_TTL_MS) {
      return cached.leads.slice();
    }
    const pending = _leadsListInflight.get(wid);
    if (pending) return pending.then((leads) => leads.slice());

    const load = (async () => {
      const aliasStr = readLegacyDefaultAlias();
      const normLeadW = (lw) => normalizeLeadWorkspaceWithAlias(lw, aliasStr);
      // Filter in SQL (indexed) so other workspaces' lead volume does not get parsed here.
      const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
      // Keep expression identical to idx_kv_lead_workspace so SQLite can use the index.
      const leadWs =
        "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
      const whereLegacy = `(
                   ${leadWs} = ?
                   OR ${leadWs} IS NULL
                   OR ${leadWs} = ''
                   OR ${leadWs} = 'default'
                 )`;
      const whereScoped = `${leadWs} = ?`;
      // Keyset pages (not OFFSET) — OFFSET re-scans earlier rows and held SQLite so long
      // Render returned Bad Gateway while other hops waited on busy_timeout.
      // Yield between pages so Reviews / Q&A / Directory can still paint.
      const PAGE = 150;
      const YIELD_EVERY = 25;
      const leads = [];
      let cursorKey = null;
      let pageRows;
      do {
        if (includeLegacyDefault) {
          pageRows = cursorKey
            ? sqlite
                .prepare(
                  `SELECT key, value FROM kv
                   WHERE key LIKE 'lead:%'
                     AND ${whereLegacy}
                     AND key < ?
                   ORDER BY key DESC
                   LIMIT ?`,
                )
                .all(wid, cursorKey, PAGE)
            : sqlite
                .prepare(
                  `SELECT key, value FROM kv
                   WHERE key LIKE 'lead:%'
                     AND ${whereLegacy}
                   ORDER BY key DESC
                   LIMIT ?`,
                )
                .all(wid, PAGE);
        } else {
          pageRows = cursorKey
            ? sqlite
                .prepare(
                  `SELECT key, value FROM kv
                   WHERE key LIKE 'lead:%'
                     AND ${whereScoped}
                     AND key < ?
                   ORDER BY key DESC
                   LIMIT ?`,
                )
                .all(wid, cursorKey, PAGE)
            : sqlite
                .prepare(
                  `SELECT key, value FROM kv
                   WHERE key LIKE 'lead:%'
                     AND ${whereScoped}
                   ORDER BY key DESC
                   LIMIT ?`,
                )
                .all(wid, PAGE);
        }
        for (let i = 0; i < pageRows.length; i++) {
          if (i > 0 && i % YIELD_EVERY === 0) {
            await new Promise((r) => setImmediate(r));
          }
          const row = pageRows[i];
          const key = row && row.key;
          const raw = row && row.value;
          if (!key || raw == null) continue;
          let parsed;
          try {
            parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
          } catch {
            continue;
          }
          if (!parsed || typeof parsed !== 'object') continue;
          if (normLeadW(parsed.workspaceId) !== wid) continue;
          leads.push({ ...parsed, key, workspaceId: wid });
        }
        cursorKey = pageRows.length ? pageRows[pageRows.length - 1].key : null;
        if (pageRows.length) {
          await new Promise((r) => setImmediate(r));
        }
      } while (pageRows.length === PAGE);
      // Already newest-first from ORDER BY key DESC (lead: timestamps); stable re-sort by key ts.
      leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
      const entry = { at: Date.now(), leads };
      rebuildLeadsByKey(entry);
      _leadsListCache.set(wid, entry);
      return leads;
    })();

    _leadsListInflight.set(wid, load);
    try {
      const leads = await load;
      return leads.slice();
    } finally {
      if (_leadsListInflight.get(wid) === load) _leadsListInflight.delete(wid);
    }
  },

  /**
   * Leads that carry inboundEvents — for navbar bell / inbound feed.
   * Uses the warm list cache when present; otherwise keyset-pages SQL so a cold
   * scan cannot lock SQLite with one monolithic .all() (frosts Reviews/Q&A).
   */
  async listLeadsWithInboundEvents(workspaceId) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'listLeadsWithInboundEvents');
    const cached = _leadsListCache.get(wid);
    if (cached && Date.now() - cached.at < LEADS_LIST_CACHE_TTL_MS) {
      return cached.leads.filter(
        (l) => l && Array.isArray(l.inboundEvents) && l.inboundEvents.length > 0,
      );
    }

    const aliasStr = readLegacyDefaultAlias();
    const normLeadW = (lw) => normalizeLeadWorkspaceWithAlias(lw, aliasStr);
    const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
    const leadWs =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
    const inboundLen =
      "json_array_length(json_extract(CASE WHEN json_valid(value) THEN value END, '$.inboundEvents'))";
    const whereLegacy = `(
                   ${leadWs} = ?
                   OR ${leadWs} IS NULL
                   OR ${leadWs} = ''
                   OR ${leadWs} = 'default'
                 )`;
    const whereScoped = `${leadWs} = ?`;
    const PAGE = 150;
    const YIELD_EVERY = 25;
    const leads = [];
    let cursorKey = null;
    let pageRows;
    do {
      if (includeLegacyDefault) {
        pageRows = cursorKey
          ? sqlite
              .prepare(
                `SELECT key, value FROM kv
                 WHERE key LIKE 'lead:%'
                   AND ${inboundLen} > 0
                   AND ${whereLegacy}
                   AND key < ?
                 ORDER BY key DESC
                 LIMIT ?`,
              )
              .all(wid, cursorKey, PAGE)
          : sqlite
              .prepare(
                `SELECT key, value FROM kv
                 WHERE key LIKE 'lead:%'
                   AND ${inboundLen} > 0
                   AND ${whereLegacy}
                 ORDER BY key DESC
                 LIMIT ?`,
              )
              .all(wid, PAGE);
      } else {
        pageRows = cursorKey
          ? sqlite
              .prepare(
                `SELECT key, value FROM kv
                 WHERE key LIKE 'lead:%'
                   AND ${inboundLen} > 0
                   AND ${whereScoped}
                   AND key < ?
                 ORDER BY key DESC
                 LIMIT ?`,
              )
              .all(wid, cursorKey, PAGE)
          : sqlite
              .prepare(
                `SELECT key, value FROM kv
                 WHERE key LIKE 'lead:%'
                   AND ${inboundLen} > 0
                   AND ${whereScoped}
                 ORDER BY key DESC
                 LIMIT ?`,
              )
              .all(wid, PAGE);
      }
      for (let i = 0; i < pageRows.length; i++) {
        if (i > 0 && i % YIELD_EVERY === 0) {
          await new Promise((r) => setImmediate(r));
        }
        const row = pageRows[i];
        const key = row && row.key;
        const raw = row && row.value;
        if (!key || raw == null) continue;
        let parsed;
        try {
          parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== 'object') continue;
        if (normLeadW(parsed.workspaceId) !== wid) continue;
        if (!Array.isArray(parsed.inboundEvents) || !parsed.inboundEvents.length) continue;
        leads.push({ ...parsed, key, workspaceId: wid });
      }
      cursorKey = pageRows.length ? pageRows[pageRows.length - 1].key : null;
      if (pageRows.length) {
        await new Promise((r) => setImmediate(r));
      }
    } while (pageRows.length === PAGE);
    leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
    return leads;
  },

  /**
   * Leads that may appear in the Engagement inbox — SQL-prefiltered so a cold
   * /engagement hop does not JSON.parse every prospect in the workspace.
   * Warm list cache: filter in memory.
   */
  async listLeadsForEngagementInbox(workspaceId) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'listLeadsForEngagementInbox');
    const cached = _leadsListCache.get(wid);
    if (cached && Date.now() - cached.at < LEADS_LIST_CACHE_TTL_MS) {
      return cached.leads.filter((l) => leadLikelyHasEngagement(l));
    }

    const aliasStr = readLegacyDefaultAlias();
    const normLeadW = (lw) => normalizeLeadWorkspaceWithAlias(lw, aliasStr);
    const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
    const leadWs =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
    const inboundLen =
      "json_array_length(json_extract(CASE WHEN json_valid(value) THEN value END, '$.inboundEvents'))";
    const lastSignal =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.engagementSignals.lastSignalAt')";
    /* updates / field blobs — instr is cheap vs parsing every prospect. */
    const engHint =
      `(${inboundLen} > 0 OR ${lastSignal} IS NOT NULL OR instr(value, 'engagement_signal') > 0 OR instr(value, 'engagementSignals') > 0)`;
    const rows = includeLegacyDefault
      ? sqlite
          .prepare(
            `SELECT key, value FROM kv
             WHERE key LIKE 'lead:%'
               AND ${engHint}
               AND (
                 ${leadWs} = ?
                 OR ${leadWs} IS NULL
                 OR ${leadWs} = ''
                 OR ${leadWs} = 'default'
               )`,
          )
          .all(wid)
      : sqlite
          .prepare(
            `SELECT key, value FROM kv
             WHERE key LIKE 'lead:%'
               AND ${engHint}
               AND ${leadWs} = ?`,
          )
          .all(wid);

    const leads = [];
    const YIELD_EVERY = 25;
    for (let i = 0; i < rows.length; i++) {
      if (i > 0 && i % YIELD_EVERY === 0) {
        await new Promise((r) => setImmediate(r));
      }
      const row = rows[i];
      const key = row && row.key;
      const raw = row && row.value;
      if (!key || raw == null) continue;
      let parsed;
      try {
        parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object') continue;
      if (normLeadW(parsed.workspaceId) !== wid) continue;
      if (!leadLikelyHasEngagement(parsed)) continue;
      leads.push({ ...parsed, key, workspaceId: wid });
    }
    leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
    return leads;
  },

  /**
   * Leads that may contribute to Recent Activity — skips empty prospects on cold load.
   */
  async listLeadsWithActivityTail(workspaceId) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'listLeadsWithActivityTail');
    const cached = _leadsListCache.get(wid);
    if (cached && Date.now() - cached.at < LEADS_LIST_CACHE_TTL_MS) {
      return cached.leads.filter((l) => leadLikelyHasActivityTail(l));
    }

    const aliasStr = readLegacyDefaultAlias();
    const normLeadW = (lw) => normalizeLeadWorkspaceWithAlias(lw, aliasStr);
    const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
    const leadWs =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
    const updatesLen =
      "json_array_length(json_extract(CASE WHEN json_valid(value) THEN value END, '$.updates'))";
    const logsLen =
      "json_array_length(json_extract(CASE WHEN json_valid(value) THEN value END, '$.logs'))";
    const inboundLen =
      "json_array_length(json_extract(CASE WHEN json_valid(value) THEN value END, '$.inboundEvents'))";
    const actHint = `(${updatesLen} > 0 OR ${logsLen} > 0 OR ${inboundLen} > 0)`;
    const rows = includeLegacyDefault
      ? sqlite
          .prepare(
            `SELECT key, value FROM kv
             WHERE key LIKE 'lead:%'
               AND ${actHint}
               AND (
                 ${leadWs} = ?
                 OR ${leadWs} IS NULL
                 OR ${leadWs} = ''
                 OR ${leadWs} = 'default'
               )`,
          )
          .all(wid)
      : sqlite
          .prepare(
            `SELECT key, value FROM kv
             WHERE key LIKE 'lead:%'
               AND ${actHint}
               AND ${leadWs} = ?`,
          )
          .all(wid);

    const leads = [];
    const YIELD_EVERY = 25;
    for (let i = 0; i < rows.length; i++) {
      if (i > 0 && i % YIELD_EVERY === 0) {
        await new Promise((r) => setImmediate(r));
      }
      const row = rows[i];
      const key = row && row.key;
      const raw = row && row.value;
      if (!key || raw == null) continue;
      let parsed;
      try {
        parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        continue;
      }
      if (!parsed || typeof parsed !== 'object') continue;
      if (normLeadW(parsed.workspaceId) !== wid) continue;
      if (!leadLikelyHasActivityTail(parsed)) continue;
      leads.push({ ...parsed, key, workspaceId: wid });
    }
    leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
    return leads;
  },

  async getAllLeadsUnscoped() {
    // Keyset pages (not one monolithic SELECT .all()) — scheduler / sequence / referral
    // scans used to hold SQLite for the entire lead table and frost Reviews / Q&A.
    const PAGE = 150;
    const YIELD_EVERY = 25;
    const leads = [];
    let cursorKey = null;
    let pageRows;
    do {
      pageRows = cursorKey
        ? sqlite
            .prepare(
              `SELECT key, value FROM kv
               WHERE key LIKE 'lead:%'
                 AND key < ?
               ORDER BY key DESC
               LIMIT ?`,
            )
            .all(cursorKey, PAGE)
        : sqlite
            .prepare(
              `SELECT key, value FROM kv
               WHERE key LIKE 'lead:%'
               ORDER BY key DESC
               LIMIT ?`,
            )
            .all(PAGE);
      for (let i = 0; i < pageRows.length; i++) {
        if (i > 0 && i % YIELD_EVERY === 0) {
          await new Promise((r) => setImmediate(r));
        }
        const row = pageRows[i];
        if (!row || row.value == null) continue;
        let parsed;
        try {
          parsed = typeof row.value === 'string' ? JSON.parse(row.value) : row.value;
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== 'object') continue;
        leads.push({
          key: row.key,
          ...normalizeLeadForPanel({ ...parsed, key: parsed.key || row.key }),
        });
      }
      cursorKey = pageRows.length ? pageRows[pageRows.length - 1].key : null;
      if (pageRows.length) {
        await new Promise((r) => setImmediate(r));
      }
    } while (pageRows.length === PAGE);
    // Already newest-first from ORDER BY key DESC; stable re-sort by key ts.
    leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
    return leads;
  },

  async listStorageKeysWithPrefix(prefix) {
    return kvList(prefix);
  },

  /** Sync KV helpers for latency-sensitive telephony webhooks. */
  getKvSync(key) {
    return kvGet(key);
  },
  /**
   * Fail-fast sync KV read (busy_timeout 0). Use for Reviews/Q&A hydrate so a
   * contended write returns SQLITE_BUSY immediately instead of waiting 5s and
   * aborting the client fetch.
   */
  tryGetKvSync(key) {
    sqlite.pragma('busy_timeout = 0');
    try {
      return kvGet(key);
    } finally {
      sqlite.pragma('busy_timeout = 5000');
    }
  },
  setKvSync(key, value) {
    const payload = typeof value === 'string' ? value : JSON.stringify(value);
    const hint = typeof value === 'string' ? undefined : value;
    kvSet(key, payload, hint);
  },
  deleteKvSync(key) {
    kvDelete(key);
  },
  listKvKeysSync(prefix) {
    return kvList(prefix || '');
  },

  async deleteStorageKey(key) {
    kvDelete(key);
  },

  async peekStorageKey(key) {
    return kvGet(key);
  },

  async putStorageKey(key, value) {
    const payload = typeof value === 'string' ? value : JSON.stringify(value);
    const hint = typeof value === 'string' ? undefined : value;
    kvSet(key, payload, hint);
  },

  /**
   * Hard-delete everything a throwaway workspace wrote: KV rows keyed by the workspace,
   * its network or its owner, leads/searches/schedules tagged with it, and its SQL rows.
   * Only for disposable sandboxes — there is no undo.
   */
  purgeWorkspaceStorage(workspaceId, { networkId, ownerEmail } = {}) {
    const wid = String(workspaceId || '').trim();
    if (wid.length < 16) throw new Error('purgeWorkspaceStorage requires a full workspace id');
    const keys = new Set();
    const addRows = (rows) => rows.forEach((r) => keys.add(r.key));

    addRows(sqlite.prepare('SELECT key FROM kv WHERE instr(key, ?) > 0').all(wid));
    addRows(
      sqlite
        .prepare(
          "SELECT key FROM kv WHERE (key LIKE 'lead:%' OR key LIKE 'search:%' OR key LIKE 'schedule:%') AND instr(value, ?) > 0",
        )
        .all(`"workspaceId":"${wid}"`),
    );
    addRows(sqlite.prepare("SELECT key FROM kv WHERE key LIKE 'wslug:%' AND value = ?").all(wid));

    const nid = String(networkId || '').trim();
    if (nid.length >= 8) {
      addRows(sqlite.prepare('SELECT key FROM kv WHERE instr(key, ?) > 0').all(`:${nid}`));
      addRows(sqlite.prepare("SELECT key FROM kv WHERE key LIKE 'netreviewslug:%' AND instr(value, ?) > 0").all(nid));
    }

    const em = String(ownerEmail || '').trim();
    if (em) {
      const frag = this._emailKeyFragment(em);
      if (frag.length >= 12) addRows(sqlite.prepare('SELECT key FROM kv WHERE instr(key, ?) > 0').all(frag));
    }

    for (const key of keys) kvDelete(key);

    let sqlRows = 0;
    for (const table of ['team_activity', 'lead_attribution', 'outbound_messages', 'outbound_campaigns']) {
      sqlRows += sqlite.prepare(`DELETE FROM ${table} WHERE workspace_id = ?`).run(wid).changes;
    }
    return { kvKeys: keys.size, sqlRows };
  },

  async getUserPrefs(email) {
    const fragment = this._emailKeyFragment(email);
    const storageKey = `userprefs:${fragment}`;
    const raw = kvGet(storageKey);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveUserPrefs(email, partial) {
    const fragment = this._emailKeyFragment(email);
    const storageKey = `userprefs:${fragment}`;
    const cur = (await this.getUserPrefs(email)) || {};
    const em = String(email || '').trim().toLowerCase();
    const next = {
      ...cur,
      ...partial,
      email: em || cur.email,
      updatedAt: new Date().toISOString(),
    };
    if (!cur.createdAt) next.createdAt = new Date().toISOString();
    kvSet(storageKey, JSON.stringify(next));
    return next;
  },

  async getGoogleDriveTokens(email) {
    const em = String(email || '').trim().toLowerCase();
    const fragment = this._emailKeyFragment(em);
    const key = `gdrv_oauth:${fragment}`;
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async mergeGoogleDriveTokens(
    email,
    { accessToken, refreshToken, expiresIn, googleAccountEmail, googleAccountName }
  ) {
    const em = String(email || '').trim().toLowerCase();
    const fragment = this._emailKeyFragment(em);
    const key = `gdrv_oauth:${fragment}`;
    const cur = (await this.getGoogleDriveTokens(em)) || {};
    const ttl = expiresIn != null ? Number(expiresIn) : NaN;
    let expiresAt = cur.expiresAt;
    if (accessToken && Number.isFinite(ttl) && ttl > 0) {
      expiresAt = Date.now() + ttl * 1000;
    } else if (accessToken && !expiresAt) {
      expiresAt = Date.now() + 3600 * 1000;
    }
    const next = {
      ...cur,
      accessToken: accessToken || cur.accessToken || '',
      refreshToken: refreshToken || cur.refreshToken || '',
      expiresAt,
      updatedAt: new Date().toISOString(),
    };
    if (!next.refreshToken && cur.refreshToken) next.refreshToken = cur.refreshToken;
    if (googleAccountEmail) next.googleAccountEmail = String(googleAccountEmail).trim().toLowerCase();
    if (googleAccountName) next.googleAccountName = String(googleAccountName).trim();
    kvSet(key, JSON.stringify(next));
    return next;
  },

  async clearGoogleDriveTokens(email) {
    const em = String(email || '').trim().toLowerCase();
    const fragment = this._emailKeyFragment(em);
    const key = `gdrv_oauth:${fragment}`;
    kvDelete(key);
  },

  async getUserWorkspaceIds(email) {
    const fragment = this._emailKeyFragment(email);
    const storageKey = `userwork:${fragment}`;
    const raw = kvGet(storageKey);
    if (!raw) return [];
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(parsed) ? parsed.filter(Boolean).map(String) : [];
    } catch {
      return [];
    }
  },

  async setUserWorkspaceIds(email, ids) {
    const fragment = this._emailKeyFragment(email);
    const storageKey = `userwork:${fragment}`;
    const list = Array.isArray(ids) ? [...new Set(ids.map(String).filter(Boolean))] : [];
    kvSet(storageKey, JSON.stringify(list));
    return list;
  },

  async addUserWorkspaceId(email, workspaceId) {
    const wid = String(workspaceId || '').trim();
    if (!wid) return this.getUserWorkspaceIds(email);
    const cur = await this.getUserWorkspaceIds(email);
    if (!cur.includes(wid)) cur.push(wid);
    return this.setUserWorkspaceIds(email, cur);
  },

  async removeUserWorkspaceId(email, workspaceId) {
    const wid = String(workspaceId || '').trim();
    if (!wid) return this.getUserWorkspaceIds(email);
    const cur = await this.getUserWorkspaceIds(email);
    return this.setUserWorkspaceIds(
      email,
      cur.filter((id) => id !== wid),
    );
  },

  async getWorkspaceIdForSlug(slug) {
    const s = String(slug || '').trim().toLowerCase();
    if (!s) return null;
    const raw = kvGet(`wslug:${s}`);
    if (raw == null) return null;
    const id = typeof raw === 'string' ? raw.trim() : String(raw);
    return id || null;
  },

  async saveWorkspaceSlug(slug, workspaceId) {
    const s = String(slug || '').trim().toLowerCase();
    if (!s) throw new Error('slug required');
    kvSet(`wslug:${s}`, String(workspaceId));
  },

  async updateLead(key, updateData, expectWorkspaceId) {
    const storageKey =
      (await this.resolveLeadStorageKey(key, expectWorkspaceId)) || String(key || '').trim();
    if (!storageKey) return null;
    const existing = await this.getLead(storageKey, expectWorkspaceId);
    if (!existing) return null;

    if (process.env.NODE_ENV !== 'production' && expectWorkspaceId != null && expectWorkspaceId !== '') {
      const ew = this._normalizeLeadWorkspaceId(expectWorkspaceId);
      const lw = this._normalizeLeadWorkspaceId(existing.workspaceId);
      if (!String(existing.workspaceId || '').trim()) {
        throw new Error(`[workspace] updateLead: lead ${storageKey} is missing workspaceId`);
      }
      if (ew && lw && ew !== lw) {
        throw new Error(`[workspace] updateLead: workspace mismatch for ${storageKey}`);
      }
    }

    const chatHistory =
      updateData.chatHistoryMode === 'replace' && Array.isArray(updateData.chatHistory)
        ? updateData.chatHistory
        : [...(existing.chatHistory || []), ...(updateData.chatHistory || [])];
    const logs =
      updateData.logsMode === 'replace' && Array.isArray(updateData.logs)
        ? updateData.logs
        : [...(existing.logs || []), ...(updateData.logs || [])];

    const { logsMode, chatHistoryMode, _skipPhoneLineRefresh, ...leadPatch } = updateData;
    if (Object.prototype.hasOwnProperty.call(leadPatch, 'bookmarked')) {
      leadPatch.bookmarked =
        leadPatch.bookmarked === true ||
        leadPatch.bookmarked === 'true' ||
        leadPatch.bookmarked === 1 ||
        leadPatch.bookmarked === '1';
    }

    const updated = {
      ...existing,
      ...leadPatch,
      chatHistory: chatHistory.length > 0 ? chatHistory : existing.chatHistory,
      logs: logs.length > 0 ? logs : existing.logs,
      updatedAt: new Date().toISOString()
    };

    if (updateData.pipelineStage !== undefined) {
      updated.pipelineStage = clampPipelineStage(updateData.pipelineStage);
    }

    if (updated.pipelineStage === 8 && !existing.enteredStage8At) {
      updated.enteredStage8At = new Date().toISOString();
    }

    if (!_skipPhoneLineRefresh) {
      try {
        const phoneLineType = require('./phoneLineType');
        const linePatch = await phoneLineType.refreshIfNeeded(updated, existing);
        if (linePatch) Object.assign(updated, linePatch);
      } catch (e) {
        console.warn('[updateLead] phone line type refresh skipped:', e && e.message);
      }
    }

    // Yield before the sync writer so Reviews/Q&A / session hops can run.
    await new Promise((r) => setImmediate(r));
    kvSet(storageKey, JSON.stringify(updated), updated);
    await new Promise((r) => setImmediate(r));
    return {
      ...updated,
      key: updated.key || storageKey,
    };
  },

  async deleteLead(key) {
    kvDelete(key);
    return true;
  },

  /** Resolve KV storage key from UI/checkbox key (handles legacy parsed.key mismatches). */
  async resolveLeadStorageKey(rawKey, workspaceId) {
    const k = String(rawKey || '').trim();
    if (!k) return null;
    const variants = [];
    variants.push(k);
    if (/^lead:/i.test(k)) variants.push(k.replace(/^lead:/i, ''));
    else variants.push(`lead:${k}`);
    for (let i = 0; i < variants.length; i += 1) {
      const v = variants[i];
      const storageKey = /^lead:/i.test(v) ? v : `lead:${v}`;
      if (kvGet(storageKey)) return storageKey;
    }
    const wid = workspaceId != null && String(workspaceId).trim() !== ''
      ? await this._resolveWorkspaceIdForWrite(workspaceId)
      : null;
    if (!wid) return null;
    const norm = k.replace(/^lead:/i, '');
    // Storage-key variants were checked above; what's left is a lead whose stored `key` field
    // differs from its row key. Match that in SQLite instead of parsing every lead in JS.
    const rows = sqlite
      .prepare(
        `SELECT key, workspaceId FROM (
           SELECT key,
             CASE WHEN json_valid(value) THEN TRIM(json_extract(value, '$.key')) END AS pk,
             CASE WHEN json_valid(value) THEN json_extract(value, '$.workspaceId') END AS workspaceId
           FROM kv WHERE key LIKE 'lead:%'
         )
         WHERE pk IN (?, ?) OR (lower(substr(pk, 1, 5)) = 'lead:' AND substr(pk, 6) = ?)
         ORDER BY key`,
      )
      .all(k, norm, norm);
    for (const row of rows) {
      if (this._normalizeLeadWorkspaceId(row.workspaceId) === wid) return row.key;
    }
    return null;
  },

  // --- Add log entry to a lead (used by stitch-sync and other routes) ---

  async addLog(leadKey, logEntry) {
    const existing = await this.getLead(leadKey);
    if (!existing) return null;
    const logs = [...(existing.logs || []), logEntry];
    return this.updateLead(leadKey, { logs });
  },

  // --- Folders ---

  async listFolders(workspaceId) {
    const wid = workspaceId || 'default';
    const keys = kvList(`folder:${wid}:`);
    const out = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const f = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!f || typeof f !== 'object') continue;
        out.push({ key, ...f });
      } catch {
        continue;
      }
    }
    return out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  },

  /**
   * Folders first paint — SQL json_extract only the fields the tree needs.
   * Avoids JSON.parse of searchPreset / outreachAutomation blobs on every hop.
   * @param {string} workspaceId
   * @param {{ failFast?: boolean }} [opts] failFast — busy_timeout 0 so SQLITE_BUSY
   *   throws immediately (Folders hydrate → pending) instead of waiting 5s.
   */
  async listFoldersLite(workspaceId, opts = {}) {
    const wid = workspaceId || 'default';
    const prefix = `folder:${wid}:`;
    const run = () =>
      sqlite
        .prepare(
          `SELECT key,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.name') AS name,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.parentFolderKey') AS parentFolderKey,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.jobType') AS jobType,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.isPipelineDefault') AS isPipelineDefault,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.isTradeFolder') AS isTradeFolder,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.tradeSlug') AS tradeSlug,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.searchPreset.keyword') AS searchKeyword,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.searchPreset.query') AS searchQuery,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.searchPreset.city') AS searchCity,
              json_extract(CASE WHEN json_valid(value) THEN value END, '$.searchPreset.state') AS searchState
           FROM kv
           WHERE key LIKE ?
           ORDER BY name COLLATE NOCASE`,
        )
        .all(`${prefix}%`);
    let rows;
    if (opts && opts.failFast) {
      sqlite.pragma('busy_timeout = 0');
      try {
        rows = run();
      } finally {
        try {
          sqlite.pragma('busy_timeout = 5000');
        } catch (_) {
          /* restore best-effort */
        }
      }
    } else {
      rows = run();
    }
    const truthy = (v) => v === 1 || v === true || v === '1' || v === 'true';
    return (rows || []).map((r) => ({
      key: r.key,
      name: r.name || 'Folder',
      parentFolderKey: r.parentFolderKey != null && String(r.parentFolderKey).trim()
        ? String(r.parentFolderKey).trim()
        : '',
      jobType: r.jobType || '',
      isPipelineDefault: truthy(r.isPipelineDefault),
      isTradeFolder: truthy(r.isTradeFolder),
      tradeSlug: r.tradeSlug || '',
      searchKeyword: r.searchKeyword ? String(r.searchKeyword).trim() : '',
      searchQuery: r.searchQuery ? String(r.searchQuery).trim() : '',
      searchCity: r.searchCity ? String(r.searchCity).trim() : '',
      searchState: r.searchState ? String(r.searchState).trim() : '',
    }));
  },

  /**
   * Leads filed in specific folders — SQL filters by folderKey before JSON.parse.
   * Used when opening Pipeline with ?folderKey= so Folders → Open does not wait on getAllLeads.
   * Does not await an in-flight full workspace scan (that path can hang on large workspaces).
   * @param {string} workspaceId
   * @param {Iterable<string>|Set<string>} folderKeys
   * @returns {Promise<object[]>}
   */
  async listLeadsByFolderKeys(workspaceId, folderKeys) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'listLeadsByFolderKeys');
    const keySet = new Set(
      [...(folderKeys instanceof Set ? folderKeys : folderKeys || [])]
        .map((k) => String(k || '').trim())
        .filter(Boolean),
    );
    if (!keySet.size) return [];

    const cached = _leadsListCache.get(wid);
    if (cached && Date.now() - cached.at < LEADS_LIST_CACHE_TTL_MS) {
      return cached.leads.filter((l) => keySet.has(String((l && l.folderKey) || '').trim()));
    }

    const aliasStr = readLegacyDefaultAlias();
    const normLeadW = (lw) => normalizeLeadWorkspaceWithAlias(lw, aliasStr);
    const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
    const leadWs =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
    const folderKeyExpr =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.folderKey')";
    const keyList = [...keySet];
    const leads = [];
    const CHUNK = 40;
    for (let i = 0; i < keyList.length; i += CHUNK) {
      const chunk = keyList.slice(i, i + CHUNK);
      const placeholders = chunk.map(() => '?').join(',');
      const wsClause = includeLegacyDefault
        ? `(${leadWs} = ? OR ${leadWs} IS NULL OR ${leadWs} = '' OR ${leadWs} = 'default')`
        : `${leadWs} = ?`;
      const rows = sqlite
        .prepare(
          `SELECT key, value FROM kv
           WHERE key LIKE 'lead:%'
             AND ${wsClause}
             AND ${folderKeyExpr} IN (${placeholders})`,
        )
        .all(wid, ...chunk);
      for (const row of rows || []) {
        const key = row && row.key;
        const raw = row && row.value;
        if (!key || raw == null) continue;
        let parsed;
        try {
          parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        } catch {
          continue;
        }
        if (!parsed || typeof parsed !== 'object') continue;
        if (normLeadW(parsed.workspaceId) !== wid) continue;
        const fk = String(parsed.folderKey || '').trim();
        if (!keySet.has(fk)) continue;
        leads.push({ ...parsed, key, workspaceId: wid });
      }
    }
    leads.sort((a, b) => leadKeySortTs(b.key) - leadKeySortTs(a.key));
    return leads;
  },

  /**
   * Direct lead counts per folderKey — SQL GROUP BY only (no Node JSON.parse of leads).
   * Used by the Folders lite page so rows show how many leads are filed without a full getAllLeads.
   * @returns {Promise<Record<string, number>>}
   */
  async countLeadsByFolderKey(workspaceId) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'countLeadsByFolderKey');
    const aliasStr = readLegacyDefaultAlias();
    const includeLegacyDefault = !!(aliasStr && aliasStr === wid);
    const leadWs =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.workspaceId')";
    const folderKeyExpr =
      "json_extract(CASE WHEN json_valid(value) THEN value END, '$.folderKey')";
    const rows = includeLegacyDefault
      ? sqlite
          .prepare(
            `SELECT ${folderKeyExpr} AS folderKey, COUNT(*) AS c
             FROM kv
             WHERE key LIKE 'lead:%'
               AND (
                 ${leadWs} = ?
                 OR ${leadWs} IS NULL
                 OR ${leadWs} = ''
                 OR ${leadWs} = 'default'
               )
             GROUP BY folderKey`,
          )
          .all(wid)
      : sqlite
          .prepare(
            `SELECT ${folderKeyExpr} AS folderKey, COUNT(*) AS c
             FROM kv
             WHERE key LIKE 'lead:%'
               AND ${leadWs} = ?
             GROUP BY folderKey`,
          )
          .all(wid);
    const out = {};
    for (const row of rows || []) {
      const fk = row && row.folderKey != null ? String(row.folderKey).trim() : '';
      if (!fk) continue;
      out[fk] = Number(row.c) || 0;
    }
    return out;
  },

  async createFolder(workspaceId, name, meta = {}) {
    const wid = workspaceId || 'default';
    // Include random suffix — Date.now() alone can collide when creating folders in a tight loop.
    const key = `folder:${wid}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const folder = {
      name: String(name || '').trim(),
      workspaceId: wid,
      createdAt: new Date().toISOString(),
    };
    if (meta && meta.jobType) folder.jobType = String(meta.jobType);
    if (meta && meta.isPipelineDefault) folder.isPipelineDefault = true;
    if (meta && meta.parentFolderKey) folder.parentFolderKey = String(meta.parentFolderKey);
    if (meta && meta.isTradeFolder) folder.isTradeFolder = true;
    if (meta && meta.tradeSlug) folder.tradeSlug = String(meta.tradeSlug);
    if (meta && meta.searchPreset && typeof meta.searchPreset === 'object') {
      folder.searchPreset = meta.searchPreset;
    }
    if (meta && meta.infoPack && typeof meta.infoPack === 'object') {
      folder.infoPack = meta.infoPack;
    }
    kvSet(key, JSON.stringify(folder));
    return { key, ...folder };
  },

  async renameFolder(workspaceId, folderKey, name) {
    const wid = workspaceId || 'default';
    const fullKey = folderKey.startsWith('folder:') ? folderKey : `folder:${wid}:${folderKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((existing.workspaceId || 'default') !== wid) return null;
    const nextName = String(name || '').trim().slice(0, 120);
    if (!nextName) {
      const err = new Error('Folder name is required.');
      err.code = 'FOLDER_NAME_REQUIRED';
      throw err;
    }
    const updated = { ...existing, name: nextName, updatedAt: new Date().toISOString() };
    kvSet(fullKey, JSON.stringify(updated));
    return { key: fullKey, ...updated };
  },

  async deleteFolder(workspaceId, folderKey) {
    const wid = workspaceId || 'default';
    const fullKey = folderKey.startsWith('folder:') ? folderKey : `folder:${wid}:${folderKey}`;
    const raw = kvGet(fullKey);
    if (raw) {
      const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if ((existing.workspaceId || 'default') === wid) {
        kvDelete(fullKey);
      }
    }
  },

  async getFolder(workspaceId, folderKey) {
    const wid = workspaceId || 'default';
    const fullKey = folderKey.startsWith('folder:') ? folderKey : `folder:${wid}:${folderKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    try {
      const f = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if ((f.workspaceId || 'default') !== wid) return null;
      return { key: fullKey, ...f };
    } catch {
      return null;
    }
  },

  async updateFolder(workspaceId, folderKey, patch) {
    const wid = workspaceId || 'default';
    const fullKey = folderKey.startsWith('folder:') ? folderKey : `folder:${wid}:${folderKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((existing.workspaceId || 'default') !== wid) return null;
    const updated = {
      ...existing,
      ...patch,
      workspaceId: wid,
      updatedAt: new Date().toISOString(),
    };
    if (Object.prototype.hasOwnProperty.call(patch, 'infoPack') && patch.infoPack == null) {
      delete updated.infoPack;
    }
    if (Object.prototype.hasOwnProperty.call(patch, 'outreachAutomation') && patch.outreachAutomation == null) {
      delete updated.outreachAutomation;
    }
    kvSet(fullKey, JSON.stringify(updated));
    return { key: fullKey, ...updated };
  },

  async unassignLeadsFromFolder(workspaceId, folderKey) {
    const wid = workspaceId || 'default';
    const fk = String(folderKey || '').trim();
    if (!fk) return 0;
    const keys = kvList('lead:');
    let count = 0;
    for (const key of keys) {
      const lead = await this.getLead(key);
      if (!lead || (lead.workspaceId || 'default') !== wid) continue;
      if (String(lead.folderKey || '').trim() !== fk) continue;
      // eslint-disable-next-line no-await-in-loop
      await this.updateLead(key, { folderKey: '' });
      count += 1;
    }
    return count;
  },

  async reassignLeadsToFolder(workspaceId, fromFolderKey, toFolderKey) {
    const wid = workspaceId || 'default';
    const fromKey = String(fromFolderKey || '').trim();
    const toKey = String(toFolderKey || '').trim();
    if (!fromKey || !toKey || fromKey === toKey) return 0;
    // Workspace-scoped + yielding — never kvList('lead:') (blocks the event loop on large DBs).
    const leads = await this.getAllLeads(wid);
    let count = 0;
    for (let i = 0; i < leads.length; i++) {
      if (i > 0 && i % 80 === 0) {
        await new Promise((r) => setImmediate(r));
      }
      const lead = leads[i];
      if (!lead || String(lead.folderKey || '').trim() !== fromKey) continue;
      const key = lead.key || lead.id;
      if (!key) continue;
      // eslint-disable-next-line no-await-in-loop
      await this.updateLead(key, { folderKey: toKey });
      count += 1;
    }
    return count;
  },

  // --- Tags (workspace label catalog + per-lead tag keys) ---

  normalizeTagKeys(raw) {
    if (!Array.isArray(raw)) return [];
    return [...new Set(raw.map((k) => String(k || '').trim()).filter(Boolean))];
  },

  async listTags(workspaceId) {
    const wid = workspaceId || 'default';
    const keys = kvList(`tag:${wid}:`);
    const out = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const t = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!t || typeof t !== 'object') continue;
        out.push({
          key,
          ...t,
          isActive: t.isActive === false ? false : true,
        });
      } catch {
        continue;
      }
    }
    return out.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' }));
  },

  async createTag(workspaceId, name, color) {
    const wid = workspaceId || 'default';
    const label = String(name || '').trim();
    if (!label) throw new Error('Tag name is required.');
    // Include random suffix — Date.now() alone can collide when creating tags in a tight loop.
    const key = `tag:${wid}:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
    const tag = {
      name: label,
      color: normalizeTagColor(color, TAG_COLOR_PALETTE[Math.floor(Math.random() * TAG_COLOR_PALETTE.length)]),
      workspaceId: wid,
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    kvSet(key, JSON.stringify(tag));
    return { key, ...tag };
  },

  async setTagActive(workspaceId, tagKey, isActive) {
    const wid = workspaceId || 'default';
    const fullKey = tagKey.startsWith('tag:') ? tagKey : `tag:${wid}:${tagKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((existing.workspaceId || 'default') !== wid) return null;
    const updated = {
      ...existing,
      isActive: isActive === true,
      updatedAt: new Date().toISOString(),
    };
    kvSet(fullKey, JSON.stringify(updated));
    return { key: fullKey, ...updated };
  },

  async renameTag(workspaceId, tagKey, name) {
    const wid = workspaceId || 'default';
    const fullKey = tagKey.startsWith('tag:') ? tagKey : `tag:${wid}:${tagKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((existing.workspaceId || 'default') !== wid) return null;
    const updated = {
      ...existing,
      name: String(name || '').trim(),
      updatedAt: new Date().toISOString(),
    };
    kvSet(fullKey, JSON.stringify(updated));
    return { key: fullKey, ...updated };
  },

  async setTagColor(workspaceId, tagKey, color) {
    const wid = workspaceId || 'default';
    const fullKey = tagKey.startsWith('tag:') ? tagKey : `tag:${wid}:${tagKey}`;
    const raw = kvGet(fullKey);
    if (!raw) return null;
    const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if ((existing.workspaceId || 'default') !== wid) return null;
    const updated = {
      ...existing,
      color: normalizeTagColor(color, existing.color),
      updatedAt: new Date().toISOString(),
    };
    kvSet(fullKey, JSON.stringify(updated));
    return { key: fullKey, ...updated };
  },

  async deleteTag(workspaceId, tagKey) {
    const wid = workspaceId || 'default';
    const fullKey = tagKey.startsWith('tag:') ? tagKey : `tag:${wid}:${tagKey}`;
    const raw = kvGet(fullKey);
    if (raw) {
      const existing = typeof raw === 'string' ? JSON.parse(raw) : raw;
      if ((existing.workspaceId || 'default') === wid) {
        kvDelete(fullKey);
      }
    }
    const leads = await this.getAllLeads(wid);
    for (const lead of leads) {
      const tags = this.normalizeTagKeys(lead.tags);
      if (!tags.includes(fullKey)) continue;
      // eslint-disable-next-line no-await-in-loop
      await this.updateLead(lead.key, { tags: tags.filter((t) => t !== fullKey) });
    }
  },

  async setLeadTags(leadKey, tagKeys, workspaceId) {
    const storageKey =
      (await this.resolveLeadStorageKey(leadKey, workspaceId)) || String(leadKey || '').trim();
    if (!storageKey) return null;
    const tags = this.normalizeTagKeys(tagKeys);
    return this.updateLead(storageKey, { tags }, workspaceId);
  },

  // --- Schedules ---

  async saveSchedule(scheduleData) {
    const key = `schedule:${Date.now()}`;
    kvSet(key, JSON.stringify({ ...scheduleData, lastRun: null }));
    return key;
  },

  async getSchedule(key) {
    const raw = kvGet(key);
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  },

  async listSchedules() {
    const keys = kvList('schedule:');
    const schedules = [];
    for (const key of keys) {
      const data = await this.getSchedule(key);
      if (data) {
        schedules.push({ key, ...data });
      }
    }
    return schedules;
  },

  async updateSchedule(key, updateData) {
    const existing = await this.getSchedule(key);
    if (!existing) return null;
    const updated = { ...existing, ...updateData };
    kvSet(key, JSON.stringify(updated));
    return updated;
  },

  async deleteSchedule(key) {
    kvDelete(key);
  },

  // --- Site Metadata Cache ---

  async getSiteMetadata(url) {
    if (!url || url === 'N/A') return null;
    const domain = url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").split('/')[0].toLowerCase();
    const key = `site_meta:${domain}`;
    const raw = kvGet(key);
    if (!raw) return null;
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  },

  async saveSiteMetadata(url, metaData) {
    if (!url || url === 'N/A') return;
    const domain = url.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").split('/')[0].toLowerCase();
    const key = `site_meta:${domain}`;
    const enriched = {
      ...metaData,
      lastEnriched: new Date().toISOString()
    };
    kvSet(key, JSON.stringify(enriched));
    return key;
  },

  // --- Analytics (Visits) ---

  normalizeVisitPath(p) {
    if (!p || typeof p !== 'string') return '/';
    let s = p.trim() || '/';
    const hash = s.indexOf('#');
    if (hash >= 0) s = s.slice(0, hash);
    const q = s.indexOf('?');
    if (q >= 0) s = s.slice(0, q);
    if (s.length > 1 && s.endsWith('/')) s = s.replace(/\/+$/, '');
    return s || '/';
  },

  normalizeVisitIp(ip) {
    if (!ip) return '';
    let s = String(ip).split(',')[0].trim();
    if (s.startsWith('::ffff:')) s = s.slice(7);
    return s;
  },

  async saveVisit(visitData) {
    const windowMs = Math.max(
      5000,
      parseInt(process.env.VISIT_DEDUPE_WINDOW_MS || '120000', 10) || 120000
    );
    const scanCap = Math.max(20, parseInt(process.env.VISIT_DEDUPE_SCAN || '200', 10) || 200);

    const ipNorm = this.normalizeVisitIp(visitData.ip);
    const pathNorm = this.normalizeVisitPath(visitData.path);
    const now = Date.now();

    const skipDedupe =
      !ipNorm || ipNorm === '127.0.0.1' || ipNorm === '::1' || ipNorm === 'unknown';

    if (!skipDedupe) {
      const keys = kvList('visit:');
      const sortedKeys = keys
        .sort((a, b) => parseInt(b.split(':')[1], 10) - parseInt(a.split(':')[1], 10))
        .slice(0, scanCap);

      for (const key of sortedKeys) {
        const raw = kvGet(key);
        if (!raw) continue;
        try {
          const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
          const vIp = this.normalizeVisitIp(v.ip);
          const vPath = this.normalizeVisitPath(v.path);
          const ts =
            typeof v.timestamp === 'number' ? v.timestamp : parseInt(key.split(':')[1], 10);
          if (vIp === ipNorm && vPath === pathNorm && now - ts < windowMs) {
            return { key, deduped: true };
          }
        } catch (_) {
          /* ignore corrupt row */
        }
      }
    }

    const timestamp = Date.now();
    const key = `visit:${timestamp}`;
    const payload = {
      ...visitData,
      ip: ipNorm || visitData.ip,
      path: pathNorm,
      timestamp,
    };
    kvSet(key, JSON.stringify(payload));
    return { key, deduped: false };
  },

  async getAllVisits() {
    // Newest visits only. Parsing every historical hit blocked Reports (and any
    // page requested while that scan held the main thread).
    const limit = 2000;
    const rows = sqlite
      .prepare(`SELECT key, value FROM kv WHERE key LIKE 'visit:%' ORDER BY key DESC LIMIT ?`)
      .all(limit);
    const visits = [];
    for (const row of rows) {
      const raw = row && row.value;
      if (!raw) continue;
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        visits.push(parsed);
      } catch (e) {
        console.error(`Error parsing visit ${row && row.key}:`, e.message);
      }
    }
    return visits;
  },

  // --- Background Tasks / Notifications ---

  async setActiveJob(jobData) {
    const key = 'active_job';
    kvSet(key, JSON.stringify({
      ...jobData,
      status: 'processing',
      startedAt: new Date().toISOString()
    }));
  },

  _readActiveJobRaw() {
    const raw = kvGet('active_job');
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch (e) {
      console.warn('[active_job] Failed to parse active job:', e && e.message);
      return null;
    }
  },

  /** True when job has no workspace (legacy) or matches the given workspace id. */
  jobMatchesWorkspace(job, workspaceId) {
    if (!job) return false;
    const filterWid = workspaceId != null ? String(workspaceId).trim() : '';
    if (!filterWid) return true;
    const jobWid = String(job.workspaceId || '').trim();
    if (!jobWid) return true;
    return jobWid === filterWid;
  },

  /**
   * @param {string} [workspaceId] When set, hide active jobs that belong to another workspace
   *   (global queue coordination should omit this so busy checks stay process-wide).
   */
  async getActiveJob(workspaceId) {
    const job = this._readActiveJobRaw();
    if (!job) return null;
    if (isLeadRunJobStale(job.startedAt)) {
      console.warn(
        '[active_job] Reaping stale search job started at',
        job.startedAt,
        job.keyword || job.query || job.type || ''
      );
      await this.clearActiveJob({
        failed: true,
        error:
          'Search timed out before finishing. Check History — leads may already be saved.',
      });
      return null;
    }
    if (!this.jobMatchesWorkspace(job, workspaceId)) return null;
    return job;
  },

  /** Searches run in-process, so one still marked running at boot died with the previous process. */
  async failOrphanedActiveJob() {
    const job = this._readActiveJobRaw();
    if (!job) return null;
    if (job.resume && !(job.resumeCount >= 1)) {
      console.warn('[active_job] Resuming search interrupted by restart:', job.keyword || job.query || job.type || '');
      // Lazy require: searchResume depends on this module.
      await require('./searchResume').resumeInterruptedSearch(job);
      return job;
    }
    console.warn('[active_job] Failing search orphaned by restart:', job.keyword || job.query || job.type || '');
    await this.clearActiveJob({
      failed: true,
      error: 'Search stopped because the app restarted for an update. Run it again — leads found before the restart may already be saved.',
    });
    return job;
  },

  async clearActiveJob(meta = {}) {
    const active = this._readActiveJobRaw();
    let snapshot = active;
    if (!snapshot) {
      try {
        snapshot = await this.getLatestFinishedJob();
      } catch {
        snapshot = null;
      }
    }
    snapshot = snapshot || {};
    const finishedAt = new Date().toISOString();
    const hasCompletion =
      meta.failed ||
      meta.resultCount != null ||
      meta.searchKey != null ||
      Object.keys(snapshot).length > 0;
    if (hasCompletion) {
      if (meta.failed) {
        if (active && active.workspaceId) {
          await this.saveSearch({
            status: 'failed',
            error: String(meta.error || 'Search failed'),
            jobType: active.jobType,
            keyword: active.keyword || active.query || active.label || '',
            city: active.city || '',
            state: active.state || '',
            maxResults: active.maxResults,
            targetFolderKey: active.targetFolderKey || '',
            targetFolderName: active.targetFolderName || '',
            source: active.source || 'run',
            resultCount: 0,
            results: [],
            timestamp: finishedAt,
            workspaceId: active.workspaceId,
            createdBy: active.createdBy || '',
          });
        }
      }
      const finished = meta.failed
        ? {
            ...snapshot,
            status: 'failed',
            error: String(meta.error || 'Search failed'),
            finishedAt,
            isRead: false,
            source: snapshot.source || 'run',
          }
        : {
            ...snapshot,
            status: 'completed',
            error: undefined,
            finishedAt,
            isRead: false,
            source: snapshot.source || 'run',
            resultCount: meta.resultCount != null ? meta.resultCount : snapshot.resultCount,
            searchKey: meta.searchKey != null ? meta.searchKey : snapshot.searchKey,
            savedCount: meta.savedCount != null ? meta.savedCount : snapshot.savedCount,
          };
      kvSet('latest_finished_job', JSON.stringify(finished));
      if (active) {
        // Lazy require: pushNotifications depends on this module.
        require('./pushNotifications').notifyJobFinished(finished);
      }
    }
    kvDelete('active_job');
  },

  /**
   * @param {string} [workspaceId] When set, ignore finished jobs from another workspace
   *   so the bell / status poll only surfaces the active workspace's search.
   */
  async getLatestFinishedJob(workspaceId) {
    const raw = kvGet('latest_finished_job');
    if (!raw) return null;
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!this.jobMatchesWorkspace(data, workspaceId)) return null;
    return data;
  },

  async markNotificationRead(workspaceId) {
    const filterWid = workspaceId != null ? String(workspaceId).trim() : '';
    const raw = kvGet('latest_finished_job');
    if (!raw) return;
    const data = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!data) return;
    if (filterWid && !this.jobMatchesWorkspace(data, filterWid)) return;
    kvSet('latest_finished_job', JSON.stringify({ ...data, isRead: true }));
  },

  async recordCompletedSearchNotification({
    keyword,
    city,
    state,
    maxResults,
    resultCount,
    source = 'scheduled',
    workspaceId,
    workspaceName,
  }) {
    const finishedAt = new Date().toISOString();
    kvSet(
      'latest_finished_job',
      JSON.stringify({
        type: 'search',
        keyword: String(keyword || ''),
        city: String(city || ''),
        state: String(state || ''),
        maxResults: maxResults != null ? maxResults : 20,
        resultCount: resultCount != null ? resultCount : 0,
        status: 'completed',
        finishedAt,
        isRead: false,
        source: String(source || 'scheduled'),
        workspaceId: workspaceId != null ? String(workspaceId) : '',
        workspaceName: workspaceName != null ? String(workspaceName) : '',
      })
    );
  },

  // --- Daily action tracker ---

  _emailKeyFragment(email) {
    return String(email || 'anon').replace(/[^a-zA-Z0-9]/g, '_');
  },

  async saveDailyTracker(workspaceId, email, dateStr, metrics) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'saveDailyTracker');
    const fragment = this._emailKeyFragment(email);
    const key = `daily_tracker:${wid}:${fragment}:${dateStr}`;
    const existingRaw = kvGet(key);
    let existing = {};
    if (existingRaw) {
      try {
        existing = typeof existingRaw === 'string' ? JSON.parse(existingRaw) : existingRaw;
      } catch {
        existing = {};
      }
    }
    const merged = {
      ...existing,
      coldEmails: metrics.coldEmails != null ? metrics.coldEmails : existing.coldEmails ?? 0,
      coldDms: metrics.coldDms != null ? metrics.coldDms : existing.coldDms ?? 0,
      coldCalls: metrics.coldCalls != null ? metrics.coldCalls : existing.coldCalls ?? 0,
      upworkBids: metrics.upworkBids != null ? metrics.upworkBids : existing.upworkBids ?? 0,
      socialPosts: metrics.socialPosts != null ? metrics.socialPosts : existing.socialPosts ?? 0,
      adCreatives: metrics.adCreatives != null ? metrics.adCreatives : existing.adCreatives ?? 0,
      notes: metrics.notes != null ? metrics.notes : existing.notes ?? '',
      callNotes: metrics.callNotes != null ? metrics.callNotes : existing.callNotes ?? '',
      email,
      date: dateStr,
      updatedAt: new Date().toISOString(),
    };
    kvSet(key, JSON.stringify(merged));
    return merged;
  },

  async getDailyTracker(workspaceId, email, dateStr) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'getDailyTracker');
    const fragment = this._emailKeyFragment(email);
    const key = `daily_tracker:${wid}:${fragment}:${dateStr}`;
    let raw = kvGet(key);
    if (!raw) {
      const legacyKey = `daily_tracker:${fragment}:${dateStr}`;
      raw = kvGet(legacyKey);
    }
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async listDailyTrackers(workspaceId, email, limit = 14) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'listDailyTrackers');
    const fragment = this._emailKeyFragment(email);
    const prefix = `daily_tracker:${wid}:${fragment}:`;
    const keys = kvList(prefix);
    const sorted = keys.sort((a, b) => {
      const da = (a && a.split(':').pop()) || '';
      const db = (b && b.split(':').pop()) || '';
      return db.localeCompare(da);
    });
    const slice = sorted.slice(0, limit);
    const rows = [];
    for (const key of slice) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        rows.push(parsed);
      } catch {
        /* skip */
      }
    }
    return rows;
  },

  _actionPlanMonthKey(workspaceId, email, year, month) {
    const wid = workspaceId || 'default';
    const frag = this._emailKeyFragment(email);
    const y = parseInt(year, 10);
    const m = Math.min(12, Math.max(1, parseInt(month, 10)));
    return `action_plan:${wid}:${frag}:${y}-${String(m).padStart(2, '0')}`;
  },

  async getActionPlanMonth(workspaceId, email, year, month) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'getActionPlanMonth');
    const key = this._actionPlanMonthKey(wid, email, year, month);
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveActionPlanMonth(workspaceId, email, year, month, data) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'saveActionPlanMonth');
    const key = this._actionPlanMonthKey(wid, email, year, month);
    const existing = (await this.getActionPlanMonth(wid, email, year, month)) || {};
    const merged = {
      ...existing,
      ...(data || {}),
      email,
      year: parseInt(year, 10),
      month: parseInt(month, 10),
      updatedAt: new Date().toISOString(),
    };
    kvSet(key, JSON.stringify(merged));
    return merged;
  },

  _actionPlanCatalogKey(workspaceId, email) {
    const wid = workspaceId || 'default';
    const frag = this._emailKeyFragment(email);
    return `action_plan_catalog:${wid}:${frag}`;
  },

  async getActionPlanCatalog(workspaceId, email) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'getActionPlanCatalog');
    const key = this._actionPlanCatalogKey(wid, email);
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveActionPlanCatalog(workspaceId, email, data) {
    const wid = await this._resolveWorkspaceIdForWrite(workspaceId);
    assertLeadScopedWorkspaceId(wid, 'saveActionPlanCatalog');
    const key = this._actionPlanCatalogKey(wid, email);
    const merged = {
      ...(data || {}),
      email,
      updatedAt: new Date().toISOString(),
    };
    kvSet(key, JSON.stringify(merged));
    return merged;
  },

  // --- Personal tasks (checklist + kanban) ---

  /**
   * Key fragments one person's tasks may live under: the email as signed in, lowercased, and its
   * adhello.io ↔ adhello.ai alias (same user on either host / device).
   */
  _userTaskEmailFragments(email) {
    const { emailAliases } = require('./workspaceService');
    const frags = new Set();
    for (const em of emailAliases(email)) frags.add(this._emailKeyFragment(em));
    if (!frags.size) frags.add(this._emailKeyFragment('').toLowerCase());
    return frags;
  },

  _userTaskKey(workspaceId, email, taskId) {
    const wid = workspaceId || 'default';
    const frag = this._emailKeyFragment(String(email || '').trim().toLowerCase());
    return `user_task:${wid}:${frag}:${taskId}`;
  },

  /** Every stored task key for this user (any casing, either AdHello domain). */
  _userTaskKeysFor(workspaceId, email) {
    const wid = workspaceId || 'default';
    const prefix = `user_task:${wid}:`;
    const mine = this._userTaskEmailFragments(email);
    const out = [];
    for (const key of kvList(prefix)) {
      const rest = key.slice(prefix.length);
      const cut = rest.indexOf(':');
      if (cut <= 0) continue;
      if (!mine.has(rest.slice(0, cut).toLowerCase())) continue;
      out.push({ key, taskId: rest.slice(cut + 1) });
    }
    return out;
  },

  async listUserTasks(workspaceId, email) {
    const byId = new Map();
    for (const { key } of this._userTaskKeysFor(workspaceId, email)) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const t = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!t || !t.id) continue;
        const prev = byId.get(t.id);
        if (!prev || String(t.updatedAt || '') > String(prev.updatedAt || '')) byId.set(t.id, t);
      } catch {
        /* skip */
      }
    }
    const tasks = [...byId.values()];
    const colOrder = { backlog: 0, todo: 1, doing: 2, done: 3 };
    tasks.sort((a, b) => {
      const ca = colOrder[a.column] ?? 9;
      const cb = colOrder[b.column] ?? 9;
      if (ca !== cb) return ca - cb;
      return (a.sort || 0) - (b.sort || 0);
    });
    return tasks;
  },

  async saveUserTask(workspaceId, email, task) {
    const id = String(task.id || '').trim();
    if (!id) throw new Error('Task id is required.');
    const now = new Date().toISOString();
    let scheduledAt = null;
    if (task.scheduledAt != null && task.scheduledAt !== '') {
      const ts = Date.parse(String(task.scheduledAt));
      if (Number.isFinite(ts)) scheduledAt = new Date(ts).toISOString();
    }
    let leadKey = null;
    if (task.leadKey != null && String(task.leadKey).trim() !== '') {
      const lk = String(task.leadKey).trim();
      if (lk.startsWith('lead:')) leadKey = lk.slice(0, 200);
    }
    let remindMinutesBefore = null;
    if (task.remindMinutesBefore != null && task.remindMinutesBefore !== '') {
      const n = parseInt(task.remindMinutesBefore, 10);
      if (Number.isFinite(n) && n > 0) remindMinutesBefore = Math.min(n, 24 * 60);
    }
    const payload = {
      id,
      title: String(task.title || '').trim() || 'Untitled',
      column: task.column || 'todo',
      sort: typeof task.sort === 'number' ? task.sort : Date.now(),
      createdAt: task.createdAt || now,
      updatedAt: now,
      scheduledAt,
      leadKey,
      remindMinutesBefore,
    };
    const source = task.source != null ? String(task.source).trim().toLowerCase() : '';
    if (source) payload.source = source;
    const href = task.href != null ? String(task.href).trim() : '';
    if (href && href.startsWith('/') && !href.startsWith('//')) {
      payload.href = href.slice(0, 500);
    }
    const copies = this._userTaskKeysFor(workspaceId, email).filter((k) => k.taskId === id);
    const key = copies.length ? copies[0].key : this._userTaskKey(workspaceId, email, id);
    kvSet(key, JSON.stringify(payload));
    for (const extra of copies.slice(1)) kvDelete(extra.key);
    return payload;
  },

  async deleteUserTask(workspaceId, email, taskId) {
    const id = String(taskId || '');
    for (const { key, taskId: tid } of this._userTaskKeysFor(workspaceId, email)) {
      if (tid === id) kvDelete(key);
    }
  },

  // --- Saved resources (per workspace + user) ---

  _userResourceKey(workspaceId, email, resourceId) {
    const wid = workspaceId || 'default';
    const frag = this._emailKeyFragment(email);
    return `user_resource:${wid}:${frag}:${resourceId}`;
  },

  async listUserResources(workspaceId, email) {
    const wid = workspaceId || 'default';
    const frag = this._emailKeyFragment(email);
    const prefix = `user_resource:${wid}:${frag}:`;
    const keys = kvList(prefix);
    const resources = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (r && r.id && r.url) resources.push(r);
      } catch {
        /* skip */
      }
    }
    resources.sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return tb - ta;
    });
    return resources;
  },

  async saveUserResource(workspaceId, email, resource) {
    const id = String(resource.id || '').trim();
    if (!id) throw new Error('Resource id is required.');
    const now = new Date().toISOString();
    const url = String(resource.url || '').trim();
    if (!url) throw new Error('URL is required.');
    const kind = String(resource.kind || 'link').toLowerCase();
    const allowedKinds = new Set(['youtube', 'drive', 'x', 'link']);
    const safeKind = allowedKinds.has(kind) ? kind : 'link';
    const payload = {
      id,
      url,
      title: String(resource.title || '').trim() || url,
      note: String(resource.note || '').trim(),
      kind: safeKind,
      createdAt: resource.createdAt || now,
      updatedAt: now,
    };
    const key = this._userResourceKey(workspaceId, email, id);
    kvSet(key, JSON.stringify(payload));
    return payload;
  },

  async deleteUserResource(workspaceId, email, resourceId) {
    const key = this._userResourceKey(workspaceId, email, resourceId);
    kvDelete(key);
  },

  // --- Facebook Groups (workspace library) ---

  _normalizeFbGroupPosts(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((p) => p && String(p.text || '').trim())
      .slice(0, 40)
      .map((p) => ({
        id: String(p.id || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 40),
        text: String(p.text || '').trim().slice(0, 4000),
        postedAt: String(p.postedAt || '').trim().slice(0, 40),
        createdAt: String(p.createdAt || '').trim().slice(0, 40),
      }));
  },

  _normalizeFbGroupNotes(raw) {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((n) => n && String(n.text || '').trim())
      .slice(0, 40)
      .map((n) => ({
        id: String(n.id || `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`).slice(0, 40),
        text: String(n.text || '').trim().slice(0, 4000),
        createdAt: String(n.createdAt || '').trim().slice(0, 40),
      }));
  },

  _normalizeFbGroupTags(raw) {
    const list = Array.isArray(raw)
      ? raw
      : String(raw || '')
          .split(/[,#]+/)
          .map((t) => t.trim());
    const seen = new Set();
    const out = [];
    for (const t of list) {
      const tag = String(t || '')
        .trim()
        .replace(/^#/, '')
        .slice(0, 40);
      if (!tag) continue;
      const key = tag.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(tag);
      if (out.length >= 20) break;
    }
    return out;
  },

  _workspaceFbGroupKey(workspaceId, groupId) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(groupId || '').trim();
    return `ws_fb_group:${wid}:${id}`;
  },

  async listWorkspaceFbGroups(workspaceId) {
    const wid = String(workspaceId || 'default').trim();
    const prefix = `ws_fb_group:${wid}:`;
    const keys = kvList(prefix);
    const groups = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const g = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (g && g.id && g.url) groups.push(g);
      } catch {
        /* skip */
      }
    }
    groups.sort((a, b) => {
      const ba = a && (a.bookmarked === true || a.bookmarked === 1) ? 1 : 0;
      const bb = b && (b.bookmarked === true || b.bookmarked === 1) ? 1 : 0;
      if (bb !== ba) return bb - ba;
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return tb - ta;
    });
    return groups;
  },

  async saveWorkspaceFbGroup(workspaceId, group) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(group.id || '').trim();
    if (!id) throw new Error('Group id is required.');
    const now = new Date().toISOString();
    const url = String(group.url || '').trim();
    if (!url) throw new Error('URL is required.');
    const payload = {
      id,
      url,
      title: String(group.title || '').trim() || url,
      note: String(group.note || '').trim().slice(0, 2000),
      category: String(group.category || '').trim().slice(0, 80),
      location: String(group.location || '').trim().slice(0, 120),
      privacy: String(group.privacy || '').trim().toLowerCase() === 'private'
        ? 'private'
        : String(group.privacy || '').trim().toLowerCase() === 'public'
          ? 'public'
          : '',
      memberCount:
        group.memberCount != null && Number.isFinite(Number(group.memberCount))
          ? Math.max(0, Math.round(Number(group.memberCount)))
          : null,
      memberCountLabel: String(group.memberCountLabel || '').trim().slice(0, 40),
      lastPosted: String(group.lastPosted || '').trim().slice(0, 80),
      lastVisited: String(group.lastVisited || '').trim().slice(0, 40),
      adminContact: String(group.adminContact || '').trim().slice(0, 200),
      bookmarked: group.bookmarked === true || group.bookmarked === 1 || group.bookmarked === '1',
      posts: this._normalizeFbGroupPosts(group.posts),
      notes: this._normalizeFbGroupNotes(
        Array.isArray(group.notes) && group.notes.length
          ? group.notes
          : group.note
            ? [{ id: 'legacy', text: String(group.note).trim(), createdAt: group.updatedAt || now }]
            : [],
      ),
      tags: this._normalizeFbGroupTags(group.tags),
      createdAt: group.createdAt || now,
      updatedAt: now,
    };
    // Keep legacy `note` in sync with the latest notes entry when notes exist.
    if (payload.notes.length) {
      payload.note = payload.notes[0].text.slice(0, 2000);
    } else {
      payload.note = String(group.note || '').trim().slice(0, 2000);
    }
    if (group.addedBy) payload.addedBy = String(group.addedBy).trim().slice(0, 320);
    kvSet(this._workspaceFbGroupKey(wid, id), JSON.stringify(payload));
    return payload;
  },

  async deleteWorkspaceFbGroup(workspaceId, groupId) {
    const id = String(groupId || '').trim();
    if (!id) return false;
    kvDelete(this._workspaceFbGroupKey(workspaceId, id));
    return true;
  },

  async getWorkspaceFbGroup(workspaceId, groupId) {
    const raw = kvGet(this._workspaceFbGroupKey(workspaceId, groupId));
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  // --- Workspace resources (shared links) ---

  _workspaceResourceKey(workspaceId, resourceId) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(resourceId || '').trim();
    return `ws_resource:${wid}:${id}`;
  },

  async listWorkspaceResources(workspaceId) {
    const wid = String(workspaceId || 'default').trim();
    const prefix = `ws_resource:${wid}:`;
    const keys = kvList(prefix);
    const resources = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!r || !r.id) continue;
        const kind = String(r.kind || '').toLowerCase();
        const hasUrl = !!String(r.url || '').trim();
        const hasNote = !!String(r.note || '').trim();
        if (hasUrl || kind === 'note' || hasNote) resources.push(r);
      } catch {
        /* skip */
      }
    }
    resources.sort((a, b) => {
      const ta = Date.parse(a.updatedAt || a.createdAt || '') || 0;
      const tb = Date.parse(b.updatedAt || b.createdAt || '') || 0;
      return tb - ta;
    });
    return resources;
  },

  async saveWorkspaceResource(workspaceId, resource) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(resource.id || '').trim();
    if (!id) throw new Error('Resource id is required.');
    const now = new Date().toISOString();
    const url = String(resource.url || '').trim();
    const note = String(resource.note || '').trim();
    const kind = String(resource.kind || 'link').toLowerCase();
    const allowedKinds = new Set(['youtube', 'drive', 'x', 'link', 'note']);
    const safeKind = allowedKinds.has(kind) ? kind : 'link';
    const isNote = safeKind === 'note' || (!url && !!note);
    if (!url && !isNote) throw new Error('URL is required.');
    if (isNote && !note && !String(resource.title || '').trim()) {
      throw new Error('Note text is required.');
    }
    const titleFallback = isNote
      ? note.split('\n')[0].slice(0, 120) || 'Note'
      : url;
    const payload = {
      id,
      url: isNote ? '' : url,
      title: String(resource.title || '').trim() || titleFallback,
      note,
      kind: isNote ? 'note' : safeKind,
      createdAt: resource.createdAt || now,
      updatedAt: now,
    };
    if (resource.addedBy) payload.addedBy = String(resource.addedBy).trim().slice(0, 320);
    if (resource.sourceType) payload.sourceType = String(resource.sourceType).trim().slice(0, 32);
    if (resource.fileName) payload.fileName = String(resource.fileName).trim().slice(0, 320);
    if (resource.mimeType) payload.mimeType = String(resource.mimeType).trim().slice(0, 160);
    if (resource.storagePath) payload.storagePath = String(resource.storagePath).trim().slice(0, 1200);
    if (resource.sizeBytes != null) {
      const n = Number(resource.sizeBytes);
      if (Number.isFinite(n) && n >= 0) payload.sizeBytes = Math.round(n);
    }
    const key = this._workspaceResourceKey(wid, id);
    kvSet(key, JSON.stringify(payload));
    return payload;
  },

  async deleteWorkspaceResource(workspaceId, resourceId) {
    const wid = String(workspaceId || 'default').trim();
    const key = this._workspaceResourceKey(wid, resourceId);
    kvDelete(key);
  },

  _workspaceSopKey(workspaceId, sopId) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(sopId || '').trim();
    return `ws_sop:${wid}:${id}`;
  },

  async listWorkspaceSops(workspaceId) {
    const wid = String(workspaceId || 'default').trim();
    const prefix = `ws_sop:${wid}:`;
    const keys = kvList(prefix);
    const sops = [];
    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (r && r.id && r.title) sops.push(r);
      } catch {
        /* skip */
      }
    }
    sops.sort((a, b) => {
      const ta = String(a.title || '').toLowerCase();
      const tb = String(b.title || '').toLowerCase();
      if (ta < tb) return -1;
      if (ta > tb) return 1;
      return 0;
    });
    return sops;
  },

  async getWorkspaceSop(workspaceId, sopId) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(sopId || '').trim();
    if (!wid || !id) return null;
    const raw = kvGet(this._workspaceSopKey(wid, id));
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveWorkspaceSop(workspaceId, sop) {
    const wid = String(workspaceId || 'default').trim();
    const id = String((sop && sop.id) || '').trim();
    if (!wid || !id) throw new Error('SOP id is required.');
    const key = this._workspaceSopKey(wid, id);
    kvSet(key, JSON.stringify(sop));
    return sop;
  },

  async deleteWorkspaceSop(workspaceId, sopId) {
    const wid = String(workspaceId || 'default').trim();
    const id = String(sopId || '').trim();
    if (!wid || !id) return;
    kvDelete(this._workspaceSopKey(wid, id));
  },

  async mergeUserResourcesIntoWorkspace(workspaceId, email) {
    const wid = String(workspaceId || 'default').trim();
    if (!wid || !email) return;
    const frag = this._emailKeyFragment(email);
    const legacyPrefix = `user_resource:${wid}:${frag}:`;
    const keys = kvList(legacyPrefix);
    if (!keys.length) return;

    const workspaceList = await this.listWorkspaceResources(wid);
    const urls = new Set(workspaceList.map((r) => r.url).filter(Boolean));

    for (const key of keys) {
      const raw = kvGet(key);
      if (!raw) continue;
      let r;
      try {
        r = typeof raw === 'string' ? JSON.parse(raw) : raw;
      } catch {
        kvDelete(key);
        continue;
      }
      if (!r || !r.url) {
        kvDelete(key);
        continue;
      }
      const urlNorm = String(r.url).trim();
      if (urls.has(urlNorm)) {
        kvDelete(key);
        continue;
      }
      const newId = `${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
      try {
        await this.saveWorkspaceResource(wid, {
          ...r,
          id: newId,
          addedBy: email,
        });
        urls.add(urlNorm);
        kvDelete(key);
      } catch {
        /* keep legacy key if save failed */
      }
    }
  },

  // --- Workspaces (multi-seat) ---

  /**
   * @param {string} workspaceId
   * @param {{ failFast?: boolean }} [opts] failFast — busy_timeout 0 so SQLITE_BUSY
   *   throws immediately (Reviews/Q&A hydrate → pending) instead of waiting 5s.
   */
  async getWorkspace(workspaceId, opts = {}) {
    const id = workspaceId != null ? String(workspaceId).trim() : '';
    if (!id) return null;
    const key = `workspace:${id}`;
    const raw =
      opts && opts.failFast && typeof this.tryGetKvSync === 'function'
        ? this.tryGetKvSync(key)
        : kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveWorkspace(workspaceId, doc) {
    const id = workspaceId != null ? String(workspaceId).trim() : '';
    if (!id) throw new Error('saveWorkspace requires workspaceId');
    const next = { ...doc, id };
    keepNewerScriptFields(next, kvGet(`workspace:${id}`));
    kvSet(`workspace:${id}`, JSON.stringify(next));
  },

  // --- 7-day activation ---

  async getActivationState(email) {
    const fragment = this._emailKeyFragment(email);
    const key = `activation:${fragment}`;
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async saveActivationState(email, state) {
    const fragment = this._emailKeyFragment(email);
    const key = `activation:${fragment}`;
    kvSet(key, JSON.stringify(state));
  },

  _morningBriefKey(workspaceId, ymd) {
    return `morningBrief:${workspaceId || 'default'}:${ymd}`;
  },

  async getMorningBrief(workspaceId, ymd) {
    const key = this._morningBriefKey(workspaceId, ymd);
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async setMorningBrief(workspaceId, ymd, payload) {
    const id = workspaceId || 'default';
    const key = this._morningBriefKey(id, ymd);
    kvSet(
      key,
      JSON.stringify({
        ...payload,
        workspaceId: id,
        date: ymd,
        cachedAt: new Date().toISOString(),
      })
    );
  },

  async deleteMorningBrief(workspaceId, ymd) {
    kvDelete(this._morningBriefKey(workspaceId, ymd));
  },

  _prospectingCoachKey(workspaceId) {
    return `pc_coach:${String(workspaceId || 'default').trim()}`;
  },

  async getProspectingCoachCache(workspaceId) {
    const key = this._prospectingCoachKey(workspaceId);
    const raw = kvGet(key);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async setProspectingCoachCache(workspaceId, ymd, payload) {
    const id = String(workspaceId || 'default').trim();
    const y = String(ymd || '').slice(0, 10);
    const key = this._prospectingCoachKey(id);
    const base = payload && typeof payload === 'object' ? payload : {};
    kvSet(
      key,
      JSON.stringify({
        ...base,
        forYmd: y,
        workspaceId: id,
        cachedAt: new Date().toISOString(),
      })
    );
  },

  async deleteProspectingCoachCache(workspaceId) {
    kvDelete(this._prospectingCoachKey(workspaceId));
  },

  async listWorkspaceIds() {
    const keys = kvList('workspace:');
    return keys
      .map((k) => String(k).replace(/^workspace:/, ''))
      .filter(Boolean);
  },

  // --- Hosted site-audit open tracking ---

  _reportViewStorageKey(workspaceId, viewId) {
    const wid = String(workspaceId || 'default').trim();
    return `reportview:${wid}:${String(viewId || '').trim()}`;
  },

  async createReportView({ workspaceId, leadId, ipHash, userAgent }) {
    const wid = String(workspaceId || 'default').trim();
    const id = `rv_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;
    const viewedAt = new Date().toISOString();
    const row = {
      id,
      lead_id: String(leadId || '').trim(),
      viewedAt,
      ip_hash: String(ipHash || '').slice(0, 64),
      user_agent: String(userAgent || '').slice(0, 512),
      duration_seconds: 0,
      workspace_id: wid,
    };
    kvSet(this._reportViewStorageKey(wid, id), JSON.stringify(row));
    return row;
  },

  async getReportView(workspaceId, viewId) {
    const wid = String(workspaceId || 'default').trim();
    const vid = String(viewId || '').trim();
    if (!vid) return null;
    const raw = kvGet(this._reportViewStorageKey(wid, vid));
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async updateReportViewDuration(workspaceId, viewId, durationSeconds, expectedLeadId) {
    const row = await this.getReportView(workspaceId, viewId);
    if (!row) return false;
    const wid = String(workspaceId || 'default').trim();
    if (String(row.workspace_id || '') !== wid) return false;
    if (expectedLeadId && String(row.lead_id) !== String(expectedLeadId)) return false;
    const next = Math.max(
      Number(row.duration_seconds) || 0,
      Math.min(86400, Math.max(0, Math.round(Number(durationSeconds) || 0))),
    );
    row.duration_seconds = next;
    kvSet(this._reportViewStorageKey(wid, viewId), JSON.stringify(row));
    return true;
  },

  async listReportViewsForWorkspaceSince(workspaceId, sinceIso, cap = 500) {
    const wid = String(workspaceId || 'default').trim();
    const prefix = `reportview:${wid}:`;
    const keys = kvList(prefix);
    const sinceMs = Date.parse(sinceIso);
    const sinceOk = Number.isFinite(sinceMs) ? sinceMs : 0;
    const scanLimit = Math.min(Math.max(40, cap), 2000);
    const sortedKeys = keys
      .map((k) => String(k))
      .sort((a, b) => {
        const ida = a.split(':').pop() || '';
        const idb = b.split(':').pop() || '';
        const ta = parseInt((ida.match(/^rv_(\d+)_/) || [, '0'])[1], 10) || 0;
        const tb = parseInt((idb.match(/^rv_(\d+)_/) || [, '0'])[1], 10) || 0;
        return tb - ta;
      })
      .slice(0, scanLimit);

    const rows = [];
    for (const key of sortedKeys) {
      const raw = kvGet(key);
      if (!raw) continue;
      try {
        const r = typeof raw === 'string' ? JSON.parse(raw) : raw;
        const t = Date.parse(r.viewed_at || '');
        if (Number.isFinite(t) && t >= sinceOk) rows.push(r);
      } catch {
        /* skip corrupt */
      }
    }
    rows.sort((a, b) => Date.parse(b.viewed_at || 0) - Date.parse(a.viewed_at || 0));
    return rows;
  },

  // ── Chat Message Persistence ──────────────────────────────────────────────────

  saveChatMessage(sessionId, role, content, source) {
    const sid = sessionId || 'ceo';
    const src = source || 'web';
    const stmt = sqlite.prepare(
      'INSERT INTO chat_messages (session_id, role, content, source) VALUES (?, ?, ?, ?)'
    );
    const result = stmt.run(sid, role, content, src);
    return { id: result.lastInsertRowid, session_id: sid, role, content, source: src };
  },

  getChatHistory(sessionId, limit) {
    const sid = sessionId || 'ceo';
    const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 200);
    const rows = sqlite
      .prepare(
        'SELECT id, role, content, source, created_at FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT ?'
      )
      .all(sid, lim);
    return rows.reverse();
  },

  getRecentChatContext(sessionId, pairCount) {
    const history = this.getChatHistory(sessionId, (pairCount || 10) * 2);
    return history
      .filter(m => m.role === 'user' || m.role === 'assistant')
      .map(m => ({ role: m.role, content: m.content }));
  },

  deleteChatHistory(sessionId) {
    const sid = sessionId || 'ceo';
    sqlite.prepare('DELETE FROM chat_messages WHERE session_id = ?').run(sid);
    return true;
  },

  // ── Team activity (who did what, per workspace) ─────────────────────────────

  insertTeamActivity(row) {
    const result = sqlite
      .prepare(
        `INSERT INTO team_activity
          (workspace_id, actor_email, actor_name, category, action, summary, lead_key, lead_title, lead_count, meta, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.workspaceId,
        row.actorEmail,
        row.actorName || '',
        row.category,
        row.action,
        row.summary || '',
        row.leadKey || null,
        row.leadTitle || null,
        row.leadCount || 0,
        row.meta ? JSON.stringify(row.meta) : null,
        row.createdAt || Date.now()
      );
    return result.lastInsertRowid;
  },

  listTeamActivity({ workspaceId, actorEmail, category, leadKey, since, before, limit } = {}) {
    const where = ['workspace_id = ?'];
    const args = [workspaceId];
    if (actorEmail) {
      where.push('actor_email = ?');
      args.push(actorEmail);
    }
    if (category) {
      where.push('category = ?');
      args.push(category);
    }
    if (leadKey) {
      where.push('lead_key = ?');
      args.push(leadKey);
    }
    if (since) {
      where.push('created_at > ?');
      args.push(since);
    }
    if (before) {
      where.push('created_at < ?');
      args.push(before);
    }
    const lim = Math.min(Math.max(parseInt(limit, 10) || 100, 1), 500);
    args.push(lim);
    return sqlite
      .prepare(`SELECT * FROM team_activity WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT ?`)
      .all(...args)
      .map((r) => ({ ...r, meta: r.meta ? safeParseJson(r.meta) : null }));
  },

  /**
   * Oldest-first rows that touch leads, by these actors or by AI assistants acting for them
   * (meta.onBehalfOf). For "leads I bookmarked / tagged / worked" filters.
   */
  listTeamActivityLeadRows(workspaceId, actorEmails) {
    const emails = [...new Set((actorEmails || []).map((e) => String(e || '').trim().toLowerCase()).filter(Boolean))];
    if (!workspaceId || !emails.length) return [];
    const inList = emails.map(() => '?').join(', ');
    const behalf = emails.map(() => 'meta LIKE ?').join(' OR ');
    return sqlite
      .prepare(
        `SELECT actor_email, category, action, summary, lead_key, meta, created_at FROM team_activity
         WHERE workspace_id = ?
           AND (actor_email IN (${inList}) OR (actor_email LIKE 'bot:%' AND (${behalf})))
           AND (lead_key IS NOT NULL OR meta LIKE '%"leadKeys"%')
         ORDER BY created_at ASC, id ASC`
      )
      .all(workspaceId, ...emails, ...emails.map((e) => `%"onBehalfOf":${JSON.stringify(e)}%`))
      .map((r) => ({ ...r, meta: r.meta ? safeParseJson(r.meta) : null }));
  },

  teamActivityActorStats(workspaceId, sinceByActor) {
    const rows = sqlite
      .prepare(
        `SELECT actor_email, MAX(actor_name) AS actor_name, COUNT(*) AS total, MAX(created_at) AS last_at
         FROM team_activity WHERE workspace_id = ? GROUP BY actor_email`
      )
      .all(workspaceId);
    const countSince = sqlite.prepare(
      'SELECT COUNT(*) AS c FROM team_activity WHERE workspace_id = ? AND actor_email = ? AND created_at > ?'
    );
    return rows.map((r) => {
      const since = (sinceByActor && sinceByActor[r.actor_email]) || 0;
      const unseen = since ? countSince.get(workspaceId, r.actor_email, since).c : r.total;
      return { ...r, unseen };
    });
  },

  // ── Outbound message log (sent SMS / email + bulk campaigns) ────────────────

  /** Returns the new row id, or null when dedupe_key already exists. */
  insertOutboundMessage(row) {
    const result = sqlite
      .prepare(
        `INSERT OR IGNORE INTO outbound_messages
          (workspace_id, channel, source, campaign_id, lead_key, lead_title, recipient, subject, body,
           provider, provider_message_id, status, error, actor_email, actor_name, dedupe_key, created_at, status_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        row.workspaceId,
        row.channel,
        row.source || 'manual',
        row.campaignId || null,
        row.leadKey || null,
        row.leadTitle || null,
        row.recipient || null,
        row.subject || null,
        row.body || null,
        row.provider || null,
        row.providerMessageId || null,
        row.status || 'sent',
        row.error || null,
        row.actorEmail || null,
        row.actorName || null,
        row.dedupeKey || null,
        row.createdAt || Date.now(),
        row.statusAt || null
      );
    return result.changes ? result.lastInsertRowid : null;
  },

  insertOutboundMessages(rows) {
    const list = Array.isArray(rows) ? rows : [];
    const run = sqlite.transaction((items) => {
      let n = 0;
      for (const r of items) if (this.insertOutboundMessage(r)) n += 1;
      return n;
    });
    return run(list);
  },

  /**
   * Status update by provider message id; workspaceId narrows it when the caller knows it.
   * fromStatuses limits which current statuses may be overwritten (so "opened" never drops back to "sent").
   */
  updateOutboundMessageStatus({ workspaceId, providerMessageId, status, error, at, fromStatuses } = {}) {
    const pmid = String(providerMessageId || '').trim();
    if (!pmid || !status) return 0;
    const where = ['provider_message_id = ?'];
    const args = [status, error || null, at || Date.now(), pmid];
    if (workspaceId) {
      where.push('workspace_id = ?');
      args.push(workspaceId);
    }
    if (Array.isArray(fromStatuses) && fromStatuses.length) {
      where.push(`status IN (${fromStatuses.map(() => '?').join(', ')})`);
      args.push(...fromStatuses);
    }
    return sqlite
      .prepare(`UPDATE outbound_messages SET status = ?, error = COALESCE(?, error), status_at = ? WHERE ${where.join(' AND ')}`)
      .run(...args).changes;
  },

  earliestLiveOutboundMessageAt(workspaceId) {
    const row = sqlite
      .prepare(
        `SELECT MIN(created_at) AS t FROM outbound_messages
         WHERE workspace_id = ? AND (dedupe_key IS NULL OR dedupe_key NOT LIKE 'bf:%')`
      )
      .get(workspaceId);
    return row && row.t ? row.t : null;
  },

  /** Creates the campaign row if missing; returns it only when it belongs to workspaceId. */
  ensureOutboundCampaign({ id, workspaceId, channel, name, subject, template, planned, actorEmail, actorName, createdAt }) {
    sqlite
      .prepare(
        `INSERT INTO outbound_campaigns
          (id, workspace_id, channel, name, subject, template, planned, actor_email, actor_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name = COALESCE(excluded.name, outbound_campaigns.name),
           subject = COALESCE(excluded.subject, outbound_campaigns.subject),
           template = COALESCE(excluded.template, outbound_campaigns.template),
           planned = MAX(outbound_campaigns.planned, excluded.planned)
         WHERE outbound_campaigns.workspace_id = excluded.workspace_id`
      )
      .run(
        id,
        workspaceId,
        channel,
        name || null,
        subject || null,
        template || null,
        planned || 0,
        actorEmail || null,
        actorName || null,
        createdAt || Date.now()
      );
    return this.getOutboundCampaign(workspaceId, id);
  },

  finishOutboundCampaign(workspaceId, id, { skipped, at } = {}) {
    return sqlite
      .prepare('UPDATE outbound_campaigns SET skipped = ?, finished_at = ? WHERE workspace_id = ? AND id = ?')
      .run(Math.max(0, parseInt(skipped, 10) || 0), at || Date.now(), workspaceId, id).changes;
  },

  getOutboundCampaign(workspaceId, id) {
    return (
      sqlite
        .prepare(
          `SELECT c.*,
             (SELECT COUNT(*) FROM outbound_messages m WHERE m.campaign_id = c.id AND m.workspace_id = c.workspace_id) AS total,
             (SELECT COUNT(*) FROM outbound_messages m WHERE m.campaign_id = c.id AND m.workspace_id = c.workspace_id AND m.status = 'failed') AS failed,
             (SELECT COUNT(*) FROM outbound_messages m WHERE m.campaign_id = c.id AND m.workspace_id = c.workspace_id AND m.status IN ('delivered','opened','clicked')) AS delivered,
             (SELECT COUNT(*) FROM outbound_messages m WHERE m.campaign_id = c.id AND m.workspace_id = c.workspace_id AND m.status IN ('opened','clicked')) AS opened
           FROM outbound_campaigns c WHERE c.workspace_id = ? AND c.id = ?`
        )
        .get(workspaceId, id) || null
    );
  },

  listOutboundCampaigns({ workspaceId, channel, actorEmail, limit, offset } = {}) {
    const where = ['c.workspace_id = ?'];
    const args = [workspaceId];
    if (channel) {
      where.push('c.channel = ?');
      args.push(channel);
    }
    if (actorEmail) {
      where.push('c.actor_email = ?');
      args.push(actorEmail);
    }
    const lim = Math.min(Math.max(parseInt(limit, 10) || 25, 1), 200);
    const off = Math.max(parseInt(offset, 10) || 0, 0);
    const total = sqlite.prepare(`SELECT COUNT(*) AS c FROM outbound_campaigns c WHERE ${where.join(' AND ')}`).get(...args).c;
    const rows = sqlite
      .prepare(
        `SELECT c.*,
           COUNT(m.id) AS total,
           COALESCE(SUM(CASE WHEN m.status = 'failed' THEN 1 ELSE 0 END), 0) AS failed,
           COALESCE(SUM(CASE WHEN m.status IN ('delivered','opened','clicked') THEN 1 ELSE 0 END), 0) AS delivered,
           COALESCE(SUM(CASE WHEN m.status IN ('opened','clicked') THEN 1 ELSE 0 END), 0) AS opened
         FROM outbound_campaigns c
         LEFT JOIN outbound_messages m ON m.campaign_id = c.id AND m.workspace_id = c.workspace_id
         WHERE ${where.join(' AND ')}
         GROUP BY c.id ORDER BY c.created_at DESC LIMIT ? OFFSET ?`
      )
      .all(...args, lim, off);
    return { rows, total };
  },

  /** opts.visibleTo = { actorEmail, leadKeys } limits rows for SDR seats. */
  listOutboundMessages({ workspaceId, channel, status, source, campaignId, q, since, visibleTo, limit, offset } = {}) {
    const where = ['workspace_id = ?'];
    const args = [workspaceId];
    if (channel) {
      where.push('channel = ?');
      args.push(channel);
    }
    if (status === 'failed') {
      where.push("status = 'failed'");
    } else if (status === 'delivered') {
      where.push("status IN ('delivered','opened','clicked')");
    } else if (status) {
      where.push('status = ?');
      args.push(status);
    }
    if (source) {
      where.push('source = ?');
      args.push(source);
    }
    if (campaignId) {
      where.push('campaign_id = ?');
      args.push(campaignId);
    }
    if (since) {
      where.push('created_at >= ?');
      args.push(since);
    }
    if (q) {
      const like = `%${String(q).replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      where.push("(lead_title LIKE ? ESCAPE '\\' OR recipient LIKE ? ESCAPE '\\' OR subject LIKE ? ESCAPE '\\' OR body LIKE ? ESCAPE '\\')");
      args.push(like, like, like, like);
    }
    if (visibleTo) {
      where.push('(actor_email = ? OR lead_key IN (SELECT value FROM json_each(?)))');
      args.push(visibleTo.actorEmail || '', JSON.stringify(visibleTo.leadKeys || []));
    }
    const lim = Math.min(Math.max(parseInt(limit, 10) || 50, 1), 500);
    const off = Math.max(parseInt(offset, 10) || 0, 0);
    const clause = where.join(' AND ');
    const total = sqlite.prepare(`SELECT COUNT(*) AS c FROM outbound_messages WHERE ${clause}`).get(...args).c;
    const rows = sqlite
      .prepare(`SELECT * FROM outbound_messages WHERE ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
      .all(...args, lim, off);
    return { rows, total };
  },

  outboundMessageCounts(workspaceId, since) {
    return sqlite
      .prepare(
        `SELECT channel, status, COUNT(*) AS c FROM outbound_messages
         WHERE workspace_id = ? AND created_at >= ? GROUP BY channel, status`
      )
      .all(workspaceId, since || 0);
  },

  touchLeadAttribution(workspaceId, leadKeys, actorEmail, { created = false, at } = {}) {
    const keys = (Array.isArray(leadKeys) ? leadKeys : [leadKeys]).map((k) => String(k || '').trim()).filter(Boolean);
    if (!keys.length || !actorEmail) return 0;
    const ts = at || Date.now();
    const stmt = created
      ? sqlite.prepare(
          `INSERT INTO lead_attribution (workspace_id, lead_key, created_by, created_at, last_by, last_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, lead_key) DO UPDATE SET
             created_by = COALESCE(lead_attribution.created_by, excluded.created_by),
             created_at = COALESCE(lead_attribution.created_at, excluded.created_at),
             last_by = excluded.last_by, last_at = excluded.last_at`
        )
      : sqlite.prepare(
          `INSERT INTO lead_attribution (workspace_id, lead_key, created_by, created_at, last_by, last_at)
           VALUES (?, ?, NULL, NULL, ?, ?)
           ON CONFLICT(workspace_id, lead_key) DO UPDATE SET last_by = excluded.last_by, last_at = excluded.last_at`
        );
    const run = sqlite.transaction((list) => {
      for (const k of list) {
        if (created) stmt.run(workspaceId, k, actorEmail, ts, actorEmail, ts);
        else stmt.run(workspaceId, k, actorEmail, ts);
      }
    });
    run(keys);
    return keys.length;
  },

  getLeadAttributions(workspaceId, leadKeys) {
    const keys = (Array.isArray(leadKeys) ? leadKeys : [leadKeys]).map((k) => String(k || '').trim()).filter(Boolean);
    if (!keys.length) return {};
    const out = {};
    const chunk = 400;
    for (let i = 0; i < keys.length; i += chunk) {
      const part = keys.slice(i, i + chunk);
      const rows = sqlite
        .prepare(
          `SELECT lead_key, created_by, created_at, last_by, last_at FROM lead_attribution
           WHERE workspace_id = ? AND lead_key IN (${part.map(() => '?').join(',')})`
        )
        .all(workspaceId, ...part);
      rows.forEach((r) => {
        out[r.lead_key] = r;
      });
    }
    return out;
  },

  listLeadKeysByActor(workspaceId, actorEmail, mode) {
    const col = mode === 'created' ? 'created_by' : 'last_by';
    if (mode === 'any') {
      return sqlite
        .prepare('SELECT lead_key FROM lead_attribution WHERE workspace_id = ? AND (created_by = ? OR last_by = ?)')
        .all(workspaceId, actorEmail, actorEmail)
        .map((r) => r.lead_key);
    }
    return sqlite
      .prepare(`SELECT lead_key FROM lead_attribution WHERE workspace_id = ? AND ${col} = ?`)
      .all(workspaceId, actorEmail)
      .map((r) => r.lead_key);
  },

  // ── Social Posts ────────────────────────────────────────────────────────────

  async saveSocialPost(post, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const key = `social:post:${wid}:${post.id}`;
    kvSet(key, JSON.stringify(post));
    // Also maintain an index
    const idxKey = `social:posts:${wid}`;
    const idxRaw = kvGet(idxKey);
    let idx = [];
    try { idx = idxRaw ? JSON.parse(idxRaw) : []; } catch { idx = []; }
    if (!idx.includes(post.id)) {
      idx.unshift(post.id);
      kvSet(idxKey, JSON.stringify(idx.slice(0, 200))); // keep last 200
    }
    return post.id;
  },

  async getSocialPosts(workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const idxKey = `social:posts:${wid}`;
    const idxRaw = kvGet(idxKey);
    let ids = [];
    try { ids = idxRaw ? JSON.parse(idxRaw) : []; } catch { ids = []; }
    const posts = [];
    for (const id of ids) {
      const raw = kvGet(`social:post:${wid}:${id}`);
      if (raw) {
        try { posts.push(typeof raw === 'string' ? JSON.parse(raw) : raw); } catch { /* skip */ }
      }
    }
    return posts;
  },

  async deleteSocialPost(postId, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    kvDelete(`social:post:${wid}:${postId}`);
    const idxKey = `social:posts:${wid}`;
    const idxRaw = kvGet(idxKey);
    try {
      const idx = idxRaw ? JSON.parse(idxRaw) : [];
      const filtered = idx.filter(id => id !== postId);
      kvSet(idxKey, JSON.stringify(filtered));
    } catch { /* ignore */ }
    return true;
  },

  async getSocialStyleProfile(workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const raw = kvGet(`social:style:${wid}`);
    if (!raw) return null;
    try { return typeof raw === 'string' ? JSON.parse(raw) : raw; } catch { return null; }
  },

  async updateSocialStyleProfile(workspaceId, update) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const existing = await this.getSocialStyleProfile(wid) || {};
    const merged = { ...existing, ...update, workspaceId: wid, updatedAt: new Date().toISOString() };
    kvSet(`social:style:${wid}`, JSON.stringify(merged));
    return merged;
  },

  // ── Local Content (Clark County / zip.guide) ─────────────────────────────────

  async saveLocalContent(entry, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const id = entry.id || `lc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const record = {
      id,
      title: entry.title || '',
      summary: entry.summary || '',
      postIdea: entry.postIdea || '',
      category: entry.category || 'general',
      source: entry.source || '',
      createdAt: entry.createdAt || new Date().toISOString(),
      workspaceId: wid,
    };
    const key = `local:content:${wid}:${id}`;
    kvSet(key, JSON.stringify(record));
    // Maintain date-indexed list (YYYY-MM-DD → [id, ...])
    const dateKey = record.createdAt.slice(0, 10);
    const idxKey = `local:content:idx:${wid}`;
    const idxRaw = kvGet(idxKey);
    let idx = {};
    try { idx = idxRaw ? JSON.parse(idxRaw) : {}; } catch { idx = {}; }
    if (!idx[dateKey]) idx[dateKey] = [];
    if (!idx[dateKey].includes(id)) idx[dateKey].unshift(id);
    kvSet(idxKey, JSON.stringify(idx));
    return record;
  },

  async getLocalContent(workspaceId, limit = 50) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const idxKey = `local:content:idx:${wid}`;
    const idxRaw = kvGet(idxKey);
    let idx = {};
    try { idx = idxRaw ? JSON.parse(idxRaw) : {}; } catch { idx = {}; }
    // Flatten all IDs, most recent date first
    const dates = Object.keys(idx).sort().reverse();
    const results = [];
    for (const date of dates) {
      for (const id of (idx[date] || [])) {
        if (results.length >= limit) break;
        const raw = kvGet(`local:content:${wid}:${id}`);
        if (raw) {
          try { results.push(typeof raw === 'string' ? JSON.parse(raw) : raw); } catch { /* skip */ }
        }
      }
      if (results.length >= limit) break;
    }
    return results;
  },

  async deleteLocalContent(entryId, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    kvDelete(`local:content:${wid}:${entryId}`);
    const idxKey = `local:content:idx:${wid}`;
    const idxRaw = kvGet(idxKey);
    try {
      const idx = idxRaw ? JSON.parse(idxRaw) : {};
      for (const date of Object.keys(idx)) {
        idx[date] = (idx[date] || []).filter(id => id !== entryId);
        if (idx[date].length === 0) delete idx[date];
      }
      kvSet(idxKey, JSON.stringify(idx));
    } catch { /* ignore */ }
    return true;
  },

  // ── Social post bookmark folders ─────────────────────────────────────────────

  async getSocialBookmarkFolders(workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const raw = kvGet(`social:bookmarkFolders:${wid}`);
    if (!raw) return [];
    try {
      const list = typeof raw === 'string' ? JSON.parse(raw) : raw;
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  },

  async saveSocialBookmarkFolder(folder, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const name = String(folder.name || '').trim();
    if (!name) throw new Error('Folder name is required.');
    const folders = await this.getSocialBookmarkFolders(wid);
    const id = folder.id || `bf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const existingIdx = folders.findIndex((f) => f.id === id);
    const record = {
      id,
      name,
      createdAt: folder.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    if (existingIdx >= 0) {
      folders[existingIdx] = { ...folders[existingIdx], ...record };
    } else {
      folders.unshift(record);
    }
    kvSet(`social:bookmarkFolders:${wid}`, JSON.stringify(folders.slice(0, 50)));
    return record;
  },

  async deleteSocialBookmarkFolder(folderId, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const folders = await this.getSocialBookmarkFolders(wid);
    const filtered = folders.filter((f) => f.id !== folderId);
    kvSet(`social:bookmarkFolders:${wid}`, JSON.stringify(filtered));
    const posts = await this.getSocialPosts(wid);
    for (const post of posts) {
      if (post.folderId === folderId) {
        post.folderId = null;
        await this.saveSocialPost(post, wid);
      }
    }
    return true;
  },

  async updateSocialPostFolder(postId, folderId, workspaceId) {
    return this.updateSocialPost(postId, { folderId: folderId || null }, workspaceId);
  },

  async saveSocialIdeaArtwork(ideaId, data, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const id = String(ideaId || '').trim();
    if (!id) return null;
    const record = {
      ideaId: id,
      artworkUrl: String((data && data.artworkUrl) || '').trim(),
      artworkPrompt: String((data && data.artworkPrompt) || '').trim(),
      updatedAt: new Date().toISOString(),
    };
    kvSet(`social:ideaArt:${wid}:${id}`, JSON.stringify(record));
    return record;
  },

  async getSocialIdeaArtwork(ideaId, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const id = String(ideaId || '').trim();
    if (!id) return null;
    const raw = kvGet(`social:ideaArt:${wid}:${id}`);
    if (!raw) return null;
    try {
      return typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return null;
    }
  },

  async getAllSocialIdeaArtworks(workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const prefix = `social:ideaArt:${wid}:`;
    const out = {};
    for (const key of kvList(prefix)) {
      const ideaId = String(key).slice(prefix.length);
      const item = await this.getSocialIdeaArtwork(ideaId, wid);
      if (item && item.artworkUrl) out[ideaId] = item;
    }
    return out;
  },

  async updateSocialPost(postId, patch, workspaceId) {
    const wid = String(workspaceId || 'default').trim() || 'default';
    const posts = await this.getSocialPosts(wid);
    const post = posts.find((p) => p.id === postId);
    if (!post) return null;
    const allowed = [
      'liked',
      'tags',
      'imageNote',
      'content',
      'cta',
      'folderId',
      'bookmarked',
      'artworkUrl',
      'artworkPrompt',
      'artworkUpdatedAt',
    ];
    for (const key of allowed) {
      if (patch[key] !== undefined) post[key] = patch[key];
    }
    post.updatedAt = new Date().toISOString();
    await this.saveSocialPost(post, wid);
    return post;
  },

  normalizeDomain,
};
