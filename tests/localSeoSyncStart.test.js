const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'lseo-start-'));
const savedLogin = process.env.DATAFORSEO_LOGIN;
const savedPassword = process.env.DATAFORSEO_API_PASSWORD;
delete process.env.DATAFORSEO_LOGIN;
delete process.env.DATAFORSEO_API_PASSWORD;

const { describe, it, after } = require('node:test');
const assert = require('node:assert/strict');
const localSeoStore = require('../services/localSeoStore');
const { startLocalSeoSyncAsync } = require('../services/localSeoSync');

describe('local seo rank check start', () => {
  after(() => {
    if (savedLogin) process.env.DATAFORSEO_LOGIN = savedLogin;
    if (savedPassword) process.env.DATAFORSEO_API_PASSWORD = savedPassword;
  });

  it('starts a new check when saved progress is still marked active', async () => {
    const wid = 'ws_stale_rank';
    await localSeoStore.save(wid, {
      profile: {
        businessName: 'TPR Flooring & Design',
        city: 'Vancouver',
        state: 'WA',
        keywords: ['LVP Flooring Camas'],
      },
      syncStatus: 'syncing',
      syncProgress: {
        active: true,
        percent: 4,
        phase: 'maps',
        label: 'Starting update…',
        error: null,
        startedAt: new Date(Date.now() - 60 * 1000).toISOString(),
      },
    });
    const job = await startLocalSeoSyncAsync(wid, {
      integrationEnv: {},
      profilePatch: { businessName: 'TPR Flooring & Design', city: 'Vancouver', state: 'WA' },
    });
    assert.equal(job.started, true);
    assert.equal(job.alreadyRunning, false);
    let bundle = null;
    for (let i = 0; i < 20; i += 1) {
      bundle = await localSeoStore.load(wid);
      if (bundle.syncStatus === 'error' || (bundle.syncProgress && bundle.syncProgress.error)) break;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.equal(bundle.syncStatus, 'error');
    assert.match(String(bundle.syncProgress.error || ''), /DataForSEO/i);
  });
});
