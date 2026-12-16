/**
 * Hunt emails/phones for Directory listings via the linked pipeline lead,
 * then copy found contacts onto the listing so Instantly/GHL/UI see them.
 */
const dbService = require('./database');
const directoryStore = require('./directoryStore');
const contactFinder = require('./contactFinder');
const ghlClient = require('./ghlClient');
const { contactsFromLead, mergeContacts } = require('./directoryGhlSync');

/** Cap matches Instantly-style bulk runs — one job can cover a full Directory. */
const ENRICH_MAX = Math.min(
  2000,
  Math.max(1, parseInt(process.env.DIRECTORY_ENRICH_CONTACTS_MAX || '2000', 10) || 2000),
);
const ENRICH_GAP_MS = Math.min(
  5000,
  Math.max(100, parseInt(process.env.DIRECTORY_ENRICH_CONTACTS_GAP_MS || '500', 10) || 500),
);

function clean(v, max = 500) {
  return directoryStore.clean(v, max);
}

function hasEmail(value) {
  const email = clean(value, 160).toLowerCase();
  return !!(email && email.includes('@') && email !== 'n/a');
}

function listingAlreadyHasContacts(listing) {
  if (!listing || typeof listing !== 'object') return false;
  if (hasEmail(listing.email)) return true;
  const contacts = Array.isArray(listing.contacts) ? listing.contacts : [];
  return contacts.some((c) => c && (hasEmail(c.email) || clean(c.phone, 40)));
}

function listingContactPatchFromLead(listing, lead) {
  const fromLead = contactsFromLead(lead);
  const merged = mergeContacts(
    Array.isArray(listing && listing.contacts) ? listing.contacts : [],
    fromLead,
  );
  const email =
    clean((listing && listing.email) || '', 160) ||
    clean((lead && lead.email) || '', 160) ||
    clean((merged.find((c) => hasEmail(c.email)) || {}).email, 160);
  const phone =
    clean((listing && listing.phone) || '', 40) ||
    clean((lead && lead.phone) || '', 40) ||
    clean((merged.find((c) => clean(c.phone, 40)) || {}).phone, 40);
  const contactName =
    clean((listing && listing.contactName) || '', 120) ||
    clean((lead && (lead.decisionMakerName || lead.contactName)) || '', 120) ||
    clean((merged.find((c) => clean(c.name, 120)) || {}).name, 120);
  return {
    email,
    phone,
    contactName,
    contacts: merged,
  };
}

function enrichProvidersReady(integrationEnv) {
  const cfg = contactFinder.finderConfigured(integrationEnv);
  return !!(cfg.moltsets || cfg.outscraper || cfg.betterContact || cfg.apify);
}

/**
 * Enrich one Directory listing's linked lead, then refresh listing contact fields.
 * @returns {Promise<object>}
 */
async function enrichOneListing(workspaceId, listing, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const row = listing && typeof listing === 'object' ? listing : null;
  if (!row || !row.id) {
    return { ok: false, skipped: true, error: 'Listing not found.' };
  }
  const leadKey = clean(row.leadKey, 200);
  if (!leadKey) {
    return { ok: false, skipped: true, id: row.id, error: 'No linked pipeline lead.' };
  }

  const force = opts.force === true;
  if (!force && listingAlreadyHasContacts(row)) {
    return {
      ok: true,
      skipped: true,
      id: row.id,
      leadKey,
      reason: 'already_has_contacts',
      email: row.email || '',
      phone: row.phone || '',
      contacts: Array.isArray(row.contacts) ? row.contacts.length : 0,
      message: 'Already has email/phone contacts — skipped (use force to re-hunt).',
    };
  }

  const lead = await dbService.getLead(leadKey, wid);
  if (!lead) {
    return { ok: false, skipped: true, id: row.id, leadKey, error: 'Pipeline lead not found.' };
  }

  const integrationEnv = opts.integrationEnv || {};
  let finderResult;
  try {
    const find = opts.findContactsForLead || contactFinder.findContactsForLead;
    finderResult = await find(lead, integrationEnv);
  } catch (e) {
    const code = e && e.code ? String(e.code) : '';
    return {
      ok: false,
      skipped: code === 'no_website' || code === 'not_configured',
      id: row.id,
      leadKey,
      code: code || undefined,
      error: (e && e.message) || 'Contact hunt failed.',
    };
  }

  const buildPatch = opts.buildLeadPatchFromFinder || contactFinder.buildLeadPatchFromFinder;
  const { patch, filled } = buildPatch(lead, finderResult, ghlClient.isValidEmailForGhl);
  let updatedLead = lead;
  if (patch && Object.keys(patch).length) {
    const updateLead = opts.updateLead || ((key, body) => dbService.updateLead(key, body, wid));
    updatedLead = (await updateLead(leadKey, patch)) || { ...lead, ...patch };
  }

  const listingPatch = listingContactPatchFromLead(row, updatedLead);
  const updateListing = opts.updateListing || ((id, body) => directoryStore.updateListing(wid, id, body));
  const refreshed = await updateListing(row.id, listingPatch);

  const f = (patch && patch.contactFinder) || {};
  const foundCount =
    (Number(f.people) || 0) + (Number(f.emails) || 0) + (Number(f.phones) || 0);
  return {
    ok: true,
    skipped: false,
    id: row.id,
    leadKey,
    filled: Array.isArray(filled) ? filled : [],
    found: foundCount,
    sources: Array.isArray(f.sources) ? f.sources : [],
    email: (refreshed && refreshed.email) || listingPatch.email || '',
    phone: (refreshed && refreshed.phone) || listingPatch.phone || '',
    contactName: (refreshed && refreshed.contactName) || listingPatch.contactName || '',
    contacts: Array.isArray(refreshed && refreshed.contacts)
      ? refreshed.contacts.length
      : listingPatch.contacts.length,
    listing: refreshed || null,
    message:
      foundCount > 0
        ? `Found contacts` + (f.sources && f.sources.length ? ` via ${f.sources.join(' + ')}` : '') + '.'
        : 'Hunt finished — no new emails/phones found.',
  };
}

module.exports = {
  ENRICH_MAX,
  ENRICH_GAP_MS,
  enrichProvidersReady,
  listingAlreadyHasContacts,
  listingContactPatchFromLead,
  enrichOneListing,
};
