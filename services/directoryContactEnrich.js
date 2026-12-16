/**
 * Hunt emails/phones/domains for Directory listings via workspace integrations
 * (Outscraper, BetterContact, MoltSets, …) on the linked pipeline lead, then
 * copy found fields onto the listing so Instantly/GHL/UI see them.
 *
 * Flow:
 * 1. If listing already has a real email → skip (unless force).
 * 2. If website/domain is missing → Outscraper Google Maps lookup from
 *    business name + city/state/address, then persist website onto the lead.
 * 3. If phone (or name) is present → contactFinder hunts emails via integrations.
 */
const dbService = require('./database');
const directoryStore = require('./directoryStore');
const contactFinder = require('./contactFinder');
const ghlClient = require('./ghlClient');
const outscraperGmbEnrich = require('./outscraperGmbEnrich');
const { resolveLeadDomain } = require('./outscraperLeadEnrich');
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

function hasPhone(value) {
  const digits = clean(value, 40).replace(/\D/g, '');
  return digits.length >= 7;
}

function hasWebsite(value) {
  const s = clean(value, 400);
  if (!s || s.toLowerCase() === 'n/a') return false;
  return /[a-z0-9]/i.test(s) && (s.includes('.') || /^https?:\/\//i.test(s));
}

/**
 * Skip only when a real email is already on the listing.
 * Phone alone must NOT skip — Find/Enrich should still hunt emails.
 */
function listingAlreadyHasContacts(listing) {
  if (!listing || typeof listing !== 'object') return false;
  if (hasEmail(listing.email)) return true;
  const contacts = Array.isArray(listing.contacts) ? listing.contacts : [];
  return contacts.some((c) => c && hasEmail(c.email));
}

function listingNeedsDomain(listing, lead) {
  if (hasWebsite(listing && listing.website)) return false;
  if (lead && resolveLeadDomain(lead)) return false;
  return true;
}

function seedLeadFromListing(lead, listing) {
  const next = { ...(lead || {}) };
  if ((!next.title || next.title === 'N/A') && clean(listing && listing.name, 200)) {
    next.title = clean(listing.name, 200);
  }
  if ((!next.phone || next.phone === 'N/A') && hasPhone(listing && listing.phone)) {
    next.phone = clean(listing.phone, 40);
  }
  if ((!next.email || next.email === 'N/A') && hasEmail(listing && listing.email)) {
    next.email = clean(listing.email, 160);
  }
  if ((!next.website || next.website === 'N/A') && hasWebsite(listing && listing.website)) {
    next.website = clean(listing.website, 400);
  }
  if ((!next.city || next.city === 'N/A') && clean(listing && listing.city, 80)) {
    next.city = clean(listing.city, 80);
  }
  if ((!next.state || next.state === 'N/A') && clean(listing && listing.state, 40)) {
    next.state = clean(listing.state, 40);
  }
  if ((!next.address || next.address === 'N/A') && clean(listing && listing.address, 240)) {
    next.address = clean(listing.address, 240);
  }
  if ((!next.postalCode || next.postalCode === 'N/A') && clean(listing && listing.postalCode, 20)) {
    next.postalCode = clean(listing.postalCode, 20);
  }
  return next;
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
  const website =
    clean((listing && listing.website) || '', 400) ||
    (hasWebsite(lead && lead.website) ? clean(lead.website, 400) : '');
  return {
    email,
    phone,
    contactName,
    contacts: merged,
    ...(website ? { website } : {}),
  };
}

function enrichProvidersReady(integrationEnv) {
  const cfg = contactFinder.finderConfigured(integrationEnv);
  return !!(cfg.moltsets || cfg.outscraper || cfg.betterContact || cfg.apify);
}

/**
 * When domain/website is missing, use Outscraper Google Maps (name + city/state/address)
 * to find the business website before email hunt.
 */
async function ensureLeadDomainForEnrich(lead, integrationEnv, opts = {}) {
  const working = lead && typeof lead === 'object' ? { ...lead } : null;
  if (!working) return { lead: working, domainFound: false, gmbUsed: false, patch: null };
  if (resolveLeadDomain(working)) {
    return { lead: working, domainFound: false, gmbUsed: false, patch: null };
  }

  const enrichGmb = opts.enrichGmb || outscraperGmbEnrich.enrichLeadFromOutscraperGmb;
  let gmb = null;
  try {
    gmb = await enrichGmb(working, integrationEnv);
  } catch (_) {
    gmb = null;
  }
  if (!gmb || !gmb.used || !gmb.patch || typeof gmb.patch !== 'object') {
    return { lead: working, domainFound: false, gmbUsed: false, patch: null };
  }

  const patch = { ...gmb.patch };
  const next = { ...working, ...patch };
  return {
    lead: next,
    domainFound: !!resolveLeadDomain(next),
    gmbUsed: true,
    patch,
  };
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
      website: row.website || '',
      contacts: Array.isArray(row.contacts) ? row.contacts.length : 0,
      message: 'Already has an email — skipped (use Enrich / force to re-hunt).',
    };
  }

  const lead = await dbService.getLead(leadKey, wid);
  if (!lead) {
    return { ok: false, skipped: true, id: row.id, leadKey, error: 'Pipeline lead not found.' };
  }

  const integrationEnv = opts.integrationEnv || {};
  const updateLead = opts.updateLead || ((key, body) => dbService.updateLead(key, body, wid));
  let workingLead = seedLeadFromListing(lead, row);
  let domainDiscovery = { domainFound: false, gmbUsed: false };

  if (listingNeedsDomain(row, workingLead)) {
    const ensured = await ensureLeadDomainForEnrich(workingLead, integrationEnv, {
      enrichGmb: opts.enrichGmb,
    });
    workingLead = ensured.lead || workingLead;
    domainDiscovery = {
      domainFound: !!ensured.domainFound,
      gmbUsed: !!ensured.gmbUsed,
    };
    if (ensured.patch && Object.keys(ensured.patch).length) {
      try {
        workingLead = (await updateLead(leadKey, ensured.patch)) || { ...workingLead, ...ensured.patch };
      } catch (_) {
        /* continue with in-memory website for the finder */
      }
    }
  }

  let finderResult;
  try {
    const find = opts.findContactsForLead || contactFinder.findContactsForLead;
    finderResult = await find(workingLead, integrationEnv);
  } catch (e) {
    const code = e && e.code ? String(e.code) : '';
    // Domain was found via Maps but email hunt failed — still copy website onto listing.
    if (domainDiscovery.domainFound && hasWebsite(workingLead.website)) {
      const listingPatch = listingContactPatchFromLead(row, workingLead);
      const updateListing =
        opts.updateListing || ((id, body) => directoryStore.updateListing(wid, id, body));
      const refreshed = await updateListing(row.id, listingPatch);
      return {
        ok: true,
        skipped: false,
        id: row.id,
        leadKey,
        filled: listingPatch.website && !hasWebsite(row.website) ? ['website'] : [],
        found: 0,
        sources: domainDiscovery.gmbUsed ? ['Outscraper Maps'] : [],
        email: (refreshed && refreshed.email) || listingPatch.email || '',
        phone: (refreshed && refreshed.phone) || listingPatch.phone || '',
        website: (refreshed && refreshed.website) || listingPatch.website || '',
        contactName: (refreshed && refreshed.contactName) || listingPatch.contactName || '',
        contacts: Array.isArray(refreshed && refreshed.contacts)
          ? refreshed.contacts.length
          : listingPatch.contacts.length,
        listing: refreshed || null,
        domainFound: true,
        message:
          'Found website via Outscraper Maps' +
          (code === 'no_website' ? ', but could not hunt emails yet.' : `: ${(e && e.message) || 'email hunt failed'}.`),
      };
    }
    return {
      ok: false,
      skipped: code === 'no_website' || code === 'not_configured',
      id: row.id,
      leadKey,
      code: code || undefined,
      error: (e && e.message) || 'Contact hunt failed.',
      domainFound: domainDiscovery.domainFound,
    };
  }

  const buildPatch = opts.buildLeadPatchFromFinder || contactFinder.buildLeadPatchFromFinder;
  const { patch, filled } = buildPatch(workingLead, finderResult, ghlClient.isValidEmailForGhl);
  let updatedLead = workingLead;
  if (patch && Object.keys(patch).length) {
    updatedLead = (await updateLead(leadKey, patch)) || { ...workingLead, ...patch };
  }

  const listingPatch = listingContactPatchFromLead(row, updatedLead);
  const updateListing = opts.updateListing || ((id, body) => directoryStore.updateListing(wid, id, body));
  const refreshed = await updateListing(row.id, listingPatch);

  const f = (patch && patch.contactFinder) || {};
  const foundCount =
    (Number(f.people) || 0) + (Number(f.emails) || 0) + (Number(f.phones) || 0);
  const sources = Array.isArray(f.sources) ? f.sources.slice() : [];
  if (domainDiscovery.gmbUsed && !sources.includes('Outscraper Maps')) {
    sources.unshift('Outscraper Maps');
  }
  const filledFields = Array.isArray(filled) ? filled.slice() : [];
  if (domainDiscovery.domainFound && listingPatch.website && !hasWebsite(row.website)) {
    if (!filledFields.includes('website')) filledFields.push('website');
  }

  return {
    ok: true,
    skipped: false,
    id: row.id,
    leadKey,
    filled: filledFields,
    found: foundCount,
    sources,
    email: (refreshed && refreshed.email) || listingPatch.email || '',
    phone: (refreshed && refreshed.phone) || listingPatch.phone || '',
    website: (refreshed && refreshed.website) || listingPatch.website || '',
    contactName: (refreshed && refreshed.contactName) || listingPatch.contactName || '',
    contacts: Array.isArray(refreshed && refreshed.contacts)
      ? refreshed.contacts.length
      : listingPatch.contacts.length,
    listing: refreshed || null,
    domainFound: domainDiscovery.domainFound,
    message:
      foundCount > 0 || domainDiscovery.domainFound
        ? `Found contacts` +
          (domainDiscovery.domainFound ? ' / domain' : '') +
          (sources.length ? ` via ${sources.join(' + ')}` : '') +
          '.'
        : 'Hunt finished — no new emails/phones found.',
  };
}

module.exports = {
  ENRICH_MAX,
  ENRICH_GAP_MS,
  enrichProvidersReady,
  listingAlreadyHasContacts,
  listingNeedsDomain,
  listingContactPatchFromLead,
  seedLeadFromListing,
  ensureLeadDomainForEnrich,
  enrichOneListing,
};
