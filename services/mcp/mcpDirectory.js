/**
 * Public business directory tools for MCP clients (Grok, Manus, ChatGPT, Claude, in-app assistants).
 * List, add from pipeline leads, edit listing copy, publish, and refresh from the linked lead.
 */
const { z } = require('zod/v3');
const { zodToJsonSchema } = require('zod-to-json-schema');
const directoryStore = require('../directoryStore');
const directoryGhlSync = require('../directoryGhlSync');
const directoryInstantlyExport = require('../directoryInstantlyExport');
const directoryContactEnrich = require('../directoryContactEnrich');
const workspaceIntegrations = require('../workspaceIntegrations');

function toolError(message, code = 'DIRECTORY_ERROR') {
  const err = new Error(message);
  err.code = code;
  return err;
}

function workspaceId(ctx) {
  const wid = String((ctx && ctx.workspaceId) || '').trim();
  if (!wid) throw toolError('Workspace required.', 'BAD_REQUEST');
  return wid;
}

function listingPayload(row) {
  const r = row && typeof row === 'object' ? row : {};
  return {
    listing_id: r.id || '',
    lead_id: r.leadKey || '',
    slug: r.slug || '',
    name: r.name || '',
    category: r.category || '',
    city: r.city || '',
    state: r.state || '',
    address: r.address || '',
    postal_code: r.postalCode || '',
    phone: r.phone || '',
    website: r.website || '',
    description: r.description || '',
    blurb: r.blurb || '',
    image_url: r.imageUrl || '',
    rating: r.rating == null ? null : r.rating,
    review_count: r.reviewCount == null ? null : r.reviewCount,
    review_summary: r.reviewSummary || '',
    review_sentiment: r.reviewSentiment || '',
    review_snippets: Array.isArray(r.reviewSnippets) ? r.reviewSnippets : [],
    license_number: r.licenseNumber || '',
    license_label: r.licenseLabel || '',
    member_id: r.memberId || '',
    email: r.email || '',
    contact_name: r.contactName || '',
    contacts: Array.isArray(r.contacts) ? r.contacts : [],
    ghl_contact_id: r.ghlContactId || '',
    ghl_synced_at: r.ghlSyncedAt || null,
    published: r.published === true,
    updated_at: r.updatedAt || null,
  };
}

function matchesQuery(row, q) {
  if (!q) return true;
  const hay = [row.name, row.city, row.state, row.category, row.phone, row.slug, row.website]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

async function loadBundle(ctx) {
  return directoryStore.load(workspaceId(ctx));
}

function findListing(bundle, input) {
  const rows = directoryStore.listListings(bundle);
  const id = String(input.listing_id || '').trim();
  const slug = String(input.slug || '').trim();
  const name = String(input.name || '').trim();
  if (!id && !slug && !name) {
    throw toolError('Pass listing_id, slug, or name.', 'INVALID_ARGUMENTS');
  }
  if (id) {
    const hit = rows.find((r) => r && r.id === id);
    if (!hit) throw toolError('Listing not found.', 'NOT_FOUND');
    return hit;
  }
  if (slug) {
    const want = directoryStore.slugify(slug);
    const hit = rows.find((r) => r && directoryStore.slugify(r.slug) === want);
    if (!hit) throw toolError('Listing not found.', 'NOT_FOUND');
    return hit;
  }
  const hits = rows.filter((r) => r && String(r.name || '').trim().toLowerCase() === name.toLowerCase());
  if (hits.length === 1) return hits[0];
  if (hits.length > 1) {
    throw toolError(
      `Several listings are named "${name}". Pass listing_id. Matches: ${hits
        .slice(0, 8)
        .map((r) => `${r.id} (${r.city || 'no city'})`)
        .join(', ')}`,
      'AMBIGUOUS',
    );
  }
  throw toolError('Listing not found.', 'NOT_FOUND');
}

async function listDirectoryListings(ctx, input) {
  const bundle = await loadBundle(ctx);
  const published =
    input.published === true ? true : input.published === false ? false : undefined;
  const q = String(input.query || '').trim().toLowerCase();
  let rows = directoryStore.listListings(bundle, { published, light: true }).filter((r) => matchesQuery(r, q));
  const total = rows.length;
  const limit = input.limit == null ? 50 : input.limit;
  rows = rows.slice(0, limit);
  return {
    total,
    returned: rows.length,
    listings: rows.map(listingPayload),
    page: '/directory',
  };
}

async function getDirectoryListing(ctx, input) {
  const bundle = await loadBundle(ctx);
  const row = findListing(bundle, input);
  const full = directoryStore.listListings(bundle).find((r) => r && r.id === row.id) || row;
  return { listing: listingPayload(full) };
}

const PATCH_KEYS = {
  category: 'category',
  city: 'city',
  state: 'state',
  address: 'address',
  postal_code: 'postalCode',
  phone: 'phone',
  website: 'website',
  description: 'description',
  blurb: 'blurb',
  image_url: 'imageUrl',
  review_summary: 'reviewSummary',
  review_sentiment: 'reviewSentiment',
  license_number: 'licenseNumber',
  license_label: 'licenseLabel',
  member_id: 'memberId',
};

async function updateDirectoryListing(ctx, input) {
  const wid = workspaceId(ctx);
  const bundle = await directoryStore.load(wid);
  const hasId = Boolean(String(input.listing_id || '').trim());
  const hasCurrentName = Boolean(String(input.current_name || '').trim());
  const hasSlug = Boolean(String(input.slug || '').trim());
  const lookup = {
    listing_id: input.listing_id,
    name: hasCurrentName ? input.current_name : !hasId && !hasSlug ? input.name : undefined,
    slug: hasId || hasCurrentName ? undefined : input.slug,
  };
  const current = findListing(bundle, lookup);
  const patch = {};
  if ((hasId || hasCurrentName || hasSlug) && String(input.name || '').trim() && input.name !== current.name) {
    patch.name = input.name;
  }
  if ((hasId || hasCurrentName) && input.slug != null) patch.slug = input.slug;
  for (const [from, to] of Object.entries(PATCH_KEYS)) {
    if (Object.prototype.hasOwnProperty.call(input, from) && input[from] !== undefined) {
      patch[to] = input[from];
    }
  }
  if (input.rating !== undefined) patch.rating = input.rating;
  if (input.review_count !== undefined) patch.reviewCount = input.review_count;
  if (input.review_snippets !== undefined) patch.reviewSnippets = input.review_snippets;
  if (input.published !== undefined) patch.published = input.published === true;
  if (!Object.keys(patch).length) {
    throw toolError('Pass at least one field to change.', 'INVALID_ARGUMENTS');
  }
  const saved = await directoryStore.updateListing(wid, current.id, patch);
  return { updated: true, listing: listingPayload(saved) };
}

async function addLeadsToDirectory(ctx, input) {
  const wid = workspaceId(ctx);
  const keys = [
    ...new Set(
      [...(Array.isArray(input.lead_ids) ? input.lead_ids : []), input.lead_id]
        .map((k) => String(k || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!keys.length) throw toolError('Pass lead_id or lead_ids.', 'INVALID_ARGUMENTS');
  const opts = {};
  if (input.published !== undefined) opts.published = input.published === true;
  const result = await directoryStore.upsertManyFromLeads(wid, keys, opts);
  return {
    added: result.added,
    refreshed: result.refreshed,
    failed: result.failed,
    omitted: result.omitted || 0,
    listings: (result.listings || []).map(listingPayload),
    errors: result.errors || [],
    page: '/directory',
  };
}

async function refreshDirectoryListing(ctx, input) {
  const wid = workspaceId(ctx);
  const bundle = await directoryStore.load(wid);
  const current = findListing(bundle, input);
  if (!current.leadKey) {
    throw toolError('This listing is not linked to a pipeline lead, so it cannot be refreshed from one.', 'INVALID');
  }
  const opts = {
    published: input.published === undefined ? current.published : input.published === true,
    slug: current.slug,
    blurb: current.blurb,
  };
  const row = await directoryStore.upsertFromLead(wid, current.leadKey, opts);
  return { refreshed: true, listing: listingPayload(row) };
}

const identifier = {
  listing_id: z.string().optional().describe('Directory listing id.'),
  slug: z.string().optional().describe('Public slug, e.g. acme-chimney-sweep.'),
  name: z.string().optional().describe('Exact business name. Use listing_id when more than one listing shares it.'),
};

const DIRECTORY_TOOLS = [
  {
    name: 'list_directory_listings',
    description:
      'List businesses on this workspace public Directory (the /directory page), not lead folders. Filter by name, city, or published state. Use published:false for drafts/unpublished (hidden from the public feed after Unpublish). Use before editing so you have listing_id.',
    schema: z.object({
      query: z.string().optional().describe('Match name, city, category, phone, or slug.'),
      published: z
        .boolean()
        .optional()
        .describe('true = live/published only. false = drafts and unpublished only. Omit for both.'),
      limit: z.number().int().min(1).max(100).optional().describe('Max rows (default 50).'),
    }),
    run: listDirectoryListings,
  },
  {
    name: 'get_directory_listing',
    description:
      'Get one Directory listing by listing_id, slug, or exact name, including description, reviews, and publish state.',
    schema: z.object(identifier),
    run: getDirectoryListing,
  },
  {
    name: 'update_directory_listing',
    description:
      'Change a Directory listing the public directory shows. Only fields you pass are changed. Find the listing with listing_id, slug, or current_name. Pass name to rename it (with listing_id, slug, or current_name). This updates the directory row, not the pipeline lead.',
    schema: z.object({
      listing_id: z.string().optional().describe('Directory listing id.'),
      slug: z
        .string()
        .optional()
        .describe(
          'Selects the listing when listing_id and current_name are omitted. With listing_id or current_name, this sets a new public slug.',
        ),
      current_name: z
        .string()
        .optional()
        .describe('Current exact business name, used to find the listing when you do not have listing_id.'),
      name: z
        .string()
        .optional()
        .describe(
          'New business name. With listing_id, slug, or current_name this renames the listing. Alone, it selects the listing and does not rename it.',
        ),
      category: z.string().optional().describe('Trade or category shown on the public listing. Empty string clears it.'),
      city: z.string().optional(),
      state: z.string().optional(),
      address: z.string().optional(),
      postal_code: z.string().optional(),
      phone: z.string().optional(),
      website: z.string().optional(),
      description: z.string().optional().describe('Long public description.'),
      blurb: z.string().optional().describe('Short public blurb.'),
      image_url: z.string().optional(),
      rating: z.number().min(0).max(5).nullable().optional(),
      review_count: z.number().int().min(0).nullable().optional(),
      review_summary: z.string().optional(),
      review_sentiment: z.string().optional().describe('positive, mostly_positive, mixed, needs_attention, or negative.'),
      review_snippets: z.array(z.string()).max(5).optional(),
      license_number: z.string().optional(),
      license_label: z.string().optional(),
      member_id: z.string().optional().describe('Reviews-app member id to link. Empty string clears the link.'),
      published: z.boolean().optional().describe('true shows the listing on the public directory. false hides it.'),
    }),
    run: updateDirectoryListing,
  },
  {
    name: 'add_leads_to_directory',
    description:
      'Add pipeline leads to the public Directory, or refresh an existing listing for that lead. New listings are published unless published is false. Same business already listed is updated in place.',
    schema: z.object({
      lead_id: z.string().optional().describe('One lead key.'),
      lead_ids: z.array(z.string()).max(200).optional().describe('Lead keys, up to 200.'),
      published: z.boolean().optional().describe('Publish the new or refreshed listings. Default true for new listings.'),
    }),
    run: addLeadsToDirectory,
  },
  {
    name: 'refresh_directory_listing',
    description:
      'Rebuild a Directory listing from its linked pipeline lead (name, phone, website, reviews, category). Keeps the current slug, blurb, and publish state unless you pass published.',
    schema: z.object({
      ...identifier,
      published: z.boolean().optional(),
    }),
    run: refreshDirectoryListing,
  },
];

async function syncDirectoryListingsToGhl(ctx, input) {
  const wid = workspaceId(ctx);
  let listingIds = [
    ...new Set(
      [...(Array.isArray(input.listing_ids) ? input.listing_ids : []), input.listing_id]
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!listingIds.length && (input.slug || input.name || input.listing_id)) {
    const bundle = await directoryStore.load(wid);
    listingIds = [findListing(bundle, input).id];
  }
  if (!listingIds.length && input.all === true) {
    const bundle = await directoryStore.load(wid);
    listingIds = directoryStore
      .listListings(bundle, { light: true })
      .map((r) => r.id)
      .slice(0, directoryGhlSync.SYNC_MAX);
  }
  if (!listingIds.length) {
    throw toolError('Pass listing_id, listing_ids, slug, name, or all: true.', 'INVALID_ARGUMENTS');
  }
  const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
  try {
    const result = await directoryGhlSync.syncListingsToGhl(wid, { listingIds, integrationEnv });
    return {
      synced: result.synced,
      failed: result.failed,
      results: result.results,
      errors: result.errors,
      page: '/directory',
    };
  } catch (e) {
    throw toolError(e.message || 'GHL sync failed', e.code || 'DIRECTORY_ERROR');
  }
}

const DIRECTORY_TOOLS_SYNC = {
  name: 'sync_directory_listings_to_ghl',
  description:
    'Sync Directory listings to GoHighLevel. Each listing becomes one GHL contact with the listing details (name, category, address, phone, website, reviews, license, description) and every email, phone, and named contact from the listing, its pipeline lead, and the linked Reviews member. Existing GHL emails and phones are merged back onto the listing. Max 25 listings per call.',
  schema: z.object({
    listing_id: z.string().optional().describe('One Directory listing id.'),
    listing_ids: z.array(z.string()).max(25).optional().describe('Listing ids, up to 25.'),
    slug: z.string().optional().describe('Public slug when listing_id is unknown.'),
    name: z.string().optional().describe('Exact business name when listing_id is unknown.'),
    all: z.boolean().optional().describe('Sync up to 25 listings in this directory when no ids are passed.'),
  }),
  run: syncDirectoryListingsToGhl,
};

async function syncDirectoryListingsToInstantly(ctx, input) {
  const wid = workspaceId(ctx);
  let listingIds = [
    ...new Set(
      [...(Array.isArray(input.listing_ids) ? input.listing_ids : []), input.listing_id]
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!listingIds.length && (input.slug || input.name)) {
    const bundle = await directoryStore.load(wid);
    listingIds = [findListing(bundle, input).id];
  }
  const sendAll = !listingIds.length && input.all !== false;
  if (!listingIds.length && input.all === false) {
    throw toolError('Pass listing_id, listing_ids, slug, name, or all: true.', 'INVALID_ARGUMENTS');
  }
  const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
  const hasCampaign = !!(input.campaign_id || input.create_campaign || input.campaign_name);
  try {
    const result = await directoryInstantlyExport.exportListingsToInstantly(wid, {
      listingIds,
      all: sendAll,
      listName: input.list_name || '',
      listId: input.list_id || '',
      createList: input.create_list === true || (!input.list_id && !hasCampaign && input.create_list !== false),
      campaignName: input.campaign_name || '',
      campaignId: input.campaign_id || '',
      createCampaign: input.create_campaign === true,
      integrationEnv,
    });
    return {
      list_id: result.listId,
      list_name: result.listName,
      created_list: result.createdList,
      campaign_id: result.campaignId,
      campaign_name: result.campaignName,
      created_campaign: result.createdCampaign,
      listings_considered: result.listingsConsidered,
      uploaded: result.uploaded,
      duplicated: result.duplicated,
      skipped_no_email: result.skippedNoEmail,
      skipped_incomplete: result.skippedIncomplete,
      sent: result.sent,
      page: '/directory',
    };
  } catch (e) {
    throw toolError(e.message || 'Instantly export failed', e.code || 'DIRECTORY_ERROR');
  }
}

const DIRECTORY_TOOLS_INSTANTLY = {
  name: 'sync_directory_listings_to_instantly',
  description:
    'Push Directory listings to Instantly: an existing or new campaign, an existing or new lead list (folder), or both. Instantly stores campaigns and lists separately, so both destinations run as two uploads. Campaigns require email; lists accept a person/company name. Pass all: true (or omit ids) to send every listing (up to 2000).',
  schema: z.object({
    listing_id: z.string().optional().describe('One Directory listing id.'),
    listing_ids: z.array(z.string()).max(2000).optional().describe('Listing ids to export.'),
    slug: z.string().optional().describe('Public slug when listing_id is unknown.'),
    name: z.string().optional().describe('Exact business name when listing_id is unknown.'),
    all: z
      .boolean()
      .optional()
      .describe('Send every listing in this directory when no ids are passed. Default true when nothing else is passed.'),
    list_name: z
      .string()
      .optional()
      .describe('Name for a new Instantly list/folder. Auto-named from the brand when omitted.'),
    list_id: z.string().optional().describe('Existing Instantly list id.'),
    create_list: z
      .boolean()
      .optional()
      .describe('Create a new Instantly list when list_id is omitted. Defaults true when no campaign destination is set.'),
    campaign_name: z
      .string()
      .optional()
      .describe('Name for a new Instantly campaign when create_campaign is true.'),
    campaign_id: z.string().optional().describe('Existing Instantly campaign id.'),
    create_campaign: z
      .boolean()
      .optional()
      .describe('Create a new Instantly campaign when campaign_id is omitted.'),
  }),
  run: syncDirectoryListingsToInstantly,
};

async function enrichDirectoryListingContacts(ctx, input) {
  const wid = workspaceId(ctx);
  let listingIds = [
    ...new Set(
      [...(Array.isArray(input.listing_ids) ? input.listing_ids : []), input.listing_id]
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!listingIds.length && (input.slug || input.name || input.listing_id)) {
    const bundle = await directoryStore.load(wid);
    listingIds = [findListing(bundle, input).id];
  }
  if (!listingIds.length && input.all === true) {
    const bundle = await directoryStore.load(wid);
    listingIds = directoryStore
      .listListings(bundle, { light: true })
      .map((r) => r.id)
      .slice(0, directoryContactEnrich.ENRICH_MAX);
  }
  if (!listingIds.length) {
    throw toolError('Pass listing_id, listing_ids, slug, name, or all: true.', 'INVALID_ARGUMENTS');
  }
  if (listingIds.length > directoryContactEnrich.ENRICH_MAX) {
    throw toolError(
      `Select at most ${directoryContactEnrich.ENRICH_MAX} listings per run (enrichment cost).`,
      'INVALID_ARGUMENTS',
    );
  }
  const integrationEnv = await workspaceIntegrations.getResolvedIntegrationEnv(wid);
  if (!directoryContactEnrich.enrichProvidersReady(integrationEnv)) {
    throw toolError(
      'Connect Outscraper, BetterContact, or MoltSets under Workspace → Integrations to find contacts.',
      'NOT_CONFIGURED',
    );
  }
  const bundle = await directoryStore.load(wid);
  const byId = bundle && bundle.listings && typeof bundle.listings === 'object' ? bundle.listings : {};
  const force = input.force === true;
  const results = [];
  let enriched = 0;
  let skipped = 0;
  let failed = 0;
  for (const id of listingIds) {
    const prev = byId[id];
    if (!prev) {
      failed += 1;
      results.push({ listing_id: id, ok: false, error: 'Listing not found.' });
      continue;
    }
    try {
      const result = await directoryContactEnrich.enrichOneListing(wid, prev, {
        integrationEnv,
        force,
      });
      if (result && result.listing) byId[id] = result.listing;
      if (result && result.ok && result.skipped) {
        skipped += 1;
        results.push({
          listing_id: id,
          ok: true,
          skipped: true,
          reason: result.reason || '',
          email: result.email || '',
          phone: result.phone || '',
          message: result.message || 'Skipped.',
        });
      } else if (result && result.ok) {
        enriched += 1;
        results.push({
          listing_id: id,
          ok: true,
          skipped: false,
          found: result.found || 0,
          filled: result.filled || [],
          sources: result.sources || [],
          email: result.email || '',
          phone: result.phone || '',
          contacts: result.contacts || 0,
          message: result.message || 'Enriched.',
        });
      } else {
        failed += 1;
        results.push({
          listing_id: id,
          ok: false,
          error: (result && result.error) || 'Contact enrich failed.',
        });
      }
    } catch (e) {
      failed += 1;
      results.push({
        listing_id: id,
        ok: false,
        error: (e && e.message) || 'Contact enrich failed.',
      });
    }
  }
  return {
    enriched,
    skipped,
    failed,
    results,
    page: '/directory',
  };
}

const DIRECTORY_TOOLS_ENRICH = {
  name: 'enrich_directory_listing_contacts',
  description:
    'Hunt emails (and missing domains) for Directory listings via workspace integrations (Outscraper / BetterContact / MoltSets) on each linked pipeline lead, then copy onto the listing. If website/domain is missing, Outscraper Maps finds it from business name + city/state/address first; then email hunt runs (including when a phone already exists). Skips listings that already have a real email unless force is true. Max 2000 per call.',
  schema: z.object({
    listing_id: z.string().optional().describe('One Directory listing id.'),
    listing_ids: z
      .array(z.string())
      .max(2000)
      .optional()
      .describe('Listing ids, up to 2000.'),
    slug: z.string().optional().describe('Public slug when listing_id is unknown.'),
    name: z.string().optional().describe('Exact business name when listing_id is unknown.'),
    all: z
      .boolean()
      .optional()
      .describe('Enrich up to 2000 listings in this directory when no ids are passed.'),
    force: z
      .boolean()
      .optional()
      .describe('Re-hunt even when the listing already has email/phone contacts.'),
  }),
  run: enrichDirectoryListingContacts,
};

DIRECTORY_TOOLS.push(DIRECTORY_TOOLS_SYNC, DIRECTORY_TOOLS_INSTANTLY, DIRECTORY_TOOLS_ENRICH);

const BY_NAME = Object.fromEntries(DIRECTORY_TOOLS.map((t) => [t.name, t]));
const DIRECTORY_TOOL_NAMES = DIRECTORY_TOOLS.map((t) => t.name);
const READ_ONLY_DIRECTORY_TOOLS = ['list_directory_listings', 'get_directory_listing'];
const DESTRUCTIVE_DIRECTORY_TOOLS = [
  'update_directory_listing',
  'refresh_directory_listing',
  'sync_directory_listings_to_ghl',
  'sync_directory_listings_to_instantly',
  'enrich_directory_listing_contacts',
];

async function executeDirectoryTool(ctx, name, input) {
  const tool = BY_NAME[name];
  if (!tool) throw toolError(`Unknown tool: ${name}`, 'UNKNOWN_TOOL');
  const parsed = tool.schema.safeParse(input || {});
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw toolError(`${issue.path.join('.') || 'input'}: ${issue.message}`, 'INVALID_ARGUMENTS');
  }
  return tool.run(ctx, parsed.data);
}

function openAiFunctionTools() {
  return DIRECTORY_TOOLS.map((tool) => {
    const { $schema, ...parameters } = zodToJsonSchema(tool.schema, { target: 'openApi3' });
    return { type: 'function', function: { name: tool.name, description: tool.description, parameters } };
  });
}

module.exports = {
  DIRECTORY_TOOLS,
  DIRECTORY_TOOL_NAMES,
  READ_ONLY_DIRECTORY_TOOLS,
  DESTRUCTIVE_DIRECTORY_TOOLS,
  executeDirectoryTool,
  openAiFunctionTools,
};
