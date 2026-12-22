/**
 * Map workspace leads onto Instantly's lead template and send them in chunks of 1000.
 * Template fields: email, first_name, last_name, job_title, company_name,
 * personalization, phone, website. Location and LinkedIn are the two predefined
 * variables the API stores as custom variables. Campaigns require an email.
 * Lists accept an email or a person name.
 */

const instantlyClient = require('./instantlyClient');
const { toSyncDisplayName, isAllCapsName } = require('../utils/nameCleaner');

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_LEADS = 10000;
const FILL_MISSING_BUDGET_MS = 8000;

function clean(value, max = 180) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  if (!s || /^n\/?a$/i.test(s)) return '';
  return s.slice(0, max);
}

function normalizeEmail(value) {
  const email = clean(value, 180).toLowerCase();
  return EMAIL_RE.test(email) ? email : '';
}

function splitName(name) {
  const parts = clean(name, 120).split(' ').filter(Boolean);
  if (!parts.length) return { first_name: '', last_name: '' };
  if (parts.length === 1) return { first_name: parts[0], last_name: '' };
  return { first_name: parts[0], last_name: parts.slice(1).join(' ') };
}

function personName(lead, contact) {
  const fromContact = contact && (contact.name || contact.fullName);
  return clean(
    fromContact ||
      (lead && (lead.contactName || lead.ownerName || lead.decisionMakerName || lead.principal)) ||
      '',
    120,
  );
}

function companyName(lead) {
  return clean((lead && (lead.title || lead.businessName || lead.name)) || '', 160);
}

function websiteOf(lead) {
  const raw = clean(lead && lead.website, 240);
  if (!raw || !raw.includes('.')) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  return `https://${raw}`;
}

function instantlyPhone(raw) {
  const cleaned = clean(raw, 40);
  if (!cleaned) return '';
  const digits = cleaned.replace(/\D/g, '');
  if (cleaned.startsWith('+')) return digits ? `+${digits}` : '';
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return cleaned;
}

function phoneOf(lead, contact) {
  return instantlyPhone((contact && contact.phone) || (lead && lead.phone) || '');
}

function locationOf(lead) {
  const city = clean(lead && lead.city, 80);
  const state = clean(lead && lead.state, 40);
  const zip = clean((lead && (lead.zip || lead.postalCode)) || '', 20);
  const place = [city, state].filter(Boolean).join(', ');
  return [place, zip].filter(Boolean).join(' ');
}

function linkedinOf(lead, contact) {
  const raw = clean((contact && (contact.linkedin || contact.linkedinUrl)) || (lead && lead.linkedin), 240);
  if (!raw || !/linkedin\.com/i.test(raw)) return '';
  return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
}

function jobTitleOf(lead, contact) {
  const role = clean(
    (contact && (contact.jobTitle || contact.title || contact.role)) ||
      (lead && (lead.decisionMakerTitle || lead.contactTitle || lead.jobTitle)) ||
      '',
    80,
  );
  if (!role || /^(email|owner email|contact)$/i.test(role)) return '';
  return role;
}

function personalizationOf(lead) {
  return clean((lead && (lead.personalization || lead.icebreaker)) || '', 500);
}

/** Only Instantly's predefined variables. Extra keys would be added to the campaign. */
function templateVariables(lead, contact) {
  const vars = {};
  const location = locationOf(lead);
  const linkedin = linkedinOf(lead, contact);
  if (location) vars.Location = location;
  if (linkedin) vars.LinkedIn = linkedin;
  return Object.keys(vars).length ? vars : undefined;
}

function emailSources(lead) {
  const rows = [];
  const seen = new Set();
  const add = (raw, contact) => {
    const email = normalizeEmail(raw);
    if (!email || seen.has(email)) return;
    seen.add(email);
    rows.push({ email, contact: contact || null });
  };
  add(lead && lead.email, null);
  const lists = [lead && lead.contacts, lead && lead.emailContacts, lead && lead.people];
  lists.forEach((list) => {
    if (!Array.isArray(list)) return;
    list.forEach((contact) => add(contact && (contact.email || contact.emailAddress), contact));
  });
  return rows;
}

function payloadFrom(lead, { email, contact, requireEmail }) {
  const name = splitName(personName(lead, contact));
  const company = companyName(lead);
  if (!email && requireEmail) return null;
  if (!email && !name.first_name && !name.last_name && !company) return null;
  const phone = phoneOf(lead, contact);
  const syncFirst = toSyncDisplayName(
    name.first_name || (!email && !name.last_name && company ? company : ''),
    80,
  );
  const syncLast = toSyncDisplayName(name.last_name || '', 120);
  const syncCompany = toSyncDisplayName(company || '', 160);
  const row = {
    email: email || null,
    first_name: syncFirst || null,
    last_name: syncLast || null,
    company_name: syncCompany || null,
    job_title: jobTitleOf(lead, contact) || null,
    personalization: personalizationOf(lead) || null,
    phone: phone || null,
    website: websiteOf(lead) || null,
    custom_variables: templateVariables(lead, contact),
  };
  Object.keys(row).forEach((key) => {
    if (row[key] == null || row[key] === '') delete row[key];
  });
  return row;
}

/**
 * One Instantly row per email. Lists without an email still get a name row.
 * @returns {{ payloads: object[], skipped: { key: string, title: string, reason: string }[] }}
 */
function rowsForLead(lead, { requireEmail }) {
  const key = String((lead && lead.key) || '').trim();
  const title = companyName(lead) || key;
  const emails = emailSources(lead);
  if (emails.length) {
    return {
      payloads: emails
        .map((source) => payloadFrom(lead, { ...source, requireEmail: true }))
        .filter(Boolean)
        .map((payload) => ({ leadKey: key, payload })),
      skipped: [],
    };
  }
  if (requireEmail) {
    return { payloads: [], skipped: [{ key, title, reason: 'no_email' }] };
  }
  const payload = payloadFrom(lead, { email: '', contact: null, requireEmail: false });
  if (!payload) return { payloads: [], skipped: [{ key, title, reason: 'no_name_or_email' }] };
  return { payloads: [{ leadKey: key, payload }], skipped: [] };
}

function num(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function blank(value) {
  return !String(value == null ? '' : value).trim();
}

const NAME_FILL_KEYS = new Set(['first_name', 'last_name', 'company_name']);

/** Fill blank Instantly fields. Recase ALL CAPS names to Title Case. */
function fillMissingLeadPatch(remoteLead, desiredPayload) {
  const remote = remoteLead && typeof remoteLead === 'object' ? remoteLead : {};
  const desired = desiredPayload && typeof desiredPayload === 'object' ? desiredPayload : {};
  const patch = {};
  [
    ['first_name', 'first_name'],
    ['last_name', 'last_name'],
    ['company_name', 'company_name'],
    ['job_title', 'job_title'],
    ['phone', 'phone'],
    ['website', 'website'],
    ['personalization', 'personalization'],
  ].forEach(([remoteKey, desiredKey]) => {
    if (blank(desired[desiredKey])) return;
    if (blank(remote[remoteKey])) {
      patch[desiredKey] = desired[desiredKey];
      return;
    }
    if (
      NAME_FILL_KEYS.has(desiredKey) &&
      isAllCapsName(remote[remoteKey]) &&
      String(remote[remoteKey]).trim() !== String(desired[desiredKey]).trim()
    ) {
      patch[desiredKey] = desired[desiredKey];
    }
  });
  return patch;
}

/**
 * For leads Instantly already had (skip/duplicate), PATCH only blank fields from our payload.
 */
async function fillMissingOnExistingLeads({
  api,
  integrationEnv,
  campaignId,
  listId,
  prepared,
  fetchImpl,
} = {}) {
  const byEmail = new Map();
  (Array.isArray(prepared) ? prepared : []).forEach((row) => {
    const email = normalizeEmail(row && row.payload && row.payload.email);
    if (!email || byEmail.has(email)) return;
    byEmail.set(email, row.payload);
  });
  if (!byEmail.size) return { updated: 0, checked: 0 };

  const emails = [...byEmail.keys()];
  let updated = 0;
  let checked = 0;
  for (let i = 0; i < emails.length; i += 50) {
    const slice = emails.slice(i, i + 50);
    // eslint-disable-next-line no-await-in-loop
    const found = await api.listLeads(integrationEnv, {
      campaignId,
      listId,
      contacts: slice,
      limit: 100,
      fetchImpl,
    });
    for (const remote of found || []) {
      const email = normalizeEmail(remote && remote.email);
      if (!email || !byEmail.has(email)) continue;
      checked += 1;
      const patch = fillMissingLeadPatch(remote, byEmail.get(email));
      if (!Object.keys(patch).length) continue;
      try {
        // eslint-disable-next-line no-await-in-loop
        await api.patchLead(integrationEnv, remote.id, patch, { fetchImpl });
        updated += 1;
      } catch (_) {
        /* skip — add already landed; fill-missing is best-effort */
      }
    }
  }
  return { updated, checked };
}

async function exportLeads({
  leads,
  campaignId,
  listId,
  integrationEnv,
  client,
  fetchImpl,
  markLead,
  fillMissing = true,
  fillMissingBudgetMs = FILL_MISSING_BUDGET_MS,
} = {}) {
  const api = client || instantlyClient;
  if (!api.isConfigured(integrationEnv)) {
    const err = new Error('Instantly is not connected. Add an API key under Workspace → Integrations.');
    err.code = 'INSTANTLY_NOT_CONFIGURED';
    throw err;
  }
  const campaign = String(campaignId || '').trim();
  const list = String(listId || '').trim();
  if (campaign && list) {
    const err = new Error('Choose either an Instantly campaign or a list.');
    err.status = 400;
    throw err;
  }
  if (!campaign && !list) {
    const err = new Error('Choose an Instantly campaign or list.');
    err.status = 400;
    throw err;
  }
  const source = Array.isArray(leads) ? leads.filter(Boolean).slice(0, MAX_LEADS) : [];
  if (!source.length) {
    const err = new Error('Select at least one lead.');
    err.status = 400;
    throw err;
  }

  const prepared = [];
  const skipped = [];
  const seenEmail = new Set();
  source.forEach((lead) => {
    const built = rowsForLead(lead, { requireEmail: !!campaign });
    skipped.push(...built.skipped);
    built.payloads.forEach((row) => {
      const email = row.payload && row.payload.email ? String(row.payload.email).toLowerCase() : '';
      if (email && seenEmail.has(email)) return;
      if (email) seenEmail.add(email);
      prepared.push(row);
    });
  });

  const totals = {
    uploaded: 0,
    duplicated: 0,
    skippedByInstantly: 0,
    invalidEmail: 0,
    inBlocklist: 0,
    sent: 0,
  };
  const sentKeys = new Set();
  for (let i = 0; i < prepared.length; i += instantlyClient.BATCH_LIMIT) {
    const slice = prepared.slice(i, i + instantlyClient.BATCH_LIMIT);
    // eslint-disable-next-line no-await-in-loop
    const summary = await api.addLeads(integrationEnv, {
      campaignId: campaign,
      listId: list,
      leads: slice.map((row) => row.payload),
      fetchImpl,
      idempotencyKey: `adhello-${Date.now()}-${i}`,
    });
    let uploadedNow = num(summary.leads_uploaded);
    if (!uploadedNow && Array.isArray(summary.created_leads) && summary.created_leads.length) {
      uploadedNow = summary.created_leads.length;
    }
    totals.uploaded += uploadedNow;
    totals.duplicated += num(summary.duplicated_leads) + num(summary.skipped_count);
    totals.skippedByInstantly += num(summary.skipped_count);
    totals.invalidEmail += num(summary.invalid_email_count);
    totals.inBlocklist += num(summary.in_blocklist);
    totals.sent += num(summary.total_sent) || slice.length;
    if (summary.remaining_in_plan != null && summary.remaining_in_plan !== '') {
      totals.remainingInPlan = num(summary.remaining_in_plan);
    }
    slice.forEach((row) => {
      if (row.leadKey) sentKeys.add(row.leadKey);
    });
  }

  if (typeof markLead === 'function' && sentKeys.size) {
    const stamp = {
      instantlyExportedAt: new Date().toISOString(),
      instantlyDestinationType: campaign ? 'campaign' : 'list',
      instantlyDestinationId: campaign || list,
    };
    for (const key of sentKeys) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await markLead(key, stamp);
      } catch {
        /* export already landed; a local stamp is optional */
      }
    }
  }

  let filledMissing = { updated: 0, checked: 0 };
  // Instantly leaves duplicates already in this campaign; patch blank fields on those rows.
  if (fillMissing !== false && prepared.length && typeof api.listLeads === 'function' && typeof api.patchLead === 'function') {
    try {
      let budgetTimer = null;
      const budgetMs = Math.max(0, Number(fillMissingBudgetMs) || 0);
      try {
        filledMissing = await Promise.race([
          fillMissingOnExistingLeads({
            api,
            integrationEnv,
            campaignId: campaign,
            listId: list,
            prepared,
            fetchImpl,
          }).finally(() => {
            if (budgetTimer) clearTimeout(budgetTimer);
          }),
          new Promise((resolve) => {
            budgetTimer = setTimeout(
              () => resolve({ updated: 0, checked: 0, timedOut: true }),
              budgetMs,
            );
          }),
        ]);
      } finally {
        if (budgetTimer) clearTimeout(budgetTimer);
      }
    } catch (_) {
      filledMissing = { updated: 0, checked: 0 };
    }
  }

  return {
    destinationType: campaign ? 'campaign' : 'list',
    destinationId: campaign || list,
    leadsConsidered: source.length,
    payloadsSent: prepared.length,
    skippedNoEmail: skipped.filter((row) => row.reason === 'no_email').length,
    skippedIncomplete: skipped.filter((row) => row.reason !== 'no_email').length,
    skipped,
    filledMissing: filledMissing.updated || 0,
    filledMissingChecked: filledMissing.checked || 0,
    ...totals,
  };
}

module.exports = {
  MAX_LEADS,
  FILL_MISSING_BUDGET_MS,
  normalizeEmail,
  rowsForLead,
  fillMissingLeadPatch,
  exportLeads,
};
