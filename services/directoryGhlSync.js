/**
 * Sync Directory listings into GoHighLevel contacts.
 * One GHL contact per listing. Listing fields, the linked pipeline lead's
 * emails / phones / people, and the Reviews member contact all go on that contact.
 * Contacts already on GHL are merged back onto the listing so the directory
 * keeps the full contact set after the sync.
 */
const dbService = require('./database');
const directoryStore = require('./directoryStore');
const directoryMemberLink = require('./directoryMemberLink');
const workspaceIntegrations = require('./workspaceIntegrations');
const ghlClient = require('./ghlClient');
const { pushLeadContactDetails, buildPeopleLines } = require('./ghlContactDetails');
const { findFieldInList } = require('./ghlPhoneLineFields');
const { toSyncDisplayName } = require('../utils/nameCleaner');

const SYNC_MAX = 25;

const LISTING_FIELD = {
  cacheKey: 'directory_listing',
  name: 'AdHello Directory Listing',
  fieldKey: 'contact.adhello_directory_listing',
  envKey: 'GHL_DIRECTORY_LISTING_FIELD_ID',
  dataType: 'LARGE_TEXT',
  placeholder: 'Directory listing details and contacts',
  position: 14,
};

const fieldIdsByLocation = new Map();

function clean(v, max = 500) {
  return directoryStore.clean(v, max);
}

function parseContacts(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (_) {
      return [];
    }
  }
  return [];
}

function contactsFromLead(lead) {
  if (!lead || typeof lead !== 'object') return [];
  const out = [];
  const person = clean(lead.decisionMakerName || lead.contactName, 120);
  if (person || lead.email || lead.phone) {
    out.push({
      name: person,
      title: clean(lead.decisionMakerTitle || lead.contactTitle, 80),
      email: clean(lead.email, 160),
      phone: clean(lead.phone, 40),
      linkedin: '',
    });
  }
  for (const c of parseContacts(lead.contacts)) {
    if (!c || typeof c !== 'object') continue;
    out.push({
      name: clean(c.name, 120),
      title: clean(c.title || c.role, 80),
      email: clean(c.email, 160),
      phone: clean(c.phone, 40),
      linkedin: clean(c.linkedin || c.linkedIn, 240),
    });
  }
  const extra = lead.aiWebsiteAnalysis && Array.isArray(lead.aiWebsiteAnalysis.emails)
    ? lead.aiWebsiteAnalysis.emails
    : [];
  for (const email of extra) {
    out.push({ name: '', title: 'Email', email: clean(email, 160), phone: '', linkedin: '' });
  }
  return out;
}

function contactsFromMember(member) {
  if (!member || typeof member !== 'object') return [];
  const name = clean(member.contactName || member.firstName, 120);
  const email = clean(member.email, 160);
  const phone = clean(member.phone, 40);
  if (!name && !email && !phone) return [];
  return [{ name, title: 'Reviews contact', email, phone, linkedin: '' }];
}

function contactsFromGhl(contact) {
  if (!contact || typeof contact !== 'object') return [];
  const out = [];
  const person = [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim();
  const company = clean(contact.companyName || contact.name, 160);
  const name = person && person.toLowerCase() !== company.toLowerCase() ? person : person;
  if (name || contact.email || contact.phone) {
    out.push({
      name: clean(name, 120),
      title: clean(contact.title || '', 80),
      email: clean(contact.email, 160),
      phone: clean(contact.phone, 40),
      linkedin: '',
    });
  }
  for (const row of Array.isArray(contact.additionalEmails) ? contact.additionalEmails : []) {
    const email = clean(typeof row === 'string' ? row : row && row.email, 160);
    if (email) out.push({ name: '', title: 'Email', email, phone: '', linkedin: '' });
  }
  for (const row of Array.isArray(contact.additionalPhones) ? contact.additionalPhones : []) {
    const phone = clean(typeof row === 'string' ? row : row && row.phone, 40);
    if (phone) out.push({ name: '', title: 'Phone', email: '', phone, linkedin: '' });
  }
  return out;
}

function mergeContacts(...lists) {
  return directoryStore.normalizeListingContacts(lists.flat());
}

function buildListingInfoText(listing, contacts, extras = {}) {
  const lines = [];
  const add = (label, value) => {
    const text = value == null ? '' : String(value).trim();
    if (text) lines.push(`${label}: ${text}`);
  };
  add('Name', listing.name);
  add('Slug', listing.slug);
  add('Category', listing.category);
  add('Status', listing.published ? 'Published' : 'Draft');
  add('Address', listing.address);
  add('City', listing.city);
  add('State', listing.state);
  add('ZIP', listing.postalCode);
  add('Phone', listing.phone);
  add('Email', listing.email || extras.email);
  add('Contact', listing.contactName || extras.contactName);
  add('Website', listing.website);
  if (listing.rating != null && listing.rating !== '') add('Rating', listing.rating);
  if (listing.reviewCount != null && listing.reviewCount !== '') add('Reviews', listing.reviewCount);
  add('Sentiment', listing.reviewSentiment);
  add(
    'License',
    listing.licenseNumber
      ? `${listing.licenseLabel || 'License'} ${listing.licenseNumber}`.trim()
      : '',
  );
  add('Blurb', listing.blurb);
  add('Description', listing.description);
  add('Review summary', listing.reviewSummary);
  const snippets = Array.isArray(listing.reviewSnippets) ? listing.reviewSnippets.filter(Boolean) : [];
  if (snippets.length) {
    lines.push('Review quotes:');
    snippets.forEach((s) => lines.push(`- ${s}`));
  }
  add('Image', listing.imageUrl);
  add('Pipeline lead', listing.leadKey);
  add('Reviews member', listing.memberId);
  add('Listing id', listing.id);
  if (contacts.length) {
    lines.push('Contacts:');
    contacts.forEach((c) => {
      const bits = [c.name, c.title, c.email, c.phone, c.linkedin].filter(Boolean);
      if (bits.length) lines.push(`- ${bits.join(' · ')}`);
    });
  }
  return lines.join('\n').slice(0, 5000);
}

function buildLeadLike(listing, lead, contacts) {
  const emails = [];
  const phones = [];
  const pushUnique = (list, value) => {
    const s = String(value || '').trim();
    if (!s || s.toUpperCase() === 'N/A') return;
    if (!list.some((x) => x.toLowerCase() === s.toLowerCase())) list.push(s);
  };
  pushUnique(emails, listing.email);
  pushUnique(emails, lead && lead.email);
  contacts.forEach((c) => pushUnique(emails, c.email));
  pushUnique(phones, listing.phone);
  pushUnique(phones, lead && lead.phone);
  contacts.forEach((c) => pushUnique(phones, c.phone));

  const contactName =
    clean(listing.contactName, 120) ||
    clean(contacts.find((c) => c.name) && contacts.find((c) => c.name).name, 120);

  const contactRows = contacts.map((c) => ({
    name: c.name,
    title: c.title,
    role: c.title,
    email: c.email,
    phone: c.phone,
    linkedin: c.linkedin,
  }));
  // Emails that are not already the primary still need to ride on contacts[].
  emails.slice(1).forEach((email) => {
    if (!contactRows.some((c) => String(c.email || '').toLowerCase() === email.toLowerCase())) {
      contactRows.push({ name: '', title: 'Email', role: 'Email', email, phone: '' });
    }
  });
  phones.slice(1).forEach((phone) => {
    const digits = phone.replace(/\D/g, '');
    if (!contactRows.some((c) => String(c.phone || '').replace(/\D/g, '') === digits)) {
      contactRows.push({ name: '', title: 'Phone', role: 'Phone', email: '', phone });
    }
  });

  const syncCompany = toSyncDisplayName(listing.name || '', 160) || 'Directory listing';
  const syncPerson = toSyncDisplayName(contactName || '', 120);
  return {
    title: syncPerson || syncCompany,
    companyName: syncCompany,
    email: emails[0] || '',
    phone: phones[0] || '',
    website: listing.website || '',
    address: listing.address || '',
    city: listing.city || '',
    state: listing.state || '',
    contacts: contactRows.map((c) => ({
      ...c,
      name: toSyncDisplayName(c.name || '', 120),
    })),
    decisionMakerName: syncPerson || '',
    decisionMakerTitle:
      (
        contacts.find(
          (c) =>
            String(c.name || '').trim().toLowerCase() === String(contactName || '').trim().toLowerCase(),
        ) || {}
      ).title || '',
    ghlSource: syncCompany,
    sourceLabel: syncCompany,
  };
}

async function ensureListingFieldId(integrationEnv) {
  const { locationId } = ghlClient.resolveConfig(integrationEnv);
  if (!locationId) return null;
  const cacheKey = `${locationId}:${LISTING_FIELD.cacheKey}`;
  const fromEnv = String(
    (integrationEnv && integrationEnv[LISTING_FIELD.envKey]) || process.env[LISTING_FIELD.envKey] || '',
  ).trim();
  if (fromEnv) return fromEnv;
  if (fieldIdsByLocation.has(cacheKey)) return fieldIdsByLocation.get(cacheKey);
  try {
    const fields = await ghlClient.listLocationContactCustomFields(integrationEnv);
    const existing = findFieldInList(fields, LISTING_FIELD);
    let id = existing && existing.id ? String(existing.id).trim() : '';
    if (!id) {
      const created = await ghlClient.createLocationContactCustomField(integrationEnv, LISTING_FIELD);
      id = String((created && created.id) || '').trim();
    }
    if (!id) return null;
    fieldIdsByLocation.set(cacheKey, id);
    return id;
  } catch (e) {
    console.warn('[directory ghl] listing field', e && e.message);
    return null;
  }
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

async function resolveContactId(listing, lead, leadLike, integrationEnv) {
  const known = clean(listing.ghlContactId, 80) || clean(lead && lead.ghlContactId, 80);
  if (known) {
    try {
      await ghlClient.getContact(known, integrationEnv);
      return { contactId: known, created: false };
    } catch (e) {
      if (!(e && (e.status === 404 || ghlClient.isGhlLocationAccessError(e)))) throw e;
    }
  }
  const existing = await ghlClient.searchContactByEmailOrPhone(leadLike, integrationEnv);
  if (existing && existing.id) {
    return { contactId: String(existing.id), created: false };
  }
  try {
    const created = await ghlClient.createContact(leadLike, integrationEnv);
    const id = String((created && created.id) || '').trim();
    if (!id) throw new Error('GHL did not return a contact id');
    return { contactId: id, created: true };
  } catch (createErr) {
    const meta = createErr && createErr.body && createErr.body.meta;
    const dupId = String((meta && (meta.contactId || meta.contact_id || meta.id)) || '').trim();
    const looksDup = !!(dupId || /duplicat|already exists/i.test(String(createErr.message || '')));
    if (!looksDup) throw createErr;
    let contactId = dupId;
    if (!contactId) {
      const again = await ghlClient.searchContactByEmailOrPhone(leadLike, integrationEnv);
      contactId = String((again && again.id) || '').trim();
    }
    if (!contactId) throw createErr;
    return { contactId, created: false };
  }
}

async function syncOneListing(workspaceId, listing, integrationEnv) {
  const lead = await loadLead(workspaceId, listing.leadKey);
  let member = null;
  try {
    const linked = await directoryMemberLink.resolveMemberForListing(workspaceId, listing);
    member = linked && linked.member ? linked.member : null;
  } catch (_) {
    member = null;
  }

  let contacts = mergeContacts(
    listing.contacts,
    contactsFromLead(lead),
    contactsFromMember(member),
    listing.contactName || listing.email
      ? [{ name: listing.contactName, title: '', email: listing.email, phone: listing.phone }]
      : [],
  );

  const preview = buildLeadLike(listing, lead, contacts);
  const resolved = await resolveContactId(listing, lead, preview, integrationEnv);
  const contactId = resolved.contactId;

  let remote = null;
  try {
    remote = await ghlClient.getContact(contactId, integrationEnv);
  } catch (_) {
    remote = null;
  }
  if (remote) contacts = mergeContacts(contacts, contactsFromGhl(remote));

  const leadLike = buildLeadLike(
    {
      ...listing,
      email: listing.email || (remote && remote.email) || preview.email,
      contactName:
        listing.contactName ||
        (contacts.find((c) => c.name) && contacts.find((c) => c.name).name) ||
        '',
      phone: listing.phone || (remote && remote.phone) || preview.phone,
    },
    lead,
    contacts,
  );

  // Existing GHL contacts: only fill blank fields — never overwrite CRM values.
  // New contacts get the full Directory/lead payload.
  await ghlClient.updateContact(contactId, leadLike, integrationEnv, {
    fillMissingOnly: !resolved.created,
    remoteContact: remote,
  });

  const postal = clean(listing.postalCode || (remote && remote.postalCode), 20);
  const remotePostal = clean(remote && remote.postalCode, 20);
  if (postal && !remotePostal) {
    try {
      await ghlClient.ghlRequest('PUT', `/contacts/${encodeURIComponent(contactId)}`, {
        integrationEnv,
        body: { postalCode: postal },
      });
    } catch (_) {
      /* postal code is optional on the contact */
    }
  }

  const statusTag = listing.published ? 'Directory Published' : 'Directory Draft';
  const otherStatus = listing.published ? 'Directory Draft' : 'Directory Published';
  try {
    await ghlClient.removeTagsFromContact(contactId, [otherStatus], integrationEnv);
  } catch (_) {
    /* tag may not exist yet */
  }
  try {
    await ghlClient.addTagsToContact(contactId, ['Directory', statusTag], integrationEnv);
  } catch (_) {
    /* contact fields already saved */
  }

  let contactDetails = null;
  try {
    contactDetails = await pushLeadContactDetails(contactId, leadLike, integrationEnv);
  } catch (e) {
    contactDetails = { ok: false, error: (e && e.message) || 'contact_details_failed' };
  }

  const info = buildListingInfoText(
    {
      ...listing,
      email: leadLike.email,
      contactName: listing.contactName || leadLike.decisionMakerName,
      phone: listing.phone || leadLike.phone,
    },
    contacts,
  );
  const fieldId = await ensureListingFieldId(integrationEnv);
  if (fieldId && info) {
    try {
      await ghlClient.patchContactCustomFields(contactId, [{ id: fieldId, value: info }], integrationEnv);
    } catch (e) {
      console.warn('[directory ghl] listing info', e && e.message);
    }
  }

  const email = clean(listing.email || leadLike.email, 160);
  const contactName =
    clean(listing.contactName, 120) ||
    clean(contacts.find((c) => c.name) && contacts.find((c) => c.name).name, 120);
  const phone = clean(listing.phone || leadLike.phone, 40);
  const patch = {
    email,
    contactName,
    contacts,
    phone: listing.phone || phone,
    website: listing.website || clean(remote && remote.website, 400),
    address: listing.address || clean(remote && remote.address1, 240),
    city: listing.city || clean(remote && remote.city, 80),
    state: listing.state || clean(remote && remote.state, 40),
    ghlContactId: contactId,
    ghlSyncedAt: new Date().toISOString(),
  };

  if (lead && lead.key && !clean(lead.ghlContactId, 80)) {
    try {
      await dbService.updateLead(
        lead.key,
        { ghlContactId: contactId, ghlSyncedAt: patch.ghlSyncedAt },
        workspaceId,
      );
    } catch (_) {
      /* listing sync still succeeded */
    }
  }

  return {
    listingId: listing.id,
    name: listing.name,
    contactId,
    created: resolved.created,
    contacts: contacts.length,
    emails: ghlClient.collectLeadEmailsForGhl(leadLike).length,
    phones: ghlClient.collectLeadPhonesForGhl(leadLike).length,
    people: buildPeopleLines(leadLike).length,
    contactDetails,
    patch,
  };
}

/**
 * @param {string} workspaceId
 * @param {{ listingIds?: string[], integrationEnv?: object }} opts
 */
async function syncListingsToGhl(workspaceId, opts = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const ids = [
    ...new Set(
      (Array.isArray(opts.listingIds) ? opts.listingIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!ids.length) {
    const err = new Error('Select at least one listing.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (ids.length > SYNC_MAX) {
    const err = new Error(`Select at most ${SYNC_MAX} listings per GHL sync.`);
    err.code = 'BAD_REQUEST';
    throw err;
  }

  const integrationEnv =
    opts.integrationEnv || (await workspaceIntegrations.getResolvedIntegrationEnv(wid));
  if (!ghlClient.isConfigured(integrationEnv)) {
    const err = new Error('Connect GoHighLevel in Workspace → Integrations before syncing directory listings.');
    err.code = 'GHL_NOT_CONFIGURED';
    throw err;
  }

  const bundle = await directoryStore.load(wid);
  const synced = [];
  const errors = [];
  const nextListings = { ...(bundle.listings || {}) };

  for (const id of ids) {
    const row = nextListings[id];
    if (!row) {
      errors.push({ listingId: id, error: 'Listing not found.' });
      continue;
    }
    try {
      const listing = directoryStore.normalizeListing(row, id);
      // eslint-disable-next-line no-await-in-loop
      const result = await syncOneListing(wid, listing, integrationEnv);
      nextListings[id] = directoryStore.normalizeListing({ ...listing, ...result.patch, id }, id);
      synced.push({
        listingId: result.listingId,
        name: result.name,
        contactId: result.contactId,
        created: result.created,
        contacts: result.contacts,
        emails: result.emails,
        phones: result.phones,
        people: result.people,
      });
    } catch (e) {
      errors.push({ listingId: id, name: row.name || '', error: (e && e.message) || 'Sync failed' });
    }
  }

  if (synced.length) {
    await directoryStore.save(wid, { listings: nextListings, settings: bundle.settings || {} });
  }

  return {
    synced: synced.length,
    failed: errors.length,
    results: synced,
    errors,
  };
}

module.exports = {
  SYNC_MAX,
  LISTING_FIELD,
  contactsFromLead,
  contactsFromMember,
  contactsFromGhl,
  mergeContacts,
  buildListingInfoText,
  buildLeadLike,
  syncOneListing,
  syncListingsToGhl,
};
