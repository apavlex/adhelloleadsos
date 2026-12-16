/**
 * Directory listings sync to GHL with listing details and every contact.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-ghl-sync-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const {
  syncListingsToGhl,
  buildListingInfoText,
  buildLeadLike,
  contactsFromLead,
} = require('../services/directoryGhlSync');

const WID = 'ws_directory_ghl';
const ENV = { GHL_API_KEY: 'test-key', GHL_LOCATION_ID: 'loc-dir' };

function mockGhl() {
  const state = { calls: [], contacts: {}, fields: [], nextId: 1 };
  const json = (status, body) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchMock = async (url, init = {}) => {
    const u = new URL(url);
    const method = init.method || 'GET';
    const body = init.body ? JSON.parse(init.body) : undefined;
    state.calls.push({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), body });
    const p = u.pathname;
    if (p === '/contacts/' && method === 'GET') {
      const q = String(u.searchParams.get('query') || '').toLowerCase();
      const hits = Object.values(state.contacts).filter((c) => {
        if (!q) return false;
        const emails = [c.email, ...((c.additionalEmails || []).map((e) => e.email || e))];
        return emails.some((e) => String(e || '').toLowerCase() === q) || String(c.phone || '').includes(q.replace(/^\+/, ''));
      });
      return json(200, { contacts: hits });
    }
    if (p === '/contacts/' && method === 'POST') {
      const id = `ghl-${state.nextId++}`;
      state.contacts[id] = {
        id,
        tags: [],
        customFields: [],
        additionalEmails: [{ email: 'ghl-only@genesishomesnw.com' }],
        additionalPhones: [],
        ...body,
      };
      return json(201, { contact: state.contacts[id] });
    }
    const tags = p.match(/^\/contacts\/([^/]+)\/tags$/);
    if (tags && state.contacts[tags[1]]) {
      const c = state.contacts[tags[1]];
      if (method === 'POST') c.tags = [...new Set([...(c.tags || []), ...((body && body.tags) || [])])];
      if (method === 'DELETE') c.tags = (c.tags || []).filter((t) => !((body && body.tags) || []).includes(t));
      return json(200, { contact: c });
    }
    const one = p.match(/^\/contacts\/([^/]+)$/);
    if (one && state.contacts[one[1]]) {
      const c = state.contacts[one[1]];
      if (method === 'GET') return json(200, { contact: c });
      if (method === 'PUT') {
        const { customFields, ...rest } = body || {};
        Object.assign(c, rest);
        (customFields || []).forEach((f) => {
          c.customFields = (c.customFields || []).filter((x) => x.id !== f.id).concat({ id: f.id, value: f.value });
        });
        return json(200, { contact: c });
      }
    }
    if (one && method === 'GET') return json(404, { message: 'not found' });
    if (/\/locations\/[^/]+\/customFields$/.test(p)) {
      if (method === 'POST') {
        const field = { id: `cf-${state.fields.length + 1}`, name: body.name, dataType: body.dataType };
        state.fields.push(field);
        return json(201, { customField: field });
      }
      return json(200, { customFields: state.fields });
    }
    return json(200, {});
  };
  return { state, fetchMock };
}

describe('directory listing GHL sync', () => {
  let leadKey;
  let listingId;
  let originalFetch;

  before(async () => {
    originalFetch = global.fetch;
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory GHL Co',
      directory: null,
    });
    leadKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Genesis Homes NW LLC',
      categoryName: 'Home builder',
      city: 'Vancouver',
      state: 'WA',
      phone: '(360) 818-9429',
      email: 'admin@genesishomesnw.com',
      website: 'https://genesishomesnw.com',
      address: '100 Main St',
      postalCode: '98660',
      description: 'Custom homes across Clark County.',
      decisionMakerName: 'Kip Walker',
      decisionMakerTitle: 'Owner',
      totalScore: 4.7,
      reviewsCount: 18,
      contacts: [
        { role: 'Office Manager', name: 'Dana Lee', email: 'dana@genesishomesnw.com', phone: '360-555-0100' },
        { role: 'Email', name: '', email: 'warranty@genesishomesnw.com', phone: '' },
      ],
    });
    const listing = await directoryStore.upsertFromLead(WID, leadKey, { published: true });
    listingId = listing.id;
    await directoryStore.updateListing(WID, listingId, {
      contactName: 'Kip Walker',
      email: 'admin@genesishomesnw.com',
      licenseNumber: 'GENESHN123',
      licenseLabel: 'CCB',
      contacts: 'Kip Walker | Owner | admin@genesishomesnw.com | 360-818-9429',
    });
  });

  after(() => {
    global.fetch = originalFetch;
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('keeps listing contacts across save and refresh from the lead', async () => {
    const bundle = await directoryStore.load(WID);
    const row = bundle.listings[listingId];
    assert.equal(row.email, 'admin@genesishomesnw.com');
    assert.equal(row.contactName, 'Kip Walker');
    assert.equal(row.contacts[0].name, 'Kip Walker');
    const refreshed = await directoryStore.upsertFromLead(WID, leadKey, { published: true });
    assert.equal(refreshed.email, 'admin@genesishomesnw.com');
    assert.equal(refreshed.contacts[0].name, 'Kip Walker');
    await directoryStore.updateListing(WID, listingId, {
      licenseNumber: 'GENESHN123',
      licenseLabel: 'CCB',
    });
  });

  it('collects named people and emails from the linked lead', () => {
    const people = contactsFromLead({
      decisionMakerName: 'Kip Walker',
      decisionMakerTitle: 'Owner',
      email: 'admin@genesishomesnw.com',
      phone: '(360) 818-9429',
      contacts: [{ name: 'Dana Lee', role: 'Office Manager', email: 'dana@genesishomesnw.com', phone: '360-555-0100' }],
    });
    assert.ok(people.some((p) => p.name === 'Dana Lee' && p.email === 'dana@genesishomesnw.com'));
  });

  it('puts listing details and contacts on the GHL payload', async () => {
    const bundle = await directoryStore.load(WID);
    const listing = bundle.listings[listingId];
    const lead = await dbService.getLead(leadKey, WID);
    const contacts = directoryStore.normalizeListingContacts([
      ...(listing.contacts || []),
      ...contactsFromLead(lead),
    ]);
    const info = buildListingInfoText(listing, contacts);
    assert.match(info, /Genesis Homes NW LLC/);
    assert.match(info, /Home builder/);
    assert.match(info, /100 Main St/);
    assert.match(info, /98660/);
    assert.match(info, /Custom homes across Clark County/);
    assert.match(info, /CCB GENESHN123/);
    assert.match(info, /Dana Lee/);
    assert.match(info, /dana@genesishomesnw.com/);
    const leadLike = buildLeadLike(listing, lead, contacts);
    assert.equal(leadLike.companyName, 'Genesis Homes NW LLC');
    assert.equal(leadLike.email, 'admin@genesishomesnw.com');
    assert.ok(leadLike.contacts.some((c) => c.email === 'dana@genesishomesnw.com'));
  });

  it('creates one GHL contact with listing info, contacts, and merges GHL emails back', async () => {
    const mock = mockGhl();
    global.fetch = mock.fetchMock;
    const result = await syncListingsToGhl(WID, { listingIds: [listingId], integrationEnv: ENV });
    assert.equal(result.failed, 0, JSON.stringify(result.errors));
    assert.equal(result.synced, 1);
    const contactId = result.results[0].contactId;
    const contact = mock.state.contacts[contactId];
    assert.ok(contact);
    assert.equal(contact.companyName, 'Genesis Homes NW LLC');
    assert.equal(String(contact.email || '').toLowerCase(), 'admin@genesishomesnw.com');
    assert.equal(contact.city, 'Vancouver');
    assert.equal(contact.state, 'WA');
    assert.equal(contact.website, 'https://genesishomesnw.com');
    assert.equal(contact.postalCode, '98660');
    assert.ok((contact.tags || []).includes('Directory'));
    assert.ok((contact.tags || []).includes('Directory Published'));

    const listingField = mock.state.fields.find((f) => f.name === 'AdHello Directory Listing');
    assert.ok(listingField, 'directory listing custom field created');
    const stored = (contact.customFields || []).find((f) => f.id === listingField.id);
    assert.ok(stored && stored.value);
    assert.match(stored.value, /Genesis Homes NW LLC/);
    assert.match(stored.value, /Dana Lee/);
    assert.match(stored.value, /warranty@genesishomesnw.com/);
    assert.match(stored.value, /Custom homes across Clark County/);

    const extraEmails = (contact.additionalEmails || []).map((e) => String(e.email || e).toLowerCase());
    assert.ok(extraEmails.includes('dana@genesishomesnw.com'));
    assert.ok(extraEmails.includes('warranty@genesishomesnw.com'));

    const bundle = await directoryStore.load(WID);
    const row = bundle.listings[listingId];
    assert.equal(row.ghlContactId, contactId);
    assert.ok(row.ghlSyncedAt);
    assert.ok(row.contacts.some((c) => String(c.email || '').toLowerCase() === 'ghl-only@genesishomesnw.com'));
    assert.ok(row.contacts.some((c) => c.name === 'Dana Lee'));

    const lead = await dbService.getLead(leadKey, WID);
    assert.equal(lead.ghlContactId, contactId);

    const again = await syncListingsToGhl(WID, { listingIds: [listingId], integrationEnv: ENV });
    assert.equal(again.synced, 1);
    assert.equal(again.results[0].contactId, contactId);
    assert.equal(Object.keys(mock.state.contacts).length, 1);
  });

  it('shows a syncing state on the Directory page while GHL sync runs', () => {
    const view = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
    assert.match(view, /id="dirGhlSyncBanner"/);
    assert.match(view, /Syncing to GHL/);
    assert.match(view, /Syncing…/);
    assert.match(view, /showGhlSyncing/);
    assert.match(view, /js-dir-ghl-status/);
    assert.match(view, /dirEditGhlSyncStatus/);
    assert.match(view, /Select at least one listing, then click Sync to GHL/);
    assert.match(view, /showGhlNotice/);
    assert.match(view, /pollGhlSyncJob/);
    assert.match(view, /resumeActiveGhlSync/);
    assert.match(view, /safe to close this tab/);
    assert.match(view, /of ' \+ total \+ ' listings to GHL/);
    assert.doesNotMatch(view, /Select at most 25 listings per GHL sync/);
    assert.match(view, /reorderDirectoryDom/);
    assert.match(view, /_dirSortClickLockUntil/);
  });

  it('rejects a sync when GHL is not connected', async () => {
    await assert.rejects(
      () => syncListingsToGhl(WID, { listingIds: [listingId], integrationEnv: {} }),
      /Connect GoHighLevel/,
    );
  });
});
