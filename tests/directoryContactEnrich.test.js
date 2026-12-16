/**
 * Directory listing contact enrich — hunt on linked lead, copy onto listing.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-contact-enrich-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const {
  listingAlreadyHasContacts,
  listingContactPatchFromLead,
  listingNeedsDomain,
  enrichOneListing,
  enrichProvidersReady,
  ensureLeadDomainForEnrich,
} = require('../services/directoryContactEnrich');

const WID = 'ws_directory_contact_enrich';

describe('directory contact enrich', () => {
  let leadKey;
  let listingId;

  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory Enrich Co',
      directory: null,
    });
    leadKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Pacific Junk Co',
      categoryName: 'Junk removal service',
      city: 'Portland',
      state: 'OR',
      phone: '(503) 555-0100',
      website: 'https://pacificjunk.example',
      address: '100 Burnside',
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

  it('skips only when a real email is present — phone alone does not skip', () => {
    assert.equal(listingAlreadyHasContacts({ email: '', phone: '', contacts: [] }), false);
    assert.equal(listingAlreadyHasContacts({ email: 'a@b.com', phone: '', contacts: [] }), true);
    assert.equal(
      listingAlreadyHasContacts({ email: '', phone: '(503) 555-0100', contacts: [] }),
      false,
    );
    assert.equal(
      listingAlreadyHasContacts({ email: '', phone: '', contacts: [{ name: 'Sam', phone: '503-555-0199' }] }),
      false,
    );
    assert.equal(
      listingAlreadyHasContacts({
        email: '',
        phone: '',
        contacts: [{ name: 'Sam', email: 'sam@example.com' }],
      }),
      true,
    );
  });

  it('detects when domain/website is missing', () => {
    assert.equal(listingNeedsDomain({ website: '' }, { website: '' }), true);
    assert.equal(listingNeedsDomain({ website: 'https://acme.example' }, { website: '' }), false);
    assert.equal(listingNeedsDomain({ website: '' }, { website: 'https://acme.example' }), false);
  });

  it('copies lead email/contacts/website onto the listing patch', () => {
    const patch = listingContactPatchFromLead(
      { email: '', phone: '(503) 555-0100', website: '', contacts: [] },
      {
        email: 'hello@pacificjunk.example',
        phone: '(503) 555-0100',
        website: 'https://pacificjunk.example',
        decisionMakerName: 'Sam Owner',
        decisionMakerTitle: 'Owner',
        contacts: [{ name: 'Alex Ops', role: 'Office', email: 'alex@pacificjunk.example', phone: '503-555-0111' }],
      },
    );
    assert.equal(patch.email, 'hello@pacificjunk.example');
    assert.equal(patch.contactName, 'Sam Owner');
    assert.equal(patch.website, 'https://pacificjunk.example');
    assert.ok(patch.contacts.some((c) => c.email === 'alex@pacificjunk.example'));
  });

  it('reports providers when none are configured', () => {
    assert.equal(enrichProvidersReady({}), false);
  });

  it('resolves missing domain via Outscraper Maps before email hunt', async () => {
    const ensured = await ensureLeadDomainForEnrich(
      { title: 'Pacific Junk Co', city: 'Portland', state: 'OR', website: '' },
      { OUTSCRAPER_API_KEY: 'test' },
      {
        enrichGmb: async () => ({
          used: true,
          place: { website: 'https://pacificjunk.example' },
          patch: { website: 'https://pacificjunk.example', phone: '(503) 555-0100' },
        }),
      },
    );
    assert.equal(ensured.gmbUsed, true);
    assert.equal(ensured.domainFound, true);
    assert.equal(ensured.lead.website, 'https://pacificjunk.example');
  });

  it('enriches the linked lead and updates the listing', async () => {
    const result = await enrichOneListing(
      WID,
      (await directoryStore.load(WID)).listings[listingId],
      {
        integrationEnv: { OUTSCRAPER_API_KEY: 'test' },
        force: true,
        findContactsForLead: async () => ({
          people: [{ name: 'Dana Lee', title: 'Office Manager', email: 'dana@pacificjunk.example', phone: '503-555-0144' }],
          emails: ['hello@pacificjunk.example', 'dana@pacificjunk.example'],
          phones: ['503-555-0144'],
          socials: {},
          sources: ['Outscraper'],
          errors: [],
          domain: 'pacificjunk.example',
        }),
        buildLeadPatchFromFinder: (_lead, finderResult) => ({
          patch: {
            email: finderResult.emails[0],
            contacts: finderResult.people.map((p) => ({
              name: p.name,
              role: p.title,
              email: p.email,
              phone: p.phone,
            })),
            contactFinder: {
              at: new Date().toISOString(),
              status: 'found',
              people: finderResult.people.length,
              emails: finderResult.emails.length,
              phones: finderResult.phones.length,
              socials: [],
              sources: finderResult.sources,
              error: '',
            },
          },
          filled: ['email', 'contacts'],
        }),
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(result.email, 'hello@pacificjunk.example');
    assert.ok(result.contacts >= 1);
    const listing = (await directoryStore.load(WID)).listings[listingId];
    assert.equal(listing.email, 'hello@pacificjunk.example');
    assert.ok(listing.contacts.some((c) => c.email === 'dana@pacificjunk.example'));
  });

  it('hunts emails when listing only has a phone (does not skip)', async () => {
    const phoneOnlyKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Phone Only Roofing',
      city: 'Vancouver',
      state: 'WA',
      phone: '(360) 555-0199',
      website: 'https://phoneonly.example',
    });
    const phoneListing = await directoryStore.upsertFromLead(WID, phoneOnlyKey, { published: true });
    await directoryStore.updateListing(WID, phoneListing.id, {
      email: '',
      contacts: [{ name: 'Desk', phone: '(360) 555-0199' }],
    });
    let hunted = false;
    const result = await enrichOneListing(
      WID,
      (await directoryStore.load(WID)).listings[phoneListing.id],
      {
        integrationEnv: { OUTSCRAPER_API_KEY: 'test' },
        force: false,
        findContactsForLead: async () => {
          hunted = true;
          return {
            people: [],
            emails: ['office@phoneonly.example'],
            phones: [],
            socials: {},
            sources: ['Outscraper'],
            errors: [],
            domain: 'phoneonly.example',
          };
        },
        buildLeadPatchFromFinder: (_lead, finderResult) => ({
          patch: {
            email: finderResult.emails[0],
            contactFinder: {
              at: new Date().toISOString(),
              status: 'found',
              people: 0,
              emails: 1,
              phones: 0,
              socials: [],
              sources: finderResult.sources,
              error: '',
            },
          },
          filled: ['email'],
        }),
      },
    );
    assert.equal(hunted, true);
    assert.equal(result.ok, true);
    assert.equal(result.skipped, false);
    assert.equal(result.email, 'office@phoneonly.example');
  });

  it('finds missing domain from name/address then copies website onto listing', async () => {
    const noSiteKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Clark Fence Co',
      city: 'Vancouver',
      state: 'WA',
      address: '12 Main St',
      phone: '(360) 555-0100',
      website: '',
    });
    const noSiteListing = await directoryStore.upsertFromLead(WID, noSiteKey, { published: true });
    await directoryStore.updateListing(WID, noSiteListing.id, { website: '', email: '' });

    const result = await enrichOneListing(
      WID,
      (await directoryStore.load(WID)).listings[noSiteListing.id],
      {
        integrationEnv: { OUTSCRAPER_API_KEY: 'test' },
        force: true,
        enrichGmb: async () => ({
          used: true,
          place: { website: 'https://clarkfence.example' },
          patch: { website: 'https://clarkfence.example' },
        }),
        findContactsForLead: async (lead) => {
          assert.match(String(lead.website || ''), /clarkfence\.example/);
          return {
            people: [],
            emails: ['hello@clarkfence.example'],
            phones: [],
            socials: {},
            sources: ['Outscraper'],
            errors: [],
            domain: 'clarkfence.example',
          };
        },
        buildLeadPatchFromFinder: (_lead, finderResult) => ({
          patch: {
            email: finderResult.emails[0],
            contactFinder: {
              at: new Date().toISOString(),
              status: 'found',
              people: 0,
              emails: 1,
              phones: 0,
              socials: [],
              sources: finderResult.sources,
              error: '',
            },
          },
          filled: ['email'],
        }),
      },
    );
    assert.equal(result.ok, true);
    assert.equal(result.domainFound, true);
    assert.equal(result.email, 'hello@clarkfence.example');
    const listing = (await directoryStore.load(WID)).listings[noSiteListing.id];
    assert.equal(listing.website, 'https://clarkfence.example');
    assert.equal(listing.email, 'hello@clarkfence.example');
  });

  it('skips listings that already have email unless force', async () => {
    const listing = (await directoryStore.load(WID)).listings[listingId];
    const skipped = await enrichOneListing(WID, listing, {
      integrationEnv: {},
      force: false,
      findContactsForLead: async () => {
        throw new Error('should not hunt');
      },
    });
    assert.equal(skipped.ok, true);
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, 'already_has_contacts');
  });
});
