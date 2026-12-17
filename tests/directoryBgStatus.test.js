/**
 * Directory background jobs surface in /api/status + notification log for the nav bell.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-bg-status-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const notificationLog = require('../services/notificationLog');
const directoryBgStatus = require('../services/directoryBgStatus');

const WID = 'ws_directory_bg_status';
const NOTIF_KEY = `notificationLog:${WID}`;

describe('Directory background status for notifications', () => {
  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory BG Status Co',
      directory: null,
    });
    dbService.setKvSync(NOTIF_KEY, []);
  });

  after(() => {
    try {
      dbService.deleteKvSync(NOTIF_KEY);
    } catch (_) {
      /* ignore */
    }
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('lists registered enrich + sync jobs as running directoryJobs', () => {
    directoryBgStatus.registerEnrichActiveGetter((wid) => {
      if (wid !== WID) return null;
      return {
        id: 'direnr_test',
        status: 'running',
        total: 441,
        done: 5,
        enriched: 2,
        skipped: 1,
        failed: 0,
        startedAt: Date.now(),
      };
    });
    const jobs = directoryBgStatus.listActiveDirectoryJobs(WID);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].kind, 'enrich');
    assert.equal(jobs[0].total, 441);
    assert.equal(jobs[0].done, 5);
    assert.equal(jobs[0].href, '/directory');
    assert.match(jobs[0].label, /enrich/i);
    directoryBgStatus.registerEnrichActiveGetter(null);
    assert.deepEqual(directoryBgStatus.listActiveDirectoryJobs(WID), []);
  });

  it('logs a durable bell notification when an enrich job finishes', () => {
    dbService.setKvSync(NOTIF_KEY, []);
    const entry = directoryBgStatus.logDirectoryJobFinished(WID, 'enrich', {
      status: 'done',
      enriched: 12,
      skipped: 3,
      failed: 1,
    });
    assert.ok(entry);
    assert.match(entry.title, /enrich finished/i);
    assert.match(entry.body, /12 enriched/);
    assert.equal(entry.href, '/directory');
    const listed = notificationLog.list(WID);
    assert.equal(listed[0].id, entry.id);
  });

  it('wires /api/status and the nav bell to directoryJobs', () => {
    const api = fs.readFileSync(path.join(__dirname, '../routes/api.js'), 'utf8');
    const nav = fs.readFileSync(path.join(__dirname, '../public/js/nav-notifications.js'), 'utf8');
    const dirRoutes = fs.readFileSync(path.join(__dirname, '../routes/directory.js'), 'utf8');
    const dirView = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
    assert.match(api, /directoryJobs/);
    assert.match(api, /listActiveDirectoryJobs/);
    assert.match(nav, /buildDirectoryJobsBellHtml/);
    assert.match(nav, /hasDirectoryJobsRunning/);
    assert.match(nav, /lastDirectoryJobs/);
    assert.match(nav, /shouldKeepStatusPolling/);
    assert.match(nav, /window\.refreshNavStatus/);
    assert.match(nav, /scheduleStatusPoll/);
    assert.match(dirView, /function kickNavStatus/);
    assert.match(dirView, /kickNavStatus\(\)/);
    assert.match(dirRoutes, /enrich-contacts\/active\.json/);
    assert.match(dirRoutes, /registerEnrichActiveGetter/);
    assert.match(dirRoutes, /logDirectoryJobFinished/);
  });
});
