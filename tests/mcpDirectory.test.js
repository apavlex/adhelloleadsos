/**
 * MCP clients (Grok, Manus, ChatGPT, Claude) can list and update public directory listings.
 */
const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mcp-directory-'));
process.env.APP_DATA_DIR = tmpDir;

const dbService = require('../services/database');
const directoryStore = require('../services/directoryStore');
const { TOOL_NAMES, executeCrmTool, getOpenAiFunctionTools } = require('../services/mcp/mcpToolExecutor');
const { getOpenAiToolManifest } = require('../services/mcp/mcpServerFactory');
const { DIRECTORY_TOOL_NAMES } = require('../services/mcp/mcpDirectory');
const { CRM_COMMAND_HINTS } = require('../services/pavlex/pavlexConstants');

const WID = 'ws_mcp_directory';
const OWNER = 'owner@mcp-directory.test';
const owner = { workspaceId: WID, userEmail: OWNER, baseUrl: 'https://leads.example.com' };

describe('directory listing MCP tools', () => {
  let leadKey;

  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Directory MCP Co',
      members: { [OWNER]: { role: 'owner' } },
      directory: null,
    });
    leadKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Acme Chimney Sweep',
      categoryName: 'Chimney Sweep',
      city: 'Austin',
      state: 'TX',
      phone: '+15551234567',
      website: 'https://acmechimney.example',
      totalScore: 4.8,
      reviewsCount: 42,
      address: '100 Main St',
      description: 'Family-owned chimney cleaning and repair across Austin.',
    });
  });

  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('registers directory tools for MCP clients and in-app chat', () => {
    const fnNames = getOpenAiFunctionTools().map((t) => t.function.name);
    const manifestNames = getOpenAiToolManifest().tools.map((t) => t.name);
    for (const name of DIRECTORY_TOOL_NAMES) {
      assert.ok(TOOL_NAMES.includes(name), `TOOL_NAMES missing ${name}`);
      assert.ok(fnNames.includes(name), `inline missing ${name}`);
      assert.ok(manifestNames.includes(name), `manifest missing ${name}`);
    }
    assert.equal(new Set(TOOL_NAMES).size, TOOL_NAMES.length);
    assert.equal(new Set(fnNames).size, fnNames.length);
    assert.equal(new Set(manifestNames).size, manifestNames.length);
    assert.deepEqual([...fnNames].sort(), [...TOOL_NAMES].sort());
    assert.deepEqual([...manifestNames].sort(), [...TOOL_NAMES].sort());
    assert.ok(CRM_COMMAND_HINTS.includes('update_directory_listing'));
    assert.ok(CRM_COMMAND_HINTS.includes('add_leads_to_directory'));
    assert.ok(CRM_COMMAND_HINTS.includes('find_and_add_directory_listings'));
    assert.ok(DIRECTORY_TOOL_NAMES.includes('find_and_add_directory_listings'));
  });

  it('adds a lead, updates listing fields, and refreshes from the lead', async () => {
    const added = await executeCrmTool(owner, 'add_leads_to_directory', { lead_id: leadKey });
    assert.equal(added.success, true, added.error);
    assert.equal(added.added, 1);
    assert.equal(added.listings[0].name, 'Acme Chimney Sweep');
    assert.equal(added.listings[0].published, true);
    assert.equal(added.listings[0].phone, '+15551234567');
    const listingId = added.listings[0].listing_id;

    const renamed = await executeCrmTool(owner, 'update_directory_listing', {
      listing_id: listingId,
      name: 'Acme Sweep Partners',
      phone: '+15550001111',
      blurb: 'Same-week chimney cleaning.',
      description: 'Updated public description.',
      published: false,
    });
    assert.equal(renamed.success, true, renamed.error);
    assert.equal(renamed.listing.name, 'Acme Sweep Partners');
    assert.equal(renamed.listing.phone, '+15550001111');
    assert.equal(renamed.listing.blurb, 'Same-week chimney cleaning.');
    assert.equal(renamed.listing.published, false);
    assert.equal(renamed.listing.city, 'Austin');
    assert.equal(renamed.listing.website, 'https://acmechimney.example');

    const phoneOnly = await executeCrmTool(owner, 'update_directory_listing', {
      slug: renamed.listing.slug,
      category: 'Chimney service',
    });
    assert.equal(phoneOnly.success, true, phoneOnly.error);
    assert.equal(phoneOnly.listing.name, 'Acme Sweep Partners');
    assert.equal(phoneOnly.listing.phone, '+15550001111');
    assert.equal(phoneOnly.listing.category, 'Chimney service');
    assert.equal(phoneOnly.listing.published, false);

    const listed = await executeCrmTool(owner, 'list_directory_listings', {
      query: 'Acme Sweep',
      status: 'unpublished',
    });
    assert.equal(listed.success, true, listed.error);
    assert.equal(listed.total, 1);
    assert.equal(listed.status, 'unpublished');
    assert.equal(listed.unpublished_count, 1);
    assert.equal(listed.listings[0].listing_id, listingId);

    const live = await executeCrmTool(owner, 'list_directory_listings', { status: 'published' });
    assert.equal(live.success, true, live.error);
    assert.equal(live.total, 0);

    const got = await executeCrmTool(owner, 'get_directory_listing', { name: 'Acme Sweep Partners' });
    assert.equal(got.success, true, got.error);
    assert.equal(got.listing.description, 'Updated public description.');
    assert.equal(got.listing.lead_id, leadKey);

    const refreshed = await executeCrmTool(owner, 'refresh_directory_listing', { listing_id: listingId });
    assert.equal(refreshed.success, true, refreshed.error);
    assert.equal(refreshed.listing.name, 'Acme Chimney Sweep');
    assert.equal(refreshed.listing.phone, '+15551234567');
    assert.equal(refreshed.listing.blurb, 'Same-week chimney cleaning.');
    assert.equal(refreshed.listing.published, false);
    assert.equal(refreshed.listing.slug, renamed.listing.slug);

    const bundle = await directoryStore.load(WID);
    const stored = bundle.listings[listingId];
    assert.equal(stored.name, 'Acme Chimney Sweep');
    assert.equal(stored.phone, '+15551234567');
    assert.equal(stored.published, false);
  });

  it('find_and_add_directory_listings dry-runs then adds from a CRM search', async () => {
    const extraKey = await dbService.saveLead({
      workspaceId: WID,
      title: 'Austin Roof Pros',
      categoryName: 'Roofing',
      city: 'Austin',
      state: 'TX',
      phone: '+15559876543',
    });
    const preview = await executeCrmTool(owner, 'find_and_add_directory_listings', {
      query: 'Austin Roof',
      dry_run: true,
    });
    assert.equal(preview.success, true, preview.error);
    assert.equal(preview.dry_run, true);
    assert.ok(preview.matched_leads >= 1);
    assert.ok(preview.leads.some((l) => l.lead_id === extraKey));

    const added = await executeCrmTool(owner, 'find_and_add_directory_listings', {
      query: 'Austin Roof',
      published: false,
    });
    assert.equal(added.success, true, added.error);
    assert.ok(added.added + added.refreshed >= 1);
    assert.ok(added.listings.some((l) => l.name === 'Austin Roof Pros' && l.published === false));

    const unpublished = await executeCrmTool(owner, 'list_directory_listings', {
      status: 'unpublished',
      city: 'Austin',
    });
    assert.equal(unpublished.success, true, unpublished.error);
    assert.ok(unpublished.listings.some((l) => l.name === 'Austin Roof Pros'));
  });

  it('rejects an update that does not name a listing or a field', async () => {
    const missing = await executeCrmTool(owner, 'update_directory_listing', { phone: '555' });
    assert.equal(missing.success, false);
    assert.equal(missing.code, 'INVALID_ARGUMENTS');

    const empty = await executeCrmTool(owner, 'get_directory_listing', {});
    assert.equal(empty.success, false);
    assert.equal(empty.code, 'INVALID_ARGUMENTS');
  });
});
