/**
 * Directory listings → Instantly lead list (folder) export.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-instantly-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const instantlyClient = require('../services/instantlyClient');
const {
  defaultListName,
  exportListingsToInstantly,
  listingToInstantlyLead,
  sumResults,
} = require('../services/directoryInstantlyExport');

const WID = 'ws_directory_instantly';
const ENV = { INSTANTLY_API_KEY: 'test-instantly-key' };

function mockFetch(handler) {
  return async (url, init) => {
    const result = await handler(url, init);
    const body = result.body == null ? '' : JSON.stringify(result.body);
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status,
      async text() {
        return body;
      },
    };
  };
}

describe('directory Instantly export', () => {
  let leadKey;
  let listingId;

  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory Instantly Co',
      directory: null,
    });
    leadKey = await dbService.saveLead({
      workspaceId: WID,
      title: '360 Counters',
      categoryName: 'Countertop store',
      city: 'Vancouver',
      state: 'WA',
      phone: '(360) 555-0199',
      email: 'hello@360counters.example',
      website: 'https://360counters.example',
      address: '200 Main St',
      postalCode: '98660',
      decisionMakerName: 'Sam Rivera',
      decisionMakerTitle: 'Owner',
      contacts: [{ role: 'Office', name: 'Alex Kim', email: 'alex@360counters.example', phone: '360-555-0111' }],
    });
    const listing = await directoryStore.upsertFromLead(WID, leadKey, { published: true });
    listingId = listing.id;
    await directoryStore.updateListing(WID, listingId, {
      contactName: 'Sam Rivera',
      email: 'hello@360counters.example',
      blurb: 'Custom counters for Clark County homes.',
    });
  });

  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('names a new Instantly list from the brand and date', () => {
    const name = defaultListName(
      { settings: { businessName: 'AdHello Directory' }, workspace: { name: 'Ignored' } },
      { name: 'Workspace' },
    );
    assert.match(name, /^AdHello Directory — Directory — \d{4}-\d{2}-\d{2}$/);
  });

  it('maps a listing onto Instantly lead fields with contacts', async () => {
    const bundle = await directoryStore.load(WID);
    const listing = bundle.listings[listingId];
    const row = await listingToInstantlyLead(WID, listing);
    assert.equal(row.companyName, '360 Counters');
    assert.equal(row.email, 'hello@360counters.example');
    assert.equal(row.city, 'Vancouver');
    assert.equal(row.state, 'WA');
    assert.match(row.personalization || '', /Countertop store/);
    assert.ok((row.contacts || []).some((c) => /alex@360counters\.example/i.test(c.email || '')));
  });

  it('creates an Instantly list and uploads directory listings', async () => {
    const seen = [];
    const fetchImpl = mockFetch(async (url, init) => {
      const u = String(url);
      const method = (init && init.method) || 'GET';
      const body = init && init.body ? JSON.parse(init.body) : undefined;
      seen.push({ method, url: u, body });
      if (u.includes('/api/v2/lead-lists') && method === 'POST') {
        return { status: 200, body: { id: 'list-dir-1', name: body.name } };
      }
      if (u.includes('/api/v2/leads/add') && method === 'POST') {
        assert.equal(body.list_id, 'list-dir-1');
        assert.equal(body.verify_leads_on_import, false);
        assert.ok(Array.isArray(body.leads) && body.leads.length >= 1);
        assert.ok(body.leads.some((row) => /360counters/i.test(row.email || '') || /360 Counters/i.test(row.company_name || '')));
        return {
          status: 200,
          body: {
            leads_uploaded: body.leads.length,
            duplicated_leads: 0,
            skipped_count: 0,
            total_sent: body.leads.length,
          },
        };
      }
      return { status: 404, body: { message: 'unexpected ' + method + ' ' + u } };
    });

    const result = await exportListingsToInstantly(WID, {
      all: true,
      createList: true,
      listName: 'Directory Instantly Co — Directory — test',
      integrationEnv: ENV,
      fetchImpl,
    });

    assert.equal(result.createdList, true);
    assert.equal(result.listId, 'list-dir-1');
    assert.match(result.listName, /Directory Instantly Co/);
    assert.equal(result.listingsConsidered, 1);
    assert.ok(result.uploaded >= 1 || result.sent >= 1);
    assert.ok(seen.some((c) => c.url.includes('/api/v2/lead-lists') && c.method === 'POST'));
    assert.ok(seen.some((c) => c.url.includes('/api/v2/leads/add')));

    const stamped = (await directoryStore.load(WID)).listings[listingId];
    assert.equal(stamped.instantlyListId, 'list-dir-1');
    assert.match(stamped.instantlyListName || '', /Directory Instantly Co/);
    assert.ok(stamped.instantlySyncedAt);
  });

  it('rejects when Instantly is not connected', async () => {
    await assert.rejects(
      () => exportListingsToInstantly(WID, { listingIds: [listingId], integrationEnv: {} }),
      (err) => err && err.code === 'INSTANTLY_NOT_CONFIGURED',
    );
  });

  it('createLeadList posts Instantly’s lead-lists endpoint', async () => {
    let seen;
    const fetchImpl = mockFetch(async (url, init) => {
      seen = { url: String(url), method: init.method, body: JSON.parse(init.body) };
      return { status: 200, body: { id: 'list-new', name: 'My Folder' } };
    });
    const created = await instantlyClient.createLeadList(ENV, {
      name: '  My Folder  ',
      fetchImpl,
    });
    assert.equal(created.id, 'list-new');
    assert.equal(created.name, 'My Folder');
    assert.equal(seen.url, 'https://api.instantly.ai/api/v2/lead-lists');
    assert.equal(seen.method, 'POST');
    assert.equal(seen.body.name, 'My Folder');
    assert.equal(seen.body.has_enrichment_task, false);
  });

  it('creates a campaign and uploads listings that have email', async () => {
    const seen = [];
    const fetchImpl = mockFetch(async (url, init) => {
      const u = String(url);
      const method = (init && init.method) || 'GET';
      const body = init && init.body ? JSON.parse(init.body) : undefined;
      seen.push({ method, url: u, body });
      if (u.includes('/api/v2/campaigns') && method === 'POST') {
        assert.ok(body.name);
        assert.ok(body.campaign_schedule && body.campaign_schedule.schedules);
        return { status: 200, body: { id: 'camp-dir-1', name: body.name } };
      }
      if (u.includes('/api/v2/leads/add') && method === 'POST') {
        assert.equal(body.campaign_id, 'camp-dir-1');
        assert.ok(!body.list_id);
        return {
          status: 200,
          body: {
            leads_uploaded: body.leads.length,
            duplicated_leads: 0,
            skipped_count: 0,
            total_sent: body.leads.length,
          },
        };
      }
      return { status: 404, body: { message: 'unexpected ' + method + ' ' + u } };
    });

    const result = await exportListingsToInstantly(WID, {
      listingIds: [listingId],
      createCampaign: true,
      campaignName: 'Directory Instantly Co — Campaign — test',
      integrationEnv: ENV,
      fetchImpl,
    });

    assert.equal(result.createdCampaign, true);
    assert.equal(result.campaignId, 'camp-dir-1');
    assert.equal(result.listId, '');
    assert.ok(result.uploaded >= 1 || result.sent >= 1);
    const stamped = (await directoryStore.load(WID)).listings[listingId];
    assert.equal(stamped.instantlyCampaignId, 'camp-dir-1');
  });

  it('sums Instantly uploads across campaign+list but does not double-count skips', () => {
    const totals = sumResults([
      { uploaded: 1200, skippedNoEmail: 388, skippedIncomplete: 10, sent: 1200 },
      { uploaded: 1534, skippedNoEmail: 388, skippedIncomplete: 12, sent: 1534 },
    ]);
    assert.equal(totals.uploaded, 2734);
    assert.equal(totals.skippedNoEmail, 388);
    assert.equal(totals.skippedIncomplete, 12);
  });

  it('directory Instantly summary copy counts Instantly contacts, not listings', () => {
    const view = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
    assert.match(view, /Uploaded ' \+\s*\n?\s*uploaded/);
    assert.match(view, /Instantly contact/);
    assert.match(view, /Campaign and list each get a copy/);
    assert.doesNotMatch(view, /Sent ' \+ uploaded \+ ' of ' \+ considered \+ ' listing/);
  });
});
