/**
 * Background fill for Signal Qualifier boards — one lead at a time.
 */

const dbService = require('./database');
const workspaceIntegrations = require('./workspaceIntegrations');
const { fillLeadSignals, normalizeCriteria, enabledCriteriaIds } = require('./signalQualifier');
const { loadBoard, saveBoard, emptyJob, MAX_LEADS } = require('./signalQualifierStore');

const jobs = new Map();
const PACE_MS = 400;

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function storageKey(key) {
  const k = String(key || '').trim();
  if (!k) return '';
  return k.startsWith('lead:') ? k : `lead:${k}`;
}

async function loadLead(workspaceId, key) {
  const full = storageKey(key);
  let lead = await dbService.getLead(full, workspaceId);
  if (!lead && key && !String(key).startsWith('lead:')) {
    lead = await dbService.getLead(key, workspaceId);
  }
  return lead;
}

async function runFill(workspaceId, { fetchImpl } = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) throw new Error('Workspace required.');
  if (jobs.get(wid)) {
    return { started: false, reason: 'already_running' };
  }

  const board = await loadBoard(wid);
  const keys = (board.leadKeys || []).slice(0, MAX_LEADS);
  const enabled = enabledCriteriaIds(board.criteria);
  if (!keys.length) {
    const err = new Error('Add a folder of leads before filling signals.');
    err.code = 'NO_LEADS';
    throw err;
  }
  if (!enabled.length) {
    const err = new Error('Check at least one signal (reviews, paid ads, BuiltWith, or website live).');
    err.code = 'NO_CRITERIA';
    throw err;
  }

  board.job = {
    ...emptyJob(),
    active: true,
    index: 0,
    total: keys.length,
    label: `Filling ${enabled.length} signal${enabled.length === 1 ? '' : 's'}…`,
    startedAt: new Date().toISOString(),
  };
  await saveBoard(wid, board);

  const handle = { cancelled: false };
  jobs.set(wid, handle);

  setImmediate(async () => {
    try {
      const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
      for (let i = 0; i < keys.length; i++) {
        if (handle.cancelled) break;
        const key = keys[i];
        const live = await loadBoard(wid);
        live.job = {
          ...(live.job || emptyJob()),
          active: true,
          index: i,
          total: keys.length,
          label: `Checking lead ${i + 1} of ${keys.length}…`,
          error: '',
        };
        await saveBoard(wid, live);

        const lead = await loadLead(wid, key);
        if (!lead) {
          live.cells = {
            ...(live.cells || {}),
            [key]: Object.fromEntries(
              enabled.map((id) => [id, { status: 'error', label: 'Missing', detail: 'Lead not found.', at: new Date().toISOString() }]),
            ),
          };
          await saveBoard(wid, live);
          await sleep(PACE_MS);
          continue;
        }

        try {
          const filled = await fillLeadSignals(lead, wid, live.criteria, {
            integrationEnv,
            fetchImpl,
          });
          if (filled.patch && Object.keys(filled.patch).length) {
            const full = storageKey(lead.key || key);
            await dbService.updateLead(full, filled.patch, wid);
          }
          live.cells = { ...(live.cells || {}), [key]: { ...(live.cells[key] || {}), ...filled.cells } };
          live.job = {
            ...(live.job || emptyJob()),
            active: true,
            index: i + 1,
            total: keys.length,
            label: `Checked ${i + 1} of ${keys.length}`,
          };
          await saveBoard(wid, live);
        } catch (err) {
          live.cells = {
            ...(live.cells || {}),
            [key]: Object.fromEntries(
              enabled.map((id) => [
                id,
                {
                  status: 'error',
                  label: 'Failed',
                  detail: err && err.message ? err.message : 'Fill failed',
                  at: new Date().toISOString(),
                },
              ]),
            ),
          };
          live.job = {
            ...(live.job || emptyJob()),
            active: true,
            index: i + 1,
            total: keys.length,
            label: `Checked ${i + 1} of ${keys.length}`,
            error: err && err.message ? err.message : 'Fill failed',
          };
          await saveBoard(wid, live);
        }
        await sleep(PACE_MS);
      }

      const done = await loadBoard(wid);
      done.job = {
        ...(done.job || emptyJob()),
        active: false,
        index: keys.length,
        total: keys.length,
        label: handle.cancelled ? 'Stopped' : 'Done',
        finishedAt: new Date().toISOString(),
      };
      await saveBoard(wid, done);
    } catch (err) {
      try {
        const failed = await loadBoard(wid);
        failed.job = {
          ...(failed.job || emptyJob()),
          active: false,
          label: 'Failed',
          error: err && err.message ? err.message : 'Fill failed',
          finishedAt: new Date().toISOString(),
        };
        await saveBoard(wid, failed);
      } catch (_) { /* ignore */ }
    } finally {
      jobs.delete(wid);
    }
  });

  return { started: true, total: keys.length, criteria: enabled };
}

function cancelFill(workspaceId) {
  const handle = jobs.get(String(workspaceId || '').trim());
  if (!handle) return false;
  handle.cancelled = true;
  return true;
}

function isRunning(workspaceId) {
  return jobs.has(String(workspaceId || '').trim());
}

async function setCriteria(workspaceId, criteria) {
  const board = await loadBoard(workspaceId);
  board.criteria = normalizeCriteria(criteria);
  return saveBoard(workspaceId, board);
}

async function loadFolderLeads(workspaceId, folderKey) {
  const wid = String(workspaceId || '').trim();
  const fk = String(folderKey || '').trim();
  if (!fk) return { leads: [], folderName: '' };
  const leads = await dbService.listLeadsByFolderKeys(wid, [fk]);
  const folders = await dbService.listFolders(wid);
  const folder = (Array.isArray(folders) ? folders : []).find(
    (f) => f && (String(f.key || '') === fk || String(f.id || '') === fk),
  );
  const folderName = (folder && (folder.name || folder.title)) || fk;
  const sorted = (Array.isArray(leads) ? leads : [])
    .filter(Boolean)
    .sort((a, b) => String(a.title || '').localeCompare(String(b.title || '')))
    .slice(0, MAX_LEADS);
  return { leads: sorted, folderName };
}

async function setFolder(workspaceId, folderKey) {
  const board = await loadBoard(workspaceId);
  const { leads, folderName } = await loadFolderLeads(workspaceId, folderKey);
  board.folderKey = String(folderKey || '').trim();
  board.folderName = folderName;
  board.leadKeys = leads.map((l) => String(l.key)).filter(Boolean);
  board.cells = {};
  board.job = emptyJob();
  return saveBoard(workspaceId, board);
}

module.exports = {
  runFill,
  cancelFill,
  isRunning,
  setCriteria,
  setFolder,
  loadFolderLeads,
  PACE_MS,
};
