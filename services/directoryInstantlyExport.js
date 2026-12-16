/**
 * Create an Instantly lead list (folder) and push Directory listings into it.
 * Listings map onto Instantly’s lead template; linked pipeline lead contacts
 * supply emails when the listing itself has none.
 */

const dbService = require('./database');
const directoryStore = require('./directoryStore');
const directoryMemberLink = require('./directoryMemberLink');
const workspaceIntegrations = require('./workspaceIntegrations');
const instantlyClient = require('./instantlyClient');
const instantlyExport = require('./instantlyExport');
const {
  contactsFromLead,
  contactsFromMember,
  mergeContacts,
  buildLeadLike,
} = require('./directoryGhlSync');

const EXPORT_MAX = Math.min(instantlyExport.MAX_LEADS, 2000);

function clean(v, max = 500) {
  return directoryStore.clean(v, max);
}

function defaultListName(bundle, workspace) {
  const brand =
    clean((bundle && bundle.settings && bundle.settings.businessName) || '', 80) ||
    clean((workspace && workspace.name) || '', 80) ||
    'Directory';
  const day = new Date().toISOString().slice(0, 10);
  return `${brand} — Directory — ${day}`.slice(0, 120);
}

async function loadLead(workspaceId, leadKey) {
  const key = clean(leadKey, 200);
  if (!key) return null;
  try {
    return await dbService.getLead(key, workspaceId);
  } catch (_) {
    return null;
  }
}

async function listingToInstantlyLead(workspaceId, listing) {
  const lead = await loadLead(workspaceId, listing && listing.leadKey);
  let member = null;
  try {
    const linked = await directoryMemberLink.resolveMemberForListing(workspaceId, listing);
    member = linked && linked.member ? linked.member : null;
  } catch (_) {
    member = null;
  }
  const contacts = mergeContacts(
    Array.isArray(listing && listing.contacts) ? listing.contacts : [],
    contactsFromLead(lead),
    contactsFromMember(member),
  );
  const like = buildLeadLike(listing, lead, contacts);
  return {
    key: clean((listing && (listing.leadKey || listing.id)) || '', 200) || `dir:${listing && listing.id}`,
    title: like.companyName || like.title || (listing && listing.name) || 'Directory listing',
    companyName: like.companyName || '',
    email: like.email || '',
    phone: like.phone || '',
    website: like.website || '',
    address: like.address || '',
    city: like.city || '',
    state: like.state || '',
    zip: clean((listing && listing.postalCode) || '', 20),
    contacts: like.contacts || [],
    decisionMakerName: like.decisionMakerName || '',
    decisionMakerTitle: like.decisionMakerTitle || '',
    personalization: clean(
      [
        listing && listing.category ? `Category: ${listing.category}` : '',
        listing && listing.blurb ? listing.blurb : '',
      ]
        .filter(Boolean)
        .join(' — '),
      500,
    ),
  };
}

/**
 * @param {string} workspaceId
 * @param {{ listingIds?: string[], all?: boolean, listName?: string, listId?: string, createList?: boolean, integrationEnv?: object, fetchImpl?: Function }} opts
 */
async function exportListingsToInstantly(workspaceId, opts = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const integrationEnv =
    opts.integrationEnv || (await workspaceIntegrations.getResolvedIntegrationEnv(wid));
  if (!instantlyClient.isConfigured(integrationEnv)) {
    const err = new Error(
      'Instantly is not connected. Add an API key under Workspace → Integrations.',
    );
    err.code = 'INSTANTLY_NOT_CONFIGURED';
    throw err;
  }

  const bundle = await directoryStore.load(wid);
  const byId = (bundle && bundle.listings) || {};
  let ids = [
    ...new Set(
      (Array.isArray(opts.listingIds) ? opts.listingIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (opts.all) {
    ids = Object.keys(byId);
  }
  if (!ids.length) {
    const err = new Error('Select at least one listing, or choose Send all to Instantly.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (ids.length > EXPORT_MAX) {
    const err = new Error(`Instantly export supports at most ${EXPORT_MAX} listings per run.`);
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const listings = ids.map((id) => byId[id]).filter(Boolean);
  if (!listings.length) {
    const err = new Error('Those listings were not found in this directory.');
    err.code = 'NOT_FOUND';
    throw err;
  }

  let listId = String(opts.listId || '').trim();
  let listName = String(opts.listName || '').trim();
  let createdList = null;
  const shouldCreate = opts.createList !== false && !listId;
  if (shouldCreate) {
    const ws = bundle.workspace || (await dbService.getWorkspace(wid)) || { id: wid };
    listName = listName || defaultListName(bundle, ws);
    createdList = await instantlyClient.createLeadList(integrationEnv, {
      name: listName,
      hasEnrichmentTask: false,
      fetchImpl: opts.fetchImpl,
    });
    listId = createdList.id;
    listName = createdList.name || listName;
  }
  if (!listId) {
    const err = new Error('Choose an Instantly list or create a new one.');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const leads = [];
  for (const listing of listings) {
    // eslint-disable-next-line no-await-in-loop
    leads.push(await listingToInstantlyLead(wid, listing));
  }

  const result = await instantlyExport.exportLeads({
    leads,
    listId,
    integrationEnv,
    fetchImpl: opts.fetchImpl,
  });

  const finalListName = listName || (createdList && createdList.name) || listId;
  const stampedAt = new Date().toISOString();
  // One load/save so the Directory can show live “In Instantly” / sending status.
  try {
    const stampBundle = await directoryStore.load(wid);
    const nextListings = { ...(stampBundle.listings || {}) };
    let stamped = 0;
    for (const listing of listings) {
      const id = listing && listing.id;
      const prev = id ? nextListings[id] : null;
      if (!prev) continue;
      nextListings[id] = directoryStore.normalizeListing(
        {
          ...prev,
          id,
          instantlyListId: listId,
          instantlyListName: finalListName,
          instantlySyncedAt: stampedAt,
          updatedAt: stampedAt,
        },
        id,
      );
      stamped += 1;
    }
    if (stamped) {
      await directoryStore.save(wid, {
        listings: nextListings,
        settings: stampBundle.settings || {},
      });
    }
  } catch (_) {
    /* export already landed; directory stamp is optional */
  }

  return {
    listId,
    listName: finalListName,
    createdList: !!createdList,
    listingsConsidered: listings.length,
    instantlySyncedAt: stampedAt,
    ...result,
  };
}

module.exports = {
  EXPORT_MAX,
  defaultListName,
  listingToInstantlyLead,
  exportListingsToInstantly,
};
