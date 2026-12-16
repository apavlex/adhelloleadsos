/**
 * Active Directory background jobs (enrich, GHL sync, Instantly) for the nav bell
 * and /api/status — so closing Directory still shows work in progress on login.
 */
const directorySyncJobs = require('./directorySyncJobs');
const notificationLog = require('./notificationLog');

/** @type {null | ((workspaceId: string) => object | null)} */
let _enrichActiveGetter = null;

function registerEnrichActiveGetter(fn) {
  _enrichActiveGetter = typeof fn === 'function' ? fn : null;
}

function enrichPublic(job) {
  if (!job) return null;
  return {
    kind: 'enrich',
    id: job.id,
    status: job.status || 'running',
    total: Number(job.total) || 0,
    done: Number(job.done) || 0,
    enriched: Number(job.enriched) || 0,
    skipped: Number(job.skipped) || 0,
    failed: Number(job.failed) || 0,
    startedAt: job.startedAt || null,
    href: '/directory',
    label: 'Directory enrich',
  };
}

function ghlPublic(job) {
  if (!job) return null;
  const pub = directorySyncJobs.ghlJobPublic(job) || {};
  return {
    kind: 'ghl',
    id: pub.id || job.id,
    status: pub.status || job.status || 'running',
    total: Number(pub.total != null ? pub.total : job.total) || 0,
    done: Number(pub.done != null ? pub.done : job.done) || 0,
    synced: Number(pub.synced != null ? pub.synced : job.synced) || 0,
    failed: Number(pub.failed != null ? pub.failed : job.failed) || 0,
    startedAt: pub.startedAt || job.startedAt || null,
    href: '/directory',
    label: 'Directory → GHL',
  };
}

function instantlyPublic(job) {
  if (!job) return null;
  const pub = directorySyncJobs.instantlyJobPublic(job) || {};
  return {
    kind: 'instantly',
    id: pub.id || job.id,
    status: pub.status || job.status || 'running',
    total: Number(pub.total != null ? pub.total : job.total) || 0,
    done: Number(pub.done != null ? pub.done : job.done) || 0,
    uploaded: Number(pub.uploaded != null ? pub.uploaded : job.uploaded) || 0,
    failed: Number(pub.failed != null ? pub.failed : job.failed) || 0,
    startedAt: pub.startedAt || job.startedAt || null,
    href: '/directory',
    label: 'Directory → Instantly',
  };
}

/**
 * @returns {Array<object>} running Directory jobs for this workspace
 */
function listActiveDirectoryJobs(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return [];
  const out = [];
  try {
    if (_enrichActiveGetter) {
      const enrich = _enrichActiveGetter(wid);
      const pub = enrichPublic(enrich);
      if (pub && pub.status === 'running') out.push(pub);
    }
  } catch (_) {
    /* ignore */
  }
  try {
    const ghl = directorySyncJobs.getActiveGhlJob(wid);
    const pub = ghlPublic(ghl);
    if (pub && pub.status === 'running') out.push(pub);
  } catch (_) {
    /* ignore */
  }
  try {
    const inst = directorySyncJobs.getActiveInstantlyJob(wid);
    const pub = instantlyPublic(inst);
    if (pub && pub.status === 'running') out.push(pub);
  } catch (_) {
    /* ignore */
  }
  return out;
}

function logDirectoryJobFinished(workspaceId, kind, job) {
  const wid = String(workspaceId || '').trim();
  if (!wid || !job) return null;
  const k = String(kind || '');
  let headline = '';
  let body = '';
  if (k === 'enrich') {
    const enriched = Number(job.enriched) || 0;
    const skipped = Number(job.skipped) || 0;
    const failed = Number(job.failed) || 0;
    if (job.status === 'cancelled') headline = 'Directory enrich stopped';
    else if (job.status === 'error') headline = 'Directory enrich failed';
    else headline = 'Directory enrich finished';
    body = `${enriched} enriched`;
    if (skipped) body += `, ${skipped} skipped`;
    if (failed) body += `, ${failed} failed`;
    if (job.error) body += `. ${String(job.error).slice(0, 160)}`;
  } else if (k === 'ghl') {
    const synced = Number(job.synced) || 0;
    const failed = Number(job.failed) || 0;
    if (job.status === 'cancelled') headline = 'Directory GHL sync stopped';
    else if (job.status === 'error') headline = 'Directory GHL sync failed';
    else headline = 'Directory GHL sync finished';
    body = `${synced} synced`;
    if (failed) body += `, ${failed} failed`;
    if (job.firstError || job.error) {
      body += `. ${String(job.firstError || job.error).slice(0, 160)}`;
    }
  } else if (k === 'instantly') {
    const uploaded = Number(job.uploaded) || 0;
    const failed = Number(job.failed) || 0;
    if (job.status === 'cancelled') headline = 'Directory Instantly sync stopped';
    else if (job.status === 'error') headline = 'Directory Instantly sync failed';
    else headline = 'Directory Instantly sync finished';
    body = `${uploaded} uploaded`;
    if (failed) body += `, ${failed} failed`;
    if (job.error) body += `. ${String(job.error).slice(0, 160)}`;
  } else {
    return null;
  }
  try {
    return notificationLog.add(wid, {
      headline,
      body,
      href: '/directory',
      linkLabel: 'Open Directory →',
    });
  } catch (_) {
    return null;
  }
}

module.exports = {
  registerEnrichActiveGetter,
  listActiveDirectoryJobs,
  logDirectoryJobFinished,
  enrichPublic,
  ghlPublic,
  instantlyPublic,
};
