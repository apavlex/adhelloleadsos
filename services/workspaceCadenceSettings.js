/**
 * Per-workspace cadence / sequence scheduler settings.
 * Defaults are intentionally safe: no auto-attach, sequences not paused.
 */
const dbService = require('./database');

const HOMEELK_WORKSPACE_ID = 'ff20268c';
const pausedWorkspaceCache = new Map();

function truthyFlag(value) {
  return value === true || value === '1' || value === 'on' || value === 'true';
}

function clearPausedWorkspaceCache() {
  pausedWorkspaceCache.clear();
}

async function workspaceSequencesPaused(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return false;
  const cached = pausedWorkspaceCache.get(wid);
  if (cached && cached.expiresAt > Date.now()) return cached.paused;
  const ws = await dbService.getWorkspace(wid);
  const paused = areSequencesPaused(ws);
  pausedWorkspaceCache.set(wid, { paused, expiresAt: Date.now() + 30 * 1000 });
  return paused;
}

function settingsFromWorkspace(ws) {
  const raw = ws && ws.cadenceSettings && typeof ws.cadenceSettings === 'object' ? ws.cadenceSettings : {};
  return {
    /** When true, lead create/import may auto-attach a built-in cadence. Default OFF. */
    autoAttachOnLeadCreate: truthyFlag(raw.autoAttachOnLeadCreate),
    /** When true, the sequence scheduler skips every lead in this workspace. */
    sequencesPaused: truthyFlag(raw.sequencesPaused),
  };
}

function normalizeSettings(body, prev = {}) {
  const base = settingsFromWorkspace({ cadenceSettings: prev });
  const next = { ...base };
  if (body && Object.prototype.hasOwnProperty.call(body, 'autoAttachOnLeadCreate')) {
    next.autoAttachOnLeadCreate = truthyFlag(body.autoAttachOnLeadCreate);
  }
  if (body && Object.prototype.hasOwnProperty.call(body, 'cadenceAutoAttachOnLeadCreate')) {
    next.autoAttachOnLeadCreate = truthyFlag(body.cadenceAutoAttachOnLeadCreate);
  }
  if (body && Object.prototype.hasOwnProperty.call(body, 'sequencesPaused')) {
    next.sequencesPaused = truthyFlag(body.sequencesPaused);
  }
  if (body && Object.prototype.hasOwnProperty.call(body, 'cadenceSequencesPaused')) {
    next.sequencesPaused = truthyFlag(body.cadenceSequencesPaused);
  }
  return next;
}

function isAutoAttachEnabled(ws) {
  return settingsFromWorkspace(ws).autoAttachOnLeadCreate === true;
}

function areSequencesPaused(ws) {
  return settingsFromWorkspace(ws).sequencesPaused === true;
}

/**
 * Explicitly keep Homeelk auto-attach OFF (and leave pause untouched).
 * Idempotent — does not resume paused sequences or mutate leads.
 */
async function ensureHomeelkCadenceDefaults() {
  const wid = HOMEELK_WORKSPACE_ID;
  const ws = await dbService.getWorkspace(wid);
  if (!ws) return { updated: false, reason: 'missing_workspace' };
  const prev = settingsFromWorkspace(ws);
  if (prev.autoAttachOnLeadCreate === false) {
    // Still persist an explicit object so Settings UI / ops can see the flag.
    if (ws.cadenceSettings && typeof ws.cadenceSettings === 'object' && ws.cadenceSettings.autoAttachOnLeadCreate === false) {
      return { updated: false, reason: 'already_off' };
    }
  }
  const next = {
    ...prev,
    autoAttachOnLeadCreate: false,
  };
  await dbService.saveWorkspace(wid, {
    ...ws,
    cadenceSettings: next,
    cadenceSettingsUpdatedAt: new Date().toISOString(),
  });
  clearPausedWorkspaceCache();
  return { updated: true, workspaceId: wid, cadenceSettings: next };
}

let homeelkDefaultsPromise = null;

function runHomeelkCadenceDefaultsOnce() {
  if (homeelkDefaultsPromise) return homeelkDefaultsPromise;
  homeelkDefaultsPromise = ensureHomeelkCadenceDefaults().catch((e) => {
    console.error('[cadenceSettings] Homeelk defaults failed:', e && e.message ? e.message : e);
    return { updated: false, reason: 'error' };
  });
  return homeelkDefaultsPromise;
}

module.exports = {
  HOMEELK_WORKSPACE_ID,
  settingsFromWorkspace,
  normalizeSettings,
  isAutoAttachEnabled,
  areSequencesPaused,
  workspaceSequencesPaused,
  clearPausedWorkspaceCache,
  ensureHomeelkCadenceDefaults,
  runHomeelkCadenceDefaultsOnce,
};
