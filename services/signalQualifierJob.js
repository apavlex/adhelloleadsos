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

async function markStopped(wid) {
  const board = await loadBoard(wid);
  board.job = {
    ...(board.job || emptyJob()),
    active: false,
    label: 'Stopped',
    finishedAt: new Date().toISOString(),
  };
  await saveBoard(wid, board);
  return board;
}

/** Save fill progress only while still running; re-assert Stopped if cancel raced the write. */
async function saveProgress(wid, handle, board) {
  if (handle.cancelled) return false;
  await saveBoard(wid, board);
  if (handle.cancelled) {
    await markStopped(wid);
    return false;
  }
  return true;
}

function isRunning(workspaceId) {
  return jobs.has(String(workspaceId || '').trim());
}

/** Clear active/Stopping flags left behind after deploy or a dead worker. */
function healStaleJob(board, workspaceId) {
  if (!board || typeof board !== 'object') return board;
  const job = board.job && typeof board.job === 'object' ? board.job : emptyJob();
  if (!job.active || isRunning(workspaceId)) {
    board.job = job;
    return board;
  }
  const wasStopping = /stopp/i.test(String(job.label || ''));
  board.job = {
    ...job,
    active: false,
    label: wasStopping ? 'Stopped' : String(job.label || 'Stopped').trim() || 'Stopped',
    finishedAt: job.finishedAt || new Date().toISOString(),
  };
  return board;
}

async function loadBoardLive(workspaceId) {
  const board = healStaleJob(await loadBoard(workspaceId), workspaceId);
  if (
    board.job &&
    !board.job.active &&
    /stopp/i.test(String(board.job.label || '')) &&
    !isRunning(workspaceId)
  ) {
    // Persist healed Stopped so clients stop polling "Stopping…".
    if (!board.job.finishedAt || board.job.label === 'Stopping…') {
      board.job.label = 'Stopped';
      board.job.finishedAt = board.job.finishedAt || new Date().toISOString();
      try {
        await saveBoard(workspaceId, board);
      } catch (_) {
        /* ignore */
      }
    }
  }
  return board;
}

async function runFill(workspaceId, { fetchImpl } = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) throw new Error('Workspace required.');
  if (jobs.get(wid)) {
    return { started: false, reason: 'already_running' };
  }

  const board = healStaleJob(await loadBoard(wid), wid);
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
        if (handle.cancelled) break;
        live.job = {
          ...(live.job || emptyJob()),
          active: true,
          index: i,
          total: keys.length,
          label: `Checking lead ${i + 1} of ${keys.length}…`,
          error: '',
        };
        if (!(await saveProgress(wid, handle, live))) break;

        const lead = await loadLead(wid, key);
        if (handle.cancelled) break;
        if (!lead) {
          live.cells = {
            ...(live.cells || {}),
            [key]: Object.fromEntries(
              enabled.map((id) => [id, { status: 'error', label: 'Missing', detail: 'Lead not found.', at: new Date().toISOString() }]),
            ),
          };
          live.job = {
            ...(live.job || emptyJob()),
            active: true,
            index: i + 1,
            total: keys.length,
            label: `Checked ${i + 1} of ${keys.length}`,
          };
          if (!(await saveProgress(wid, handle, live))) break;
          await sleep(PACE_MS);
          continue;
        }

        try {
          const filled = await fillLeadSignals(lead, wid, live.criteria, {
            integrationEnv,
            fetchImpl,
          });
          if (handle.cancelled) break;
          if (filled.patch && Object.keys(filled.patch).length) {
            const full = storageKey(lead.key || key);
            await dbService.updateLead(full, filled.patch, wid);
          }
          if (handle.cancelled) break;
          live.cells = { ...(live.cells || {}), [key]: { ...(live.cells[key] || {}), ...filled.cells } };
          live.job = {
            ...(live.job || emptyJob()),
            active: true,
            index: i + 1,
            total: keys.length,
            label: `Checked ${i + 1} of ${keys.length}`,
          };
          if (!(await saveProgress(wid, handle, live))) break;
        } catch (err) {
          if (handle.cancelled) break;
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
          if (!(await saveProgress(wid, handle, live))) break;
        }
        if (handle.cancelled) break;
        await sleep(PACE_MS);
      }

      if (handle.cancelled) {
        await markStopped(wid);
      } else {
        const done = await loadBoard(wid);
        done.job = {
          ...(done.job || emptyJob()),
          active: false,
          index: keys.length,
          total: keys.length,
          label: 'Done',
          finishedAt: new Date().toISOString(),
        };
        await saveBoard(wid, done);
      }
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

/**
 * Request stop and clear the board lock immediately so Fill is usable again.
 * In-memory workers finish the current lead, then write Stopped.
 */
async function stopFill(workspaceId) {
  const wid = String(workspaceId || '').trim();
  const hadWorker = cancelFill(wid);
  const board = await markStopped(wid);
  return { board, hadWorker };
}

async function setCriteria(workspaceId, criteria) {
  const board = healStaleJob(await loadBoard(workspaceId), workspaceId);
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
  const board = healStaleJob(await loadBoard(workspaceId), workspaceId);
  const { leads, folderName } = await loadFolderLeads(workspaceId, folderKey);
  board.folderKey = String(folderKey || '').trim();
  board.folderName = folderName;
  board.leadKeys = leads.map((l) => String(l.key)).filter(Boolean);
  board.cells = {};
  board.job = emptyJob();
  return saveBoard(workspaceId, board);
}

/**
 * Load an explicit lead-key list onto the Signal Qualifier board
 * (e.g. Directory selection). Clears folder binding so the board is
 * driven by leadKeys alone.
 */
async function setLeadKeys(workspaceId, leadKeys, opts = {}) {
  const board = healStaleJob(await loadBoard(workspaceId), workspaceId);
  const keys = [
    ...new Set(
      (Array.isArray(leadKeys) ? leadKeys : [])
        .map((k) => String(k || '').trim())
        .filter(Boolean),
    ),
  ].slice(0, MAX_LEADS);
  if (!keys.length) {
    const err = new Error('Select at least one lead with a linked pipeline record.');
    err.code = 'NO_LEADS';
    throw err;
  }
  board.folderKey = '';
  board.folderName = String(opts.sourceLabel || 'Directory selection').slice(0, 120);
  board.leadKeys = keys;
  board.cells = {};
  board.job = emptyJob();
  return saveBoard(workspaceId, board);
}

module.exports = {
  runFill,
  cancelFill,
  stopFill,
  isRunning,
  healStaleJob,
  loadBoardLive,
  setCriteria,
  setFolder,
  setLeadKeys,
  loadFolderLeads,
  PACE_MS,
  MAX_LEADS,
};
