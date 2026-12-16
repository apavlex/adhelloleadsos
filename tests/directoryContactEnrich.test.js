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
  enrichOneListing,
  enrichProvidersReady,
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

  it('detects when a listing already has contacts', () => {
    assert.equal(listingAlreadyHasContacts({ email: '', phone: '', contacts: [] }), false);
    assert.equal(listingAlreadyHasContacts({ email: 'a@b.com', phone: '', contacts: [] }), true);
    assert.equal(
      listingAlreadyHasContacts({ email: '', phone: '', contacts: [{ name: 'Sam', phone: '503-555-0199' }] }),
      true,
    );
  });

  it('copies lead email/contacts onto the listing patch', () => {
    const patch = listingContactPatchFromLead(
      { email: '', phone: '(503) 555-0100', contacts: [] },
      {
        email: 'hello@pacificjunk.example',
        phone: '(503) 555-0100',
        decisionMakerName: 'Sam Owner',
        decisionMakerTitle: 'Owner',
        contacts: [{ name: 'Alex Ops', role: 'Office', email: 'alex@pacificjunk.example', phone: '503-555-0111' }],
      },
    );
    assert.equal(patch.email, 'hello@pacificjunk.example');
    assert.equal(patch.contactName, 'Sam Owner');
    assert.ok(patch.contacts.some((c) => c.email === 'alex@pacificjunk.example'));
  });

  it('reports providers when none are configured', () => {
    assert.equal(enrichProvidersReady({}), false);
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

  it('skips listings that already have contacts unless force', async () => {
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
