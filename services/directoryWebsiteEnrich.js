/**
 * Queue Directory listings for Chrome-extension website contact scrape.
 * Reuses the Pipeline website-enrich queue (linked lead keys) so the extension
 * can open ~8 sites at a time, scrape Contact/About/Team pages, and PATCH leads.
 * After lead patches, call fillListingContactsFromLead to copy onto listings.
 */
const dbService = require('./database');
const directoryStore = require('./directoryStore');
const websiteEnrichQueue = require('./websiteEnrichQueue');
const { listingContactPatchFromLead } = require('./directoryContactEnrich');

const WEBSITE_ENRICH_MAX = websiteEnrichQueue.MAX_QUEUE_KEYS;

function clean(v, max = 500) {
  return directoryStore.clean(v, max);
}

function listingWebsite(listing) {
  return websiteEnrichQueue.normalizeWebsiteUrl(
    (listing && (listing.website || listing.websiteUrl || listing.url)) || '',
  );
}

/**
 * Ensure the linked lead has a usable website (prefer listing site) so the
 * Chrome queue includes it, then return the lead key if enrich is still needed.
 */
async function prepareListingForWebsiteEnrich(workspaceId, listing, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const row = listing && typeof listing === 'object' ? listing : null;
  if (!row || !row.id) {
    return { ok: false, skipped: true, error: 'Listing not found.' };
  }
  const leadKey = clean(row.leadKey, 200);
  if (!leadKey) {
    return {
      ok: false,
      skipped: true,
      id: row.id,
      error: 'No linked pipeline lead — add from Pipeline first.',
    };
  }
  const site = listingWebsite(row);
  if (!site) {
    return {
      ok: false,
      skipped: true,
      id: row.id,
      leadKey,
      error: 'Listing has no website URL to scrape.',
    };
  }

  let lead = await dbService.getLead(leadKey, wid);
  if (!lead) {
    return {
      ok: false,
      skipped: true,
      id: row.id,
      leadKey,
      error: 'Pipeline lead not found.',
    };
  }

  if (!websiteEnrichQueue.pickLeadWebsite(lead)) {
    const updateLead = opts.updateLead || ((key, body) => dbService.updateLead(key, body, wid));
    lead = (await updateLead(leadKey, { website: site })) || { ...lead, website: site };
  }

  const force = opts.force === true;
  if (!force && !websiteEnrichQueue.leadNeedsWebsiteEnrich(lead)) {
    return {
      ok: true,
      skipped: true,
      id: row.id,
      leadKey,
      reason: 'already_complete',
      message: 'Lead already has contact/social fields filled.',
    };
  }

  // Force: still queue even when contacts look complete (email re-hunt from site).
  if (force && !websiteEnrichQueue.pickLeadWebsite(lead)) {
    return {
      ok: false,
      skipped: true,
      id: row.id,
      leadKey,
      error: 'No website on lead after sync.',
    };
  }

  return {
    ok: true,
    skipped: false,
    id: row.id,
    leadKey: lead.key || leadKey,
    website: websiteEnrichQueue.pickLeadWebsite(lead) || site,
  };
}

/**
 * Build and persist a website-enrich queue from Directory listing ids.
 */
async function queueListingsForWebsiteEnrich(workspaceId, listingIds, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const ids = [
    ...new Set(
      (Array.isArray(listingIds) ? listingIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!ids.length) {
    const err = new Error('Select at least one listing.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (ids.length > WEBSITE_ENRICH_MAX) {
    const err = new Error(
      `Select at most ${WEBSITE_ENRICH_MAX} listings per Chrome website scrape (opens tabs in your browser).`,
    );
    err.code = 'BAD_REQUEST';
    err.max = WEBSITE_ENRICH_MAX;
    throw err;
  }

  const bundle = await directoryStore.load(wid);
  const leadKeys = [];
  const results = [];
  let skippedNoLead = 0;
  let skippedNoWebsite = 0;
  let skippedComplete = 0;

  for (const id of ids) {
    const listing = bundle.listings && bundle.listings[id];
    if (!listing) {
      results.push({ id, ok: false, skipped: true, error: 'Listing not found.' });
      continue;
    }
    const prepared = await prepareListingForWebsiteEnrich(wid, listing, opts);
    results.push(prepared);
    if (prepared.skipped) {
      if (prepared.error && /no linked pipeline lead/i.test(prepared.error)) skippedNoLead += 1;
      else if (prepared.error && /no website/i.test(prepared.error)) skippedNoWebsite += 1;
      else if (prepared.reason === 'already_complete') skippedComplete += 1;
      continue;
    }
    if (prepared.leadKey) leadKeys.push(prepared.leadKey);
  }

  const uniqueKeys = [...new Set(leadKeys.map((k) => String(k).trim()).filter(Boolean))];
  if (!uniqueKeys.length) {
    return {
      queued: 0,
      totalSelected: ids.length,
      skippedNoLead,
      skippedNoWebsite,
      skippedComplete,
      empty: true,
      max: WEBSITE_ENRICH_MAX,
      results,
      message:
        skippedNoWebsite === ids.length
          ? 'Selected listings have no website URL to scrape.'
          : skippedNoLead === ids.length
            ? 'Selected listings need a linked pipeline lead before website scrape.'
            : skippedComplete
              ? 'Selected listings already have contact fields filled (use force to re-scrape).'
              : 'Nothing to queue for website scrape.',
    };
  }

  await websiteEnrichQueue.saveWebsiteEnrichQueue(dbService, wid, uniqueKeys, {
    force: opts.force === true,
  });

  return {
    queued: uniqueKeys.length,
    totalSelected: ids.length,
    skippedNoLead,
    skippedNoWebsite,
    skippedComplete,
    empty: false,
    max: WEBSITE_ENRICH_MAX,
    leadKeys: uniqueKeys,
    results,
    message: `Queued ${uniqueKeys.length} site${uniqueKeys.length === 1 ? '' : 's'} for Chrome scrape.`,
    hint:
      'AdHello Chrome extension opens their websites automatically (~8 at a time) and checks Contact/About/Team pages. Reload the unpacked extension (v1.9.18+) if nothing starts — or open extension → Bulk → Process website queue.',
  };
}

/**
 * Copy fill-missing contacts from a pipeline lead onto its Directory listing.
 */
async function fillListingContactsFromLead(workspaceId, leadKey, lead) {
  const wid = String(workspaceId || '').trim();
  const key = clean(leadKey, 200);
  if (!wid || !key || !lead) return null;
  const bundle = await directoryStore.load(wid);
  const listing = Object.values(bundle.listings || {}).find(
    (row) => row && String(row.leadKey || '') === key,
  );
  if (!listing || !listing.id) return null;
  const patch = listingContactPatchFromLead(listing, lead);
  const before = {
    email: clean(listing.email, 160),
    phone: clean(listing.phone, 40),
    contactName: clean(listing.contactName, 120),
    contactsLen: Array.isArray(listing.contacts) ? listing.contacts.length : 0,
  };
  const after = {
    email: clean(patch.email, 160),
    phone: clean(patch.phone, 40),
    contactName: clean(patch.contactName, 120),
    contactsLen: Array.isArray(patch.contacts) ? patch.contacts.length : 0,
  };
  if (
    before.email === after.email &&
    before.phone === after.phone &&
    before.contactName === after.contactName &&
    before.contactsLen === after.contactsLen
  ) {
    return listing;
  }
  return directoryStore.updateListing(wid, listing.id, patch);
}

module.exports = {
  WEBSITE_ENRICH_MAX,
  listingWebsite,
  prepareListingForWebsiteEnrich,
  queueListingsForWebsiteEnrich,
  fillListingContactsFromLead,
};
