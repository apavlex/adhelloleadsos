/**
 * Directory GHL / Instantly server-side sync jobs.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-sync-jobs-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const directorySyncJobs = require('../services/directorySyncJobs');

const WID = 'ws_directory_sync_jobs';

function waitForJob(getJob, jobId, timeoutMs = 5000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    function tick() {
      const job = getJob(jobId, WID);
      if (!job) return reject(new Error('job missing'));
      if (job.status !== 'running') return resolve(job);
      if (Date.now() - started > timeoutMs) return reject(new Error('job timeout'));
      setTimeout(tick, 20);
    }
    tick();
  });
}

describe('directory sync jobs', () => {
  let listingId;

  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory Sync Jobs Co',
      directory: null,
    });
    const leadKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Sync Jobs Plumbing',
      categoryName: 'Plumber',
      city: 'Portland',
      state: 'OR',
      email: 'owner@syncjobs.example',
      phone: '(503) 555-0199',
    });
    const listing = await directoryStore.upsertFromLead(WID, leadKey, { published: true });
    listingId = listing.id;
  });

  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('parses listing ids and exposes job caps', () => {
    assert.equal(directorySyncJobs.parseListingIds({ listingIds: ['a', 'a', 'b'] }).length, 2);
    assert.ok(directorySyncJobs.GHL_JOB_MAX >= 1000);
    assert.ok(directorySyncJobs.INSTANTLY_JOB_MAX >= 50);
  });

  it('starts a GHL job, exposes public shape, then finishes without GHL configured', async () => {
    const job = directorySyncJobs.startGhlSyncJob(WID, [listingId]);
    assert.ok(job.id);
    assert.equal(job.status, 'running');
    assert.equal(job.total, 1);
    const pub = directorySyncJobs.ghlJobPublic(job);
    assert.equal(pub.id, job.id);
    assert.equal(pub.type, 'ghl');
    const active = directorySyncJobs.getActiveGhlJob(WID);
    assert.ok(active);
    assert.equal(active.id, job.id);

    const finished = await waitForJob(directorySyncJobs.getGhlJob, job.id);
    assert.equal(finished.status, 'error');
    assert.match(String(finished.error || ''), /GoHighLevel|Integrations/i);
    assert.equal(directorySyncJobs.getActiveGhlJob(WID), null);
  });

  it('rejects a second GHL job while one is running', async () => {
    const first = directorySyncJobs.startGhlSyncJob(WID, [listingId]);
    let busyErr = null;
    try {
      directorySyncJobs.startGhlSyncJob(WID, [listingId]);
    } catch (e) {
      busyErr = e;
    }
    assert.ok(busyErr);
    assert.equal(busyErr.code, 'BUSY');
    directorySyncJobs.cancelGhlJob(first.id, WID);
    await waitForJob(directorySyncJobs.getGhlJob, first.id);
  });
});
