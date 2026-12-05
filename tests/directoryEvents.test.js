const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.APP_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-events-'));

const { test } = require('node:test');
const assert = require('node:assert/strict');
const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const directoryEvents = require('../services/directoryEvents');
const { buildDirectoryPagePrompt } = require('../services/directoryPagePrompt');

const WID = 'ws_directory_events';

test('page visits, claims, and form submits are stored for the directory', async () => {
  directoryEvents.clearForTests();
  await dbService.saveWorkspace(WID, { id: WID, name: 'Home Elk', directory: null });
  const bundle = await directoryStore.save(WID, {
    settings: { pageUrl: 'https://homeelk.com/directory' },
    listings: {
      acme: { id: 'acme', slug: 'acme-roofing', name: 'Acme Roofing', published: true },
    },
  });
  const token = (await directoryStore.ensurePublicToken(WID)).settings.publicToken;

  const view = directoryEvents.recordEvent(WID, {
    type: 'page_view',
    path: 'https://homeelk.com/directory/acme-roofing',
    slug: 'acme-roofing',
    title: 'Acme Roofing',
    visitor: 'visitor-a',
  });
  assert.equal(view.deduped, false);
  assert.equal(view.path, '/directory/acme-roofing');
  const again = directoryEvents.recordEvent(WID, {
    type: 'page_view',
    path: '/directory/acme-roofing',
    visitor: 'visitor-a',
  });
  assert.equal(again.deduped, true);

  directoryEvents.recordEvent(WID, {
    type: 'listing_claim',
    slug: 'acme-roofing',
    path: '/directory/acme-roofing',
    title: 'Acme Roofing',
  });
  directoryEvents.recordEvent(WID, {
    type: 'form_submit',
    slug: 'acme-roofing',
    path: '/directory/acme-roofing',
    title: 'Acme Roofing',
  });

  const names = new Map([['acme-roofing', 'Acme Roofing']]);
  const activity = directoryEvents.present(WID, names);
  assert.equal(activity.pages[0].path, '/directory/acme-roofing');
  assert.equal(activity.pages[0].views, 1);
  assert.equal(activity.claims[0].title, 'Acme Roofing');
  assert.equal(activity.forms[0].count, 1);
  assert.equal(activity.totals.claims, 1);

  assert.equal(await directoryStore.resolveWorkspaceIdByToken(token), WID);
  assert.equal(bundle.settings.pageUrl, 'https://homeelk.com/directory');

  assert.throws(
    () => directoryEvents.recordEvent(WID, { type: 'page_view' }),
    (err) => err && err.code === 'INVALID'
  );

  const route = fs.readFileSync(path.join(__dirname, '../routes/directoryPublic.js'), 'utf8');
  assert.match(route, /\/api\/public\/directory\/:token\/events/);
  const prompt = buildDirectoryPagePrompt({
    siteUrl: 'https://homeelk.com',
    pathPrefix: '/directory',
    businessName: 'Home Elk',
    eventsUrl: 'https://leads.adhello.io/api/public/directory/dir_tok/events',
  });
  assert.match(prompt, /page_view/);
  assert.match(prompt, /listing_claim/);
  assert.match(prompt, /dir_tok\/events/);
});
