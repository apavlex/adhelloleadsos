const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'local-seo-save-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const localSeoStore = require('../services/localSeoStore');
const { startLocalGridAsync } = require('../services/localSeoGridSync');

test('save business stores the listing immediately and says it is saving', async () => {
  const wid = 'ws_local_save';
  const job = await startLocalGridAsync(wid, {
    businessName: 'Groovin Moving',
    locationName: 'Vancouver,Washington,United States',
    locationCode: 1023968,
    address: '3101 NE 138th Ave, Vancouver, WA 98682',
    lat: 45.65,
    lng: -122.55,
    keywords: ['Moving'],
    preset: 'city',
  }, {
    integrationEnv: {},
    mapsLive: async () => ({ tasks: [{ result: [{ items: [] }] }] }),
  });
  assert.equal(job.started, true);
  assert.equal(job.syncProgress.label, 'Saving Groovin Moving…');
  assert.equal(job.syncProgress.active, true);
  const bundle = await localSeoStore.load(wid);
  assert.equal(bundle.profile.businessName, 'Groovin Moving');
  assert.equal(bundle.profile.city, 'Vancouver');
  assert.equal(bundle.profile.keywords[0], 'Moving');
  const view = fs.readFileSync(path.join(__dirname, '../public/js/local-seo-grid.js'), 'utf8');
  assert.match(view, /Saving…/);
  assert.match(view, /dseoLocalSaveProgress/);
});
