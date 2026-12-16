/**
 * Server-side Directory sync jobs for GHL and Instantly.
 * Same pattern as enrich/scrape: start returns 202 + jobId; work continues
 * on the server so closing the browser / laptop does not stop the run.
 */
const directoryStore = require('./directoryStore');
const workspaceIntegrations = require('./workspaceIntegrations');
const ghlClient = require('./ghlClient');
const instantlyClient = require('./instantlyClient');
const directoryGhlSync = require('./directoryGhlSync');
const directoryInstantlyExport = require('./directoryInstantlyExport');

const GHL_JOB_MAX = Math.min(
  10000,
  Math.max(1, parseInt(process.env.DIRECTORY_GHL_SYNC_JOB_MAX || '10000', 10) || 10000),
);
const GHL_GAP_MS = Math.min(
  5000,
  Math.max(0, parseInt(process.env.DIRECTORY_GHL_SYNC_GAP_MS || '200', 10) || 200),
);
const GHL_SAVE_EVERY = Math.min(
  50,
  Math.max(1, parseInt(process.env.DIRECTORY_GHL_SYNC_SAVE_EVERY || '10', 10) || 10),
);
const GHL_JOB_MAX_MS = Math.min(
  6 * 60 * 60 * 1000,
  Math.max(
    60 * 1000,
    parseInt(process.env.DIRECTORY_GHL_SYNC_JOB_MAX_MS || String(4 * 60 * 60 * 1000), 10) ||
      4 * 60 * 60 * 1000,
  ),
);

const INSTANTLY_JOB_MAX = directoryInstantlyExport.EXPORT_MAX;
const INSTANTLY_BATCH = Math.min(
  100,
  Math.max(10, parseInt(process.env.DIRECTORY_INSTANTLY_SYNC_BATCH || '50', 10) || 50),
);
const INSTANTLY_GAP_MS = Math.min(
  5000,
  Math.max(0, parseInt(process.env.DIRECTORY_INSTANTLY_SYNC_GAP_MS || '400', 10) || 400),
);
const INSTANTLY_JOB_MAX_MS = Math.min(
  3 * 60 * 60 * 1000,
  Math.max(
    60 * 1000,
    parseInt(process.env.DIRECTORY_INSTANTLY_SYNC_JOB_MAX_MS || String(90 * 60 * 1000), 10) ||
      90 * 60 * 1000,
  ),
);

const _ghlJobs = new Map();
const _ghlBusyByWs = new Set();
const _instantlyJobs = new Map();
const _instantlyBusyByWs = new Set();

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function parseListingIds(body) {
  const raw = body || {};
  const list = Array.isArray(raw.listingIds)
    ? raw.listingIds
    : Array.isArray(raw.ids)
      ? raw.ids
      : String(raw.listingIds || raw.ids || raw.id || '')
          .split(/[\n,]+/)
          .map((s) => s.trim())
          .filter(Boolean);
  return [...new Set(list.map((id) => String(id || '').trim()).filter(Boolean))];
}

function ghlJobPublic(job) {
  if (!job) return null;
  return {
    id: job.id,
    type: 'ghl',
    status: job.status,
    total: job.total,
    done: job.done,
    synced: job.synced,
    failed: job.failed,
    error: job.error || null,
    firstError: job.firstError || null,
    listingIds: Array.isArray(job.listingIds) ? job.listingIds.slice() : [],
    currentListingId: job.currentListingId || null,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || null,
  };
}

function instantlyJobPublic(job) {
  if (!job) return null;
  return {
    id: job.id,
    type: 'instantly',
    status: job.status,
    total: job.total,
    done: job.done,
    uploaded: job.uploaded,
    duplicated: job.duplicated,
    skippedNoEmail: job.skippedNoEmail,
    skippedIncomplete: job.skippedIncomplete,
    considered: job.considered,
    failed: job.failed,
    error: job.error || null,
    listId: job.listId || '',
    listName: job.listName || '',
    createdList: !!job.createdList,
    campaignId: job.campaignId || '',
    campaignName: job.campaignName || '',
    createdCampaign: !!job.createdCampaign,
    listingIds: Array.isArray(job.listingIds) ? job.listingIds.slice() : [],
    startedAt: job.startedAt,
    finishedAt: job.finishedAt || null,
  };
}

function findActiveJob(map, workspaceId) {
  const wid = String(workspaceId || '');
  if (!wid) return null;
  let latest = null;
  for (const job of map.values()) {
    if (String(job.workspaceId) !== wid) continue;
    if (job.status !== 'running') continue;
    if (!latest || Number(job.startedAt || 0) > Number(latest.startedAt || 0)) latest = job;
  }
  return latest;
}

function clearStaleBusy(map, busySet, workspaceId, maxMs, timeoutLabel) {
  const wid = String(workspaceId || '');
  if (!wid || !busySet.has(wid)) return false;
  const running = findActiveJob(map, wid);
  const started = running && running.startedAt ? Number(running.startedAt) : 0;
  const stale = !running || !started || Date.now() - started > maxMs;
  if (!stale) return false;
  if (running) {
    running.status = 'error';
    running.error = running.error || timeoutLabel;
    running.finishedAt = Date.now();
    running.cancel = true;
  }
  busySet.delete(wid);
  return true;
}

async function runGhlSyncJob(job) {
  const wid = job.workspaceId;
  const watchdog = setTimeout(() => {
    if (job.status === 'running') {
      job.cancel = true;
      job.error = job.error || 'GHL sync timed out. Try again.';
    }
  }, GHL_JOB_MAX_MS);
  if (watchdog.unref) watchdog.unref();
  try {
    const integrationEnv = await workspaceIntegrations
      .getResolvedIntegrationEnv(wid)
      .catch(() => ({}));
    if (!ghlClient.isConfigured(integrationEnv)) {
      job.status = 'error';
      job.error = 'Connect GoHighLevel in Workspace → Integrations before syncing directory listings.';
      job.finishedAt = Date.now();
      return;
    }
    const bundle = await directoryStore.load(wid);
    const nextListings = { ...(bundle.listings || {}) };
    let dirty = 0;
    for (let i = 0; i < job.listingIds.length; i += 1) {
      if (job.cancel) break;
      const id = job.listingIds[i];
      job.currentListingId = id;
      const row = nextListings[id];
      if (!row) {
        job.failed += 1;
        job.done += 1;
        if (!job.firstError) job.firstError = 'Listing not found.';
        continue;
      }
      try {
        await delay(0);
        if (job.cancel) break;
        const listing = directoryStore.normalizeListing(row, id);
        // eslint-disable-next-line no-await-in-loop
        const result = await directoryGhlSync.syncOneListing(wid, listing, integrationEnv);
        nextListings[id] = directoryStore.normalizeListing(
          { ...listing, ...(result.patch || {}), id },
          id,
        );
        job.synced += 1;
        job.done += 1;
        dirty += 1;
        if (dirty >= GHL_SAVE_EVERY) {
          // eslint-disable-next-line no-await-in-loop
          await directoryStore.save(wid, {
            listings: nextListings,
            settings: bundle.settings || {},
          });
          dirty = 0;
        }
      } catch (e) {
        job.failed += 1;
        job.done += 1;
        const msg = (e && e.message) || 'Sync failed';
        if (!job.firstError) job.firstError = msg;
      }
      if (i < job.listingIds.length - 1 && GHL_GAP_MS > 0) {
        // eslint-disable-next-line no-await-in-loop
        await delay(GHL_GAP_MS);
      }
    }
    if (dirty) {
      await directoryStore.save(wid, {
        listings: nextListings,
        settings: bundle.settings || {},
      });
    }
    if (job.cancel && job.error) {
      job.status = 'error';
    } else {
      job.status = job.cancel ? 'cancelled' : 'done';
    }
    job.currentListingId = null;
    job.finishedAt = Date.now();
  } catch (e) {
    job.status = 'error';
    job.error = (e && e.message) || 'GHL sync failed';
    job.currentListingId = null;
    job.finishedAt = Date.now();
  } finally {
    clearTimeout(watchdog);
    _ghlBusyByWs.delete(String(wid));
    try {
      // Lazy require avoids circular load with directoryBgStatus → this module.
      require('./directoryBgStatus').logDirectoryJobFinished(wid, 'ghl', job);
    } catch (_) {
      /* ignore */
    }
    const cleanup = setTimeout(() => _ghlJobs.delete(job.id), 30 * 60 * 1000);
    if (cleanup.unref) cleanup.unref();
  }
}

async function runInstantlySyncJob(job) {
  const wid = job.workspaceId;
  const watchdog = setTimeout(() => {
    if (job.status === 'running') {
      job.cancel = true;
      job.error = job.error || 'Instantly sync timed out. Try again.';
    }
  }, INSTANTLY_JOB_MAX_MS);
  if (watchdog.unref) watchdog.unref();
  try {
    const integrationEnv = await workspaceIntegrations
      .getResolvedIntegrationEnv(wid)
      .catch(() => ({}));
    if (!instantlyClient.isConfigured(integrationEnv)) {
      job.status = 'error';
      job.error = 'Instantly is not connected. Add an API key under Workspace → Integrations.';
      job.finishedAt = Date.now();
      return;
    }

    let createListOnce = !!job.createList && !job.listId;
    let createCampaignOnce = !!job.createCampaign && !job.campaignId;

    for (let offset = 0; offset < job.listingIds.length; offset += INSTANTLY_BATCH) {
      if (job.cancel) break;
      const batch = job.listingIds.slice(offset, offset + INSTANTLY_BATCH);
      try {
        // eslint-disable-next-line no-await-in-loop
        const result = await directoryInstantlyExport.exportListingsToInstantly(wid, {
          listingIds: batch,
          listId: job.listId || '',
          listName: job.listName || '',
          createList: createListOnce,
          campaignId: job.campaignId || '',
          campaignName: job.campaignName || '',
          createCampaign: createCampaignOnce,
          integrationEnv,
        });
        createListOnce = false;
        createCampaignOnce = false;
        if (result.listId) {
          job.listId = result.listId;
          job.listName = result.listName || job.listName || result.listId;
          if (result.createdList) job.createdList = true;
        }
        if (result.campaignId) {
          job.campaignId = result.campaignId;
          job.campaignName = result.campaignName || job.campaignName || result.campaignId;
          if (result.createdCampaign) job.createdCampaign = true;
        }
        job.uploaded += Number(result.uploaded) || Number(result.sent) || 0;
        job.duplicated += Number(result.duplicated) || 0;
        job.skippedNoEmail += Number(result.skippedNoEmail) || 0;
        job.skippedIncomplete += Number(result.skippedIncomplete) || 0;
        job.considered += Number(result.listingsConsidered) || batch.length;
        job.done = Math.min(job.total, offset + batch.length);
      } catch (e) {
        job.failed += batch.length;
        job.done = Math.min(job.total, offset + batch.length);
        job.error = (e && e.message) || 'Instantly export failed';
        // Continue remaining batches when possible (soft fail), unless auth/config.
        const code = e && e.code;
        if (
          code === 'INSTANTLY_NOT_CONFIGURED' ||
          (e && e.status === 401) ||
          /not connected|unauthorized|api key/i.test(String(job.error || ''))
        ) {
          break;
        }
      }
      if (offset + INSTANTLY_BATCH < job.listingIds.length && INSTANTLY_GAP_MS > 0) {
        // eslint-disable-next-line no-await-in-loop
        await delay(INSTANTLY_GAP_MS);
      }
    }

    if (job.cancel && job.error) {
      job.status = 'error';
    } else if (job.cancel) {
      job.status = 'cancelled';
    } else if (job.error && job.considered === 0 && job.uploaded === 0) {
      job.status = 'error';
    } else {
      job.status = 'done';
    }
    job.finishedAt = Date.now();
  } catch (e) {
    job.status = 'error';
    job.error = (e && e.message) || 'Instantly export failed';
    job.finishedAt = Date.now();
  } finally {
    clearTimeout(watchdog);
    _instantlyBusyByWs.delete(String(wid));
    try {
      require('./directoryBgStatus').logDirectoryJobFinished(wid, 'instantly', job);
    } catch (_) {
      /* ignore */
    }
    const cleanup = setTimeout(() => _instantlyJobs.delete(job.id), 30 * 60 * 1000);
    if (cleanup.unref) cleanup.unref();
  }
}

function startGhlSyncJob(workspaceId, listingIds) {
  const wid = String(workspaceId || '');
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (_ghlBusyByWs.has(wid)) {
    clearStaleBusy(_ghlJobs, _ghlBusyByWs, wid, GHL_JOB_MAX_MS, 'GHL sync timed out. Try again.');
  }
  if (_ghlBusyByWs.has(wid)) {
    const err = new Error('A GHL sync is already running for this workspace. Wait for it to finish, or reopen Directory to watch progress.');
    err.code = 'BUSY';
    err.status = 409;
    err.activeJob = ghlJobPublic(findActiveJob(_ghlJobs, wid));
    throw err;
  }
  const ids = [...new Set((listingIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (!ids.length) {
    const err = new Error('Select at least one listing.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (ids.length > GHL_JOB_MAX) {
    const err = new Error(`Select at most ${GHL_JOB_MAX} listings per GHL sync.`);
    err.code = 'BAD_REQUEST';
    err.max = GHL_JOB_MAX;
    throw err;
  }

  const jobId = `dirghl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id: jobId,
    workspaceId: wid,
    listingIds: ids,
    status: 'running',
    total: ids.length,
    done: 0,
    synced: 0,
    failed: 0,
    error: null,
    firstError: null,
    currentListingId: null,
    startedAt: Date.now(),
    finishedAt: null,
    cancel: false,
  };
  _ghlJobs.set(jobId, job);
  _ghlBusyByWs.add(wid);
  setImmediate(() => {
    void runGhlSyncJob(job);
  });
  return job;
}

function startInstantlySyncJob(workspaceId, opts = {}) {
  const wid = String(workspaceId || '');
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (_instantlyBusyByWs.has(wid)) {
    clearStaleBusy(
      _instantlyJobs,
      _instantlyBusyByWs,
      wid,
      INSTANTLY_JOB_MAX_MS,
      'Instantly sync timed out. Try again.',
    );
  }
  if (_instantlyBusyByWs.has(wid)) {
    const err = new Error(
      'An Instantly sync is already running for this workspace. Wait for it to finish, or reopen Directory to watch progress.',
    );
    err.code = 'BUSY';
    err.status = 409;
    err.activeJob = instantlyJobPublic(findActiveJob(_instantlyJobs, wid));
    throw err;
  }

  let ids = [...new Set((opts.listingIds || []).map((id) => String(id || '').trim()).filter(Boolean))];
  if (opts.all && !ids.length) {
    // Resolved later by export when all=true — but job needs an id list for progress.
    // Caller should pass listingIds; keep empty check below.
  }
  if (!ids.length) {
    const err = new Error('Select at least one listing, or choose Send all to Instantly.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (ids.length > INSTANTLY_JOB_MAX) {
    const err = new Error(`Instantly export supports at most ${INSTANTLY_JOB_MAX} listings per run.`);
    err.code = 'BAD_REQUEST';
    err.max = INSTANTLY_JOB_MAX;
    throw err;
  }

  const listId = String(opts.listId || '').trim();
  const campaignId = String(opts.campaignId || '').trim();
  const createList = opts.createList === true;
  const createCampaign = opts.createCampaign === true;
  if (!listId && !campaignId && !createList && !createCampaign) {
    const err = new Error('Choose an Instantly campaign and/or list, or create a new one.');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const jobId = `dirinst_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const job = {
    id: jobId,
    workspaceId: wid,
    listingIds: ids,
    listId,
    listName: String(opts.listName || '').trim(),
    createList,
    campaignId,
    campaignName: String(opts.campaignName || '').trim(),
    createCampaign,
    createdList: false,
    createdCampaign: false,
    status: 'running',
    total: ids.length,
    done: 0,
    uploaded: 0,
    duplicated: 0,
    skippedNoEmail: 0,
    skippedIncomplete: 0,
    considered: 0,
    failed: 0,
    error: null,
    startedAt: Date.now(),
    finishedAt: null,
    cancel: false,
  };
  _instantlyJobs.set(jobId, job);
  _instantlyBusyByWs.add(wid);
  setImmediate(() => {
    void runInstantlySyncJob(job);
  });
  return job;
}

function getGhlJob(jobId, workspaceId) {
  const job = _ghlJobs.get(String(jobId || ''));
  if (!job || String(job.workspaceId) !== String(workspaceId || '')) return null;
  return job;
}

function getInstantlyJob(jobId, workspaceId) {
  const job = _instantlyJobs.get(String(jobId || ''));
  if (!job || String(job.workspaceId) !== String(workspaceId || '')) return null;
  return job;
}

function getActiveGhlJob(workspaceId) {
  clearStaleBusy(_ghlJobs, _ghlBusyByWs, workspaceId, GHL_JOB_MAX_MS, 'GHL sync timed out. Try again.');
  return findActiveJob(_ghlJobs, workspaceId);
}

function getActiveInstantlyJob(workspaceId) {
  clearStaleBusy(
    _instantlyJobs,
    _instantlyBusyByWs,
    workspaceId,
    INSTANTLY_JOB_MAX_MS,
    'Instantly sync timed out. Try again.',
  );
  return findActiveJob(_instantlyJobs, workspaceId);
}

function cancelGhlJob(jobId, workspaceId) {
  const job = getGhlJob(jobId, workspaceId);
  if (!job) return null;
  job.cancel = true;
  return job;
}

function cancelInstantlyJob(jobId, workspaceId) {
  const job = getInstantlyJob(jobId, workspaceId);
  if (!job) return null;
  job.cancel = true;
  return job;
}

module.exports = {
  GHL_JOB_MAX,
  INSTANTLY_JOB_MAX,
  parseListingIds,
  ghlJobPublic,
  instantlyJobPublic,
  startGhlSyncJob,
  startInstantlySyncJob,
  getGhlJob,
  getInstantlyJob,
  getActiveGhlJob,
  getActiveInstantlyJob,
  cancelGhlJob,
  cancelInstantlyJob,
};
