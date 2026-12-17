/**
 * Push Directory listings into Instantly — a campaign, a lead list (folder), or both.
 * Instantly’s bulk-add API takes campaign_id OR list_id per call, so dual destinations
 * run as two uploads. Campaigns require an email; lists accept a person/company name.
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

function defaultDestinationName(bundle, workspace, kind) {
  const brand =
    clean((bundle && bundle.settings && bundle.settings.businessName) || '', 80) ||
    clean((workspace && workspace.name) || '', 80) ||
    'Directory';
  const day = new Date().toISOString().slice(0, 10);
  const label = kind === 'campaign' ? 'Campaign' : 'Directory';
  return `${brand} — ${label} — ${day}`.slice(0, 120);
}

function defaultListName(bundle, workspace) {
  return defaultDestinationName(bundle, workspace, 'list');
}

function defaultCampaignName(bundle, workspace) {
  return defaultDestinationName(bundle, workspace, 'campaign');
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

function sumResults(parts) {
  const out = {
    uploaded: 0,
    duplicated: 0,
    skippedByInstantly: 0,
    invalidEmail: 0,
    inBlocklist: 0,
    sent: 0,
    payloadsSent: 0,
    skippedNoEmail: 0,
    skippedIncomplete: 0,
  };
  const present = (Array.isArray(parts) ? parts : []).filter(Boolean);
  for (const part of present) {
    // Dual campaign+list intentionally uploads twice — sum Instantly row counts.
    out.uploaded += Number(part.uploaded) || 0;
    out.duplicated += Number(part.duplicated) || 0;
    out.skippedByInstantly += Number(part.skippedByInstantly) || 0;
    out.invalidEmail += Number(part.invalidEmail) || 0;
    out.inBlocklist += Number(part.inBlocklist) || 0;
    out.sent += Number(part.sent) || 0;
    out.payloadsSent += Number(part.payloadsSent) || 0;
  }
  // Skip reasons come from the same listing set on each destination — take the
  // max so dual campaign+list does not double-count "388 skipped".
  if (present.length) {
    out.skippedNoEmail = Math.max(
      ...present.map((part) => Number(part.skippedNoEmail) || 0),
    );
    out.skippedIncomplete = Math.max(
      ...present.map((part) => Number(part.skippedIncomplete) || 0),
    );
  }
  return out;
}

/**
 * @param {string} workspaceId
 * @param {{
 *   listingIds?: string[],
 *   all?: boolean,
 *   listName?: string,
 *   listId?: string,
 *   createList?: boolean,
 *   campaignName?: string,
 *   campaignId?: string,
 *   createCampaign?: boolean,
 *   integrationEnv?: object,
 *   fetchImpl?: Function,
 * }} opts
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

  const ws = bundle.workspace || (await dbService.getWorkspace(wid)) || { id: wid };

  let listId = String(opts.listId || '').trim();
  let listName = String(opts.listName || '').trim();
  let createdList = null;
  const shouldCreateList = opts.createList === true && !listId;
  if (shouldCreateList) {
    listName = listName || defaultListName(bundle, ws);
    createdList = await instantlyClient.createLeadList(integrationEnv, {
      name: listName,
      hasEnrichmentTask: false,
      fetchImpl: opts.fetchImpl,
    });
    listId = createdList.id;
    listName = createdList.name || listName;
  }

  let campaignId = String(opts.campaignId || '').trim();
  let campaignName = String(opts.campaignName || '').trim();
  let createdCampaign = null;
  const shouldCreateCampaign = opts.createCampaign === true && !campaignId;
  if (shouldCreateCampaign) {
    campaignName = campaignName || defaultCampaignName(bundle, ws);
    createdCampaign = await instantlyClient.createCampaign(integrationEnv, {
      name: campaignName,
      fetchImpl: opts.fetchImpl,
    });
    campaignId = createdCampaign.id;
    campaignName = createdCampaign.name || campaignName;
  }

  if (!listId && !campaignId) {
    const err = new Error('Choose an Instantly campaign and/or list, or create a new one.');
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const leads = [];
  for (const listing of listings) {
    // eslint-disable-next-line no-await-in-loop
    leads.push(await listingToInstantlyLead(wid, listing));
  }

  // Instantly allows campaign_id OR list_id per request — dual destinations = two uploads.
  let listResult = null;
  let campaignResult = null;
  if (listId) {
    listResult = await instantlyExport.exportLeads({
      leads,
      listId,
      integrationEnv,
      fetchImpl: opts.fetchImpl,
    });
  }
  if (campaignId) {
    campaignResult = await instantlyExport.exportLeads({
      leads,
      campaignId,
      integrationEnv,
      fetchImpl: opts.fetchImpl,
    });
  }

  const finalListName = listId ? listName || (createdList && createdList.name) || listId : '';
  const finalCampaignName = campaignId
    ? campaignName || (createdCampaign && createdCampaign.name) || campaignId
    : '';
  const stampedAt = new Date().toISOString();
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
          ...(listId
            ? {
                instantlyListId: listId,
                instantlyListName: finalListName,
              }
            : {}),
          ...(campaignId
            ? {
                instantlyCampaignId: campaignId,
                instantlyCampaignName: finalCampaignName,
              }
            : {}),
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

  const totals = sumResults([listResult, campaignResult]);
  return {
    listId: listId || '',
    listName: finalListName,
    createdList: !!createdList,
    campaignId: campaignId || '',
    campaignName: finalCampaignName,
    createdCampaign: !!createdCampaign,
    listingsConsidered: listings.length,
    instantlySyncedAt: stampedAt,
    listUpload: listResult
      ? {
          uploaded: listResult.uploaded,
          duplicated: listResult.duplicated,
          skippedNoEmail: listResult.skippedNoEmail,
          skippedIncomplete: listResult.skippedIncomplete,
          sent: listResult.sent,
        }
      : null,
    campaignUpload: campaignResult
      ? {
          uploaded: campaignResult.uploaded,
          duplicated: campaignResult.duplicated,
          skippedNoEmail: campaignResult.skippedNoEmail,
          skippedIncomplete: campaignResult.skippedIncomplete,
          sent: campaignResult.sent,
        }
      : null,
    ...totals,
  };
}

module.exports = {
  EXPORT_MAX,
  defaultListName,
  defaultCampaignName,
  listingToInstantlyLead,
  exportListingsToInstantly,
  sumResults,
};
