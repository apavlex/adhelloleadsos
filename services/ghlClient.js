/**
 * Go High Level (LeadConnector) API v2 client.
 * Docs: https://highlevel.stoplight.io/docs/integrations
 */

const GHL_API_BASE = 'https://services.leadconnectorhq.com';
const GHL_API_VERSION = '2021-07-28';
const GHL_CONVERSATIONS_API_VERSION = '2021-04-15';
/** Prevent Sync GHL from hanging forever when LeadConnector stalls. */
const GHL_FETCH_TIMEOUT_MS = 20000;

const { mergeTagLists, tagsToAdd, tagKey, parseGhlNotesResponse } = require('./ghlSyncHelpers');
const { allEmails: allLeadEmails } = require('../public/js/contact-finder-cell');
const { toSyncDisplayName } = require('../utils/nameCleaner');

function ghlAbortSignal(ms) {
  const timeoutMs = typeof ms === 'number' && ms > 0 ? ms : GHL_FETCH_TIMEOUT_MS;
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(timeoutMs);
  }
  const controller = new AbortController();
  setTimeout(() => {
    try {
      controller.abort();
    } catch (_) {}
  }, timeoutMs);
  return controller.signal;
}

function mapGhlFetchError(err, method, path) {
  const name = err && err.name ? String(err.name) : '';
  const msg = err && err.message ? String(err.message) : '';
  if (name === 'AbortError' || name === 'TimeoutError' || /aborted|timeout/i.test(msg)) {
    return new Error(
      `GHL API timed out after ${GHL_FETCH_TIMEOUT_MS / 1000}s (${method || 'GET'} ${path || ''}). Check API key, location ID, and LeadConnector status, then try Sync GHL again.`,
    );
  }
  return err;
}

function syncedDateTagFor(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  return `AO: Synced ${d.toISOString().slice(0, 10)}`;
}

/** Tags applied when syncing from Money Mode (list or single lead). */
function focusModeSyncTags(date = new Date()) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const day = d.toISOString().slice(0, 10);
  return ['Money Mode', `Money Mode ${day}`, syncedDateTagFor(d)];
}

function isSyncedDateTag(tag) {
  return /^ao:\s*synced\s+\d{4}-\d{2}-\d{2}$/i.test(String(tag || '').trim());
}

function resolveConfig(integrationEnv) {
  const env = integrationEnv || {};
  const apiKey = String(env.GHL_API_KEY || process.env.GHL_API_KEY || '').trim();
  const locationId = String(env.GHL_LOCATION_ID || process.env.GHL_LOCATION_ID || '')
    .replace(/\s+/g, '')
    .trim();
  const emailFrom = String(env.GHL_EMAIL_FROM || process.env.GHL_EMAIL_FROM || '').trim();
  const smsFromNumber = String(env.GHL_SMS_FROM_NUMBER || process.env.GHL_SMS_FROM_NUMBER || '').trim();
  const companyId = String(env.GHL_COMPANY_ID || process.env.GHL_COMPANY_ID || '').trim();
  const snapshotId = String(env.GHL_SNAPSHOT_ID || process.env.GHL_SNAPSHOT_ID || '').trim();
  const agencyApiKey = String(env.GHL_AGENCY_API_KEY || process.env.GHL_AGENCY_API_KEY || '').trim();
  return { apiKey, locationId, emailFrom, smsFromNumber, companyId, snapshotId, agencyApiKey };
}

const AGENCY_SCOPE_HELP =
  'Creating GHL sub-accounts needs an agency-level token. In GHL switch to Agency view → Settings → Private Integrations, ' +
  'create one with the locations.write and locations.readonly scopes, then paste it as "Agency API key" in Workspace → Integrations → Go High Level.';

function isConfigured(integrationEnv) {
  const { apiKey, locationId } = resolveConfig(integrationEnv);
  return !!(apiKey && locationId && apiKey !== 'trial-disabled');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** GHL burst limit is ~100 req / 10s per location. Honor Retry-After / rate-limit headers. */
function rateLimitWaitMs(res, attempt) {
  const retryAfter = Number(res && res.headers && res.headers.get('Retry-After'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) {
    return Math.min(Math.max(retryAfter * 1000, 1000), 30000);
  }
  const interval = Number(
    res && res.headers && res.headers.get('X-RateLimit-Interval-Milliseconds'),
  );
  if (Number.isFinite(interval) && interval > 0) {
    return Math.min(Math.max(interval, 1000), 30000);
  }
  const base = 1000 * Math.pow(2, Math.max(0, attempt));
  return Math.min(base + Math.floor(Math.random() * 400), 15000);
}

function isDailyRateLimitExhausted(res) {
  const daily = res && res.headers && res.headers.get('X-RateLimit-Daily-Remaining');
  return daily != null && String(daily).trim() === '0';
}

async function ghlRequest(method, path, { integrationEnv, body, query, apiVersion, agency = false } = {}) {
  const cfg = resolveConfig(integrationEnv);
  const { locationId } = cfg;
  const apiKey = agency ? cfg.agencyApiKey || cfg.apiKey : cfg.apiKey;
  if (!apiKey) throw new Error('GHL API key is not configured.');
  if (apiKey === 'trial-disabled') {
    throw new Error(
      'Texting and email during the free trial need your own Go High Level account. Connect it under Workspace → Integrations.',
    );
  }
  if (!locationId && !String(path || '').includes('/locations/')) {
    throw new Error('GHL location ID is not configured.');
  }

  const url = new URL(path.startsWith('http') ? path : `${GHL_API_BASE}${path.startsWith('/') ? path : `/${path}`}`);
  if (query && typeof query === 'object') {
    Object.entries(query).forEach(([k, v]) => {
      if (v != null && String(v).trim() !== '') url.searchParams.set(k, String(v));
    });
  }

  const maxAttempts = 4;
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    let res;
    try {
      // eslint-disable-next-line no-await-in-loop
      res = await fetch(url.toString(), {
        method: method || 'GET',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Version: apiVersion || GHL_API_VERSION,
          Accept: 'application/json',
          'Content-Type': 'application/json',
        },
        body: body != null ? JSON.stringify(body) : undefined,
        signal: ghlAbortSignal(),
      });
    } catch (err) {
      throw mapGhlFetchError(err, method || 'GET', path);
    }

    const text = await res.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch (_) {
      data = { raw: text };
    }

    if (res.ok) return data;

    if (res.status === 429 && attempt < maxAttempts - 1 && !isDailyRateLimitExhausted(res)) {
      const waitMs = rateLimitWaitMs(res, attempt);
      console.warn(
        `[ghlClient] 429 rate limit on ${method || 'GET'} ${path} — retry in ${waitMs}ms (attempt ${attempt + 1}/${maxAttempts})`,
      );
      // eslint-disable-next-line no-await-in-loop
      await sleep(waitMs);
      continue;
    }

    const msg =
      (data && data.message) ||
      (data && data.error) ||
      (data && data.msg) ||
      `GHL API error (${res.status})`;
    let errText = typeof msg === 'string' ? msg : JSON.stringify(msg);
    if (agency && (/not authorized for this scope/i.test(errText) || res.status === 401 || res.status === 403)) {
      errText = AGENCY_SCOPE_HELP;
    } else if (/does not have access to this location/i.test(errText)) {
      errText =
        'GHL token does not have access to this Location ID. Create the Private Integration token inside the same sub-account as the Location ID (Settings → Integrations → Private Integrations), copy that location’s ID from the URL (/location/XXXX/), then Test & save under Workspace → Integrations.';
    } else if (res.status === 429) {
      errText =
        'GHL rate limit hit (too many requests). Wait about 15 seconds and resume Sync list to GHL — remaining contacts will continue.';
    }
    lastErr = new Error(errText);
    lastErr.status = res.status;
    lastErr.body = data;
    throw lastErr;
  }

  throw lastErr || new Error('GHL API request failed');
}

function isGhlLocationAccessError(err) {
  const msg = String((err && err.message) || '');
  const status = Number(err && err.status) || 0;
  if (/does not have access to this location/i.test(msg)) return true;
  if (/token does not have access to this Location ID/i.test(msg)) return true;
  if (status === 401 || status === 403) return true;
  return false;
}

/** Ping connection — list contacts and verify location-scoped access used by Sync. */
async function testConnection(integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const data = await ghlRequest('GET', '/contacts/', {
    integrationEnv,
    query: { locationId, limit: 1 },
  });
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];

  let locationOk = false;
  let locationHint = '';
  try {
    await ghlRequest('GET', `/locations/${encodeURIComponent(locationId)}`, { integrationEnv });
    locationOk = true;
  } catch (locErr) {
    if (isGhlLocationAccessError(locErr)) {
      locationHint =
        ' Contacts work, but this token cannot access the Location API (needed for sync custom fields). Edit the Private Integration and enable Locations + Contacts write scopes, or recreate the token inside this same sub-account.';
    } else {
      locationHint = ` Location check skipped: ${String((locErr && locErr.message) || 'unknown error')}`;
    }
  }

  return {
    ok: true,
    message: `Connected — location ${locationId.slice(0, 12)}… (${contacts.length ? 'contacts readable' : 'no contacts yet'})${locationOk ? '; location OK' : ''}${locationHint}`,
    locationOk,
  };
}

function normalizePhoneE164(raw) {
  const digits = String(raw || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return `+${digits}`;
}

function splitName(title) {
  const t = String(title || '').trim();
  if (!t) return { firstName: '', lastName: '', companyName: '' };
  const parts = t.split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: '', companyName: t };
  return {
    firstName: parts[0],
    lastName: parts.slice(1).join(' '),
    companyName: t,
  };
}

function isValidEmailForGhl(email) {
  const s = String(email || '').trim();
  if (!s || s === 'N/A') return false;
  // Basic shape
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return false;
  if (/\s/.test(s)) return false;
  if (s.length > 254) return false;

  const lower = s.toLowerCase();
  const at = lower.lastIndexOf('@');
  if (at <= 0) return false;
  const local = lower.slice(0, at);
  const domain = lower.slice(at + 1);
  if (!local || !domain || local.length > 64) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..')) return false;

  const domainParts = domain.split('.');
  const tld = domainParts[domainParts.length - 1] || '';
  // Scraped image / asset filenames mistaken for emails (banner@2x.jpg, sprite@2x.png)
  const ASSET_TLDS = new Set([
    'jpg',
    'jpeg',
    'png',
    'gif',
    'webp',
    'svg',
    'bmp',
    'ico',
    'css',
    'js',
    'map',
    'woff',
    'woff2',
    'ttf',
    'eot',
    'mp3',
    'mp4',
    'webm',
    'pdf',
    'zip',
    'json',
  ]);
  if (ASSET_TLDS.has(tld)) return false;
  if (/@[23]x\./i.test(lower)) return false;
  if (/\.(jpe?g|png|gif|webp|svg|css|js)(@|$)/i.test(lower)) return false;
  if (/(^|[._-])(banner|sprite|logo|icon|hero|thumb|thumbnail|favicon|webpack|chunk)([._-]|$)/i.test(local)) {
    return false;
  }

  // Placeholder / fake addresses
  const PLACEHOLDER_LOCAL = new Set([
    'user',
    'username',
    'email',
    'name',
    'firstname',
    'lastname',
    'first',
    'last',
    'test',
    'testing',
    'example',
    'sample',
    'placeholder',
    'you',
    'yourname',
    'your.email',
    'emailaddress',
  ]);
  if (PLACEHOLDER_LOCAL.has(local)) return false;

  const PLACEHOLDER_DOMAINS = new Set([
    'example.com',
    'example.org',
    'example.net',
    'domain.com',
    'email.com',
    'test.com',
    'localhost',
    'invalid',
    'local',
    'yourdomain.com',
    'yourcompany.com',
    'company.com',
    'emailprovider.com',
    'sentry.io',
    'wixpress.com',
    'schema.org',
  ]);
  if (PLACEHOLDER_DOMAINS.has(domain)) return false;
  if (/(^|\.)example\.(com|org|net|co\.uk)$/i.test(domain)) return false;

  // Theme / template vendor inboxes (WP theme demos scrape into lead lists)
  const THEME_VENDOR_DOMAINS = new Set([
    'mikado-themes.com',
    'themeforest.net',
    'envato.com',
    'elegantthemes.com',
    'themify.me',
  ]);
  if (THEME_VENDOR_DOMAINS.has(domain)) return false;
  if (/(^|\.)themes?\.com$/i.test(domain) || /-themes\.com$/i.test(domain)) return false;

  // TLD must look like a real DNS label (letters, optionally longer like co.uk already handled by multi-part domain)
  if (!/^[a-z]{2,24}$/i.test(tld)) return false;

  return true;
}

/** Every GHL-valid email on the lead (main, contacts[], extension/enrich lists, website scan), main first, lowercased. */
function collectLeadEmailsForGhl(lead) {
  if (!lead || typeof lead !== 'object') return [];
  return allLeadEmails(lead).filter(isValidEmailForGhl);
}

/** Main phone (as before) then every contacts[] phone, E.164, de-duplicated. */
function collectLeadPhonesForGhl(lead) {
  if (!lead || typeof lead !== 'object') return [];
  const out = [];
  const seen = new Set();
  const add = (raw, requireFull) => {
    const s = String(raw || '').trim();
    if (!s || s === 'N/A') return;
    const e164 = normalizePhoneE164(s);
    const digits = e164.replace(/\D/g, '');
    if (!digits || seen.has(digits) || (requireFull && digits.length < 10)) return;
    seen.add(digits);
    out.push(e164);
  };
  add(lead.phone, false);
  let contacts = lead.contacts;
  if (typeof contacts === 'string') {
    try {
      contacts = JSON.parse(contacts);
    } catch (_) {
      contacts = [];
    }
  }
  (Array.isArray(contacts) ? contacts : []).forEach((c) => add(c && c.phone, true));
  return out;
}

function leadToGhlContactPayload(lead, locationId, { includeTags = true } = {}) {
  const title = String(lead.title || '').trim();
  const { firstName, lastName, companyName } = splitName(title);
  const email = collectLeadEmailsForGhl(lead)[0] || '';
  const phone = collectLeadPhonesForGhl(lead)[0] || '';
  const website = lead.website && lead.website !== 'N/A' ? String(lead.website).trim() : '';
  const address = lead.address && lead.address !== 'N/A' ? String(lead.address).trim() : '';
  const tags = Array.isArray(lead.ghlTagNamesForPush)
    ? lead.ghlTagNamesForPush.map((t) => String(t).trim()).filter(Boolean)
    : Array.isArray(lead.tags)
      ? lead.tags.map((t) => String(t).trim()).filter((t) => t && !t.startsWith('tag:'))
      : [];

  const rawCompany =
    lead.companyName != null ? String(lead.companyName).trim() : companyName || title;
  const syncFirst = toSyncDisplayName(firstName || companyName || 'Lead', 80) || 'Lead';
  const syncLast = toSyncDisplayName(lastName || '', 120);
  const syncCompany = toSyncDisplayName(rawCompany || title || 'Lead', 160) || 'Lead';
  const syncName = toSyncDisplayName(title || companyName || 'Lead', 160) || syncCompany;

  const payload = {
    locationId,
    firstName: syncFirst,
    lastName: syncLast,
    name: syncName,
    companyName: syncCompany,
    email: email || undefined,
    phone: phone || undefined,
    address1: address || undefined,
    city: lead.city ? String(lead.city).trim() : undefined,
    state: lead.state ? String(lead.state).trim() : undefined,
    website: website || undefined,
    // Prefer the business / teammate label — never stamp “Agency OS” (shows up as
    // Form answers → Source and looks like AdHello added the lead).
    source: String(lead.ghlSource || lead.sourceLabel || lead.companyName || '').trim().slice(0, 80) || undefined,
  };

  if (includeTags && tags.length) payload.tags = tags;

  Object.keys(payload).forEach((k) => {
    if (payload[k] === undefined || payload[k] === '') delete payload[k];
  });

  return payload;
}

function ghlContactToLeadPatch(contact, existingLead) {
  if (!contact || typeof contact !== 'object') return null;
  const id = String(contact.id || '').trim();
  const company =
    String(contact.companyName || contact.businessName || contact.name || '').trim() ||
    [contact.firstName, contact.lastName].filter(Boolean).join(' ').trim();
  if (!company && !id) return null;

  const email = contact.email ? String(contact.email).trim() : 'N/A';
  const phone = contact.phone ? String(contact.phone).trim() : 'N/A';
  const website = contact.website ? String(contact.website).trim() : 'N/A';
  const ghlTags = Array.isArray(contact.tags) ? contact.tags : [];
  const localTags = existingLead && Array.isArray(existingLead.tags) ? existingLead.tags : [];

  return {
    title: company || 'GHL Contact',
    email: email || 'N/A',
    phone: phone || 'N/A',
    website: website || 'N/A',
    address: contact.address1 ? String(contact.address1).trim() : 'N/A',
    city: contact.city ? String(contact.city).trim() : '',
    state: contact.state ? String(contact.state).trim() : '',
    ghlContactId: id,
    source: 'ghl_sync',
    ghlSyncedAt: new Date().toISOString(),
    tags: mergeTagLists(localTags, ghlTags),
  };
}

async function createContact(lead, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const payload = leadToGhlContactPayload(lead, locationId);
  const data = await ghlRequest('POST', '/contacts/', { integrationEnv, body: payload });
  const contact = data.contact || data;
  return contact && contact.id ? contact : data;
}

async function listLocationContactCustomFields(integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const data = await ghlRequest('GET', `/locations/${encodeURIComponent(locationId)}/customFields`, {
    integrationEnv,
    query: { model: 'contact' },
  });
  return Array.isArray(data.customFields) ? data.customFields : [];
}

async function createLocationContactCustomField(integrationEnv, body) {
  const { locationId } = resolveConfig(integrationEnv);
  const payload = {
    name: String((body && body.name) || '').trim(),
    dataType: String((body && body.dataType) || 'TEXT').trim(),
    model: 'contact',
    position: Number.isFinite(parseInt(body && body.position, 10)) ? parseInt(body.position, 10) : 0,
  };
  const placeholder = String((body && body.placeholder) || '').trim();
  if (placeholder) payload.placeholder = placeholder;
  const data = await ghlRequest('POST', `/locations/${encodeURIComponent(locationId)}/customFields`, {
    integrationEnv,
    body: payload,
  });
  return data.customField || data;
}

async function patchContactCustomFields(contactId, customFields, integrationEnv) {
  const list = (Array.isArray(customFields) ? customFields : [])
    .map((f) => ({
      id: String((f && f.id) || '').trim(),
      value: f && f.value != null ? String(f.value) : '',
    }))
    .filter((f) => f.id && f.value);
  if (!list.length) return null;
  const data = await ghlRequest('PUT', `/contacts/${encodeURIComponent(contactId)}`, {
    integrationEnv,
    body: { customFields: list },
  });
  return data.contact || data;
}

/**
 * Drop payload keys that already have a non-empty value on the remote GHL contact.
 * Used so Directory / lead sync fills blanks without overwriting existing CRM data.
 */
function payloadFillMissingOnly(remoteContact, payload) {
  const remote = remoteContact && typeof remoteContact === 'object' ? remoteContact : {};
  const out = payload && typeof payload === 'object' ? { ...payload } : {};
  const keepRemote = {
    email: remote.email,
    phone: remote.phone,
    website: remote.website,
    address1: remote.address1,
    city: remote.city,
    state: remote.state,
    postalCode: remote.postalCode,
    companyName: remote.companyName,
    firstName: remote.firstName,
    lastName: remote.lastName,
    name: remote.name,
    source: remote.source,
  };
  Object.keys(keepRemote).forEach((key) => {
    if (String(keepRemote[key] || '').trim()) delete out[key];
  });
  return out;
}

async function updateContact(contactId, lead, integrationEnv, opts = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  let payload = leadToGhlContactPayload(lead, locationId, { includeTags: false });
  delete payload.locationId;
  if (opts.fillMissingOnly) {
    payload = payloadFillMissingOnly(opts.remoteContact || null, payload);
  }
  if (!payload || !Object.keys(payload).length) {
    return opts.remoteContact || null;
  }
  const data = await ghlRequest('PUT', `/contacts/${encodeURIComponent(contactId)}`, {
    integrationEnv,
    body: payload,
  });
  return data.contact || data;
}

/**
 * Set a contact's secondary emails / phones. GHL returns these as `[{ email }]` / `[{ phone }]` and accepts the
 * same shape on PUT /contacts/:id, but the fields are undocumented for writes (upsert rejects them) and each
 * address must not belong to another contact — callers treat failures as non-fatal.
 */
async function updateContactChannels(contactId, { additionalEmails, additionalPhones } = {}, integrationEnv) {
  const body = {};
  if (Array.isArray(additionalEmails)) body.additionalEmails = additionalEmails.map((email) => ({ email }));
  if (Array.isArray(additionalPhones)) body.additionalPhones = additionalPhones.map((phone) => ({ phone }));
  if (!Object.keys(body).length) return null;
  const data = await ghlRequest('PUT', `/contacts/${encodeURIComponent(contactId)}`, { integrationEnv, body });
  return data.contact || data;
}

async function addTagsToContact(contactId, tags, integrationEnv) {
  const list = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  if (!list.length) return null;
  return ghlRequest('POST', `/contacts/${encodeURIComponent(contactId)}/tags`, {
    integrationEnv,
    body: { tags: list },
  });
}

async function removeTagsFromContact(contactId, tags, integrationEnv) {
  const list = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t || '').trim())
    .filter(Boolean);
  if (!list.length) return null;
  return ghlRequest('DELETE', `/contacts/${encodeURIComponent(contactId)}/tags`, {
    integrationEnv,
    body: { tags: list },
  });
}

async function syncContactTags(contactId, leadTags, integrationEnv, options = {}) {
  const replaceActionTags = options.replaceActionTags !== false;
  const isActionTagFn =
    typeof options.isActionTag === 'function'
      ? options.isActionTag
      : (t) => String(t || '').trim().toLowerCase().startsWith('ao:');

  const contact = await getContact(contactId, integrationEnv);
  let remoteTags = Array.isArray(contact && contact.tags) ? contact.tags : [];
  const localTags = Array.isArray(leadTags) ? leadTags : [];

  if (replaceActionTags) {
    const toRemove = remoteTags.filter((t) => isActionTagFn(t) || isSyncedDateTag(t));
    if (toRemove.length) {
      await removeTagsFromContact(contactId, toRemove, integrationEnv);
      remoteTags = remoteTags.filter((t) => !toRemove.some((r) => tagKey(r) === tagKey(t)));
    }
  }

  const toAdd = tagsToAdd(remoteTags, localTags);
  if (toAdd.length) {
    await addTagsToContact(contactId, toAdd, integrationEnv);
  }
  return mergeTagLists(remoteTags, localTags);
}

async function listContactNotes(contactId, integrationEnv) {
  const data = await ghlRequest('GET', `/contacts/${encodeURIComponent(contactId)}/notes`, {
    integrationEnv,
  });
  return parseGhlNotesResponse(data);
}

/**
 * GHL form / Lead Connector submissions for a location.
 * Filter with `q` (contactId, name, email, or phone).
 * Requires forms.readonly on the private integration token.
 */
async function listFormSubmissions(integrationEnv, {
  q,
  formId,
  limit = 20,
  page = 1,
  startAt,
  endAt,
} = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  if (!locationId) throw new Error('GHL location ID is not configured.');
  const query = {
    locationId,
    limit: Math.min(100, Math.max(1, Number(limit) || 20)),
    page: Math.max(1, Number(page) || 1),
  };
  if (q) query.q = String(q).trim();
  if (formId) query.formId = String(formId).trim();
  if (startAt) query.startAt = String(startAt).trim();
  if (endAt) query.endAt = String(endAt).trim();
  // Forms module requires Version: v3 (2021-07-28 returns auth/empty failures).
  const data = await ghlRequest('GET', '/forms/submissions', {
    integrationEnv,
    query,
    apiVersion: 'v3',
  });
  return {
    submissions: Array.isArray(data.submissions) ? data.submissions : [],
    meta: data.meta || {},
  };
}

async function createContactNote(contactId, body, integrationEnv) {
  const text = String(body || '').trim();
  if (!text) throw new Error('Note body is required');
  const data = await ghlRequest('POST', `/contacts/${encodeURIComponent(contactId)}/notes`, {
    integrationEnv,
    body: { body: text },
  });
  return data.note || data;
}

async function createContactTask(contactId, task, integrationEnv) {
  const title = String((task && task.title) || 'Follow-up').trim();
  const dueDate = String((task && task.dueDate) || '').trim();
  if (!title || !dueDate) throw new Error('Task title and dueDate are required');
  const body = {
    title,
    dueDate,
    completed: false,
  };
  const notes = String((task && task.body) || '').trim();
  if (notes) body.body = notes;
  const data = await ghlRequest('POST', `/contacts/${encodeURIComponent(contactId)}/tasks`, {
    integrationEnv,
    body,
  });
  return data.task || data;
}

async function updateContactTask(contactId, taskId, task, integrationEnv) {
  const id = String(taskId || '').trim();
  if (!id) throw new Error('Task id is required');
  const body = {
    title: String((task && task.title) || 'Follow-up').trim(),
    dueDate: String((task && task.dueDate) || '').trim(),
    completed: !!(task && task.completed),
  };
  const notes = String((task && task.body) || '').trim();
  if (notes) body.body = notes;
  const data = await ghlRequest(
    'PUT',
    `/contacts/${encodeURIComponent(contactId)}/tasks/${encodeURIComponent(id)}`,
    { integrationEnv, body },
  );
  return data.task || data;
}

async function getContact(contactId, integrationEnv) {
  const data = await ghlRequest('GET', `/contacts/${encodeURIComponent(contactId)}`, { integrationEnv });
  return data.contact || data;
}

async function searchContactByEmailOrPhone(lead, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const email = collectLeadEmailsForGhl(lead)[0] || '';
  const phone = collectLeadPhonesForGhl(lead)[0] || '';
  const query = email || phone.replace(/^\+/, '');
  if (!query) return null;

  const data = await ghlRequest('GET', '/contacts/', {
    integrationEnv,
    query: { locationId, query, limit: 5 },
  });
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];
  if (!contacts.length) return null;

  if (email) {
    const match = contacts.find(
      (c) => c && String(c.email || '').trim().toLowerCase() === email,
    );
    if (match) return match;
  }
  if (phone) {
    const match = contacts.find((c) => {
      const p = normalizePhoneE164(c && c.phone);
      return p && p === phone;
    });
    if (match) return match;
  }
  return contacts[0];
}

async function listContacts(integrationEnv, { limit = 100, startAfterId } = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  const query = { locationId, limit: Math.min(Math.max(limit, 1), 100) };
  if (startAfterId) query.startAfterId = String(startAfterId);
  const data = await ghlRequest('GET', '/contacts/', { integrationEnv, query });
  const contacts = Array.isArray(data.contacts) ? data.contacts : [];
  const meta = data.meta || {};
  return {
    contacts,
    nextStartAfterId: meta.nextPageUrl ? meta.startAfterId : meta.startAfterId || null,
    meta,
  };
}

async function listOpportunityPipelines(integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const data = await ghlRequest('GET', '/opportunities/pipelines', { integrationEnv, query: { locationId } });
  return Array.isArray(data.pipelines) ? data.pipelines : [];
}

/**
 * Add stages to a GHL pipeline. GHL replaces the whole stage list, so every existing stage is sent back
 * with its id (dropping one would move its deals); new stages go last.
 */
async function addPipelineStages(pipeline, stageNames, integrationEnv) {
  const keep = ['id', 'name', 'showInFunnel', 'showInPieChart', 'stageWinProbability'];
  const existing = (Array.isArray(pipeline && pipeline.stages) ? pipeline.stages : [])
    .filter((s) => s && s.id)
    .map((s, i) => ({ s, i }))
    .sort((a, b) => (Number(a.s.position) || 0) - (Number(b.s.position) || 0) || a.i - b.i)
    .map(({ s }) => {
      const out = {};
      keep.forEach((k) => {
        if (s[k] !== undefined) out[k] = s[k];
      });
      return out;
    });
  if (!existing.length) throw new Error('GHL pipeline has no stages to keep.');
  const stages = [...existing, ...stageNames.map((name) => ({ name }))].map((s, position) => ({ ...s, position }));
  const path = `/opportunities/pipelines/${encodeURIComponent(pipeline.id)}`;
  const body = { name: pipeline.name, stages };
  try {
    return await ghlRequest('PUT', path, { integrationEnv, body, apiVersion: 'v3' });
  } catch (e) {
    const status = Number(e && e.status) || 0;
    if (status === 401 || status === 403 || status === 429) throw e;
    return ghlRequest('PUT', path, { integrationEnv, body });
  }
}

/** One page of opportunities in a pipeline; pass the returned cursor back to continue. */
async function searchOpportunities(integrationEnv, { pipelineId, limit = 100, startAfter, startAfterId } = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  const query = { location_id: locationId, limit: Math.min(Math.max(limit, 1), 100) };
  if (pipelineId) query.pipeline_id = String(pipelineId);
  if (startAfter) query.startAfter = String(startAfter);
  if (startAfterId) query.startAfterId = String(startAfterId);
  const data = await ghlRequest('GET', '/opportunities/search', { integrationEnv, query });
  const opportunities = Array.isArray(data.opportunities) ? data.opportunities : [];
  const meta = data.meta || {};
  const hasMore = !!meta.nextPageUrl && !!meta.startAfterId && opportunities.length >= query.limit;
  return {
    opportunities,
    total: Number(meta.total) || 0,
    next: hasMore ? { startAfter: meta.startAfter, startAfterId: meta.startAfterId } : null,
  };
}

/** Create, or update the contact's opportunity in that pipeline. */
async function upsertOpportunity(payload, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const data = await ghlRequest('POST', '/opportunities/upsert', {
    integrationEnv,
    body: { ...(payload || {}), locationId },
  });
  return data.opportunity || data;
}

async function updateOpportunity(opportunityId, payload, integrationEnv) {
  const data = await ghlRequest('PUT', `/opportunities/${encodeURIComponent(opportunityId)}`, {
    integrationEnv,
    body: payload || {},
  });
  return data.opportunity || data;
}

/** Send SMS or Email via GHL Conversations API. */
async function sendConversationMessage(payload, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const body = { ...(payload || {}) };
  if (locationId && !body.locationId) body.locationId = locationId;
  return ghlRequest('POST', '/conversations/messages', {
    integrationEnv,
    body,
    apiVersion: GHL_CONVERSATIONS_API_VERSION,
  });
}

/** Search conversations for a contact (SMS thread lookup). */
async function searchConversations({ contactId, limit = 5 } = {}, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  const cid = String(contactId || '').trim();
  if (!cid) throw new Error('contactId is required to search conversations.');
  return ghlRequest('GET', '/conversations/search', {
    integrationEnv,
    query: { locationId, contactId: cid, limit: Math.min(Math.max(limit, 1), 20) },
    apiVersion: GHL_CONVERSATIONS_API_VERSION,
  });
}

/** Location conversations with the most recent message first. */
async function listRecentConversations({ limit = 50 } = {}, integrationEnv) {
  const { locationId } = resolveConfig(integrationEnv);
  return ghlRequest('GET', '/conversations/search', {
    integrationEnv,
    query: {
      locationId,
      limit: Math.min(Math.max(limit, 1), 100),
      sort: 'desc',
      sortBy: 'last_message_date',
    },
    apiVersion: GHL_CONVERSATIONS_API_VERSION,
  });
}

/** Fetch messages for a conversation (paginated by lastMessageId). */
async function getConversationMessages(
  conversationId,
  { limit = 50, lastMessageId, type = 'TYPE_SMS' } = {},
  integrationEnv,
) {
  const cid = String(conversationId || '').trim();
  if (!cid) throw new Error('conversationId is required.');
  const query = { limit: Math.min(Math.max(limit, 1), 100) };
  if (lastMessageId) query.lastMessageId = String(lastMessageId);
  if (type) query.type = String(type);
  return ghlRequest('GET', `/conversations/${encodeURIComponent(cid)}/messages`, {
    integrationEnv,
    query,
    apiVersion: GHL_CONVERSATIONS_API_VERSION,
  });
}

function extractLocationRecord(data) {
  if (!data || typeof data !== 'object') return null;
  if (data.location && typeof data.location === 'object') return data.location;
  return data;
}

function extractLocationId(data) {
  const loc = extractLocationRecord(data);
  if (!loc) return '';
  return String(loc.id || loc.locationId || data.id || '').trim();
}

function extractCompanyId(data) {
  const loc = extractLocationRecord(data);
  if (!loc) return '';
  return String(loc.companyId || loc.company_id || data.companyId || '').trim();
}

function locationsFromSearch(data) {
  if (!data) return [];
  if (Array.isArray(data.locations)) return data.locations;
  if (Array.isArray(data)) return data;
  return [];
}

async function getLocation(locationId, integrationEnv) {
  const id = String(locationId || '').trim();
  if (!id) throw new Error('locationId is required.');
  return ghlRequest('GET', `/locations/${encodeURIComponent(id)}`, { integrationEnv });
}

async function searchLocations({ companyId, limit = 50, skip = 0, email } = {}, integrationEnv) {
  const query = {
    limit: String(Math.min(Math.max(Number(limit) || 50, 1), 100)),
    skip: String(Math.max(Number(skip) || 0, 0)),
  };
  const cid = String(companyId || '').trim();
  if (cid) query.companyId = cid;
  if (email) query.email = String(email).trim();
  return ghlRequest('GET', '/locations/search', { integrationEnv, query, agency: true });
}

async function createLocation(body, integrationEnv) {
  if (!body || typeof body !== 'object') throw new Error('Location payload is required.');
  return ghlRequest('POST', '/locations/', { integrationEnv, body, agency: true });
}

/** List calendars for the configured location (calendars.readonly). */
async function listCalendars(integrationEnv, { showDrafted = false } = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  return ghlRequest('GET', '/calendars/', {
    integrationEnv,
    apiVersion: '2021-04-15',
    query: {
      locationId,
      showDrafted: showDrafted ? 'true' : 'false',
    },
  });
}

/**
 * List calendar events/appointments in a time window (calendars/events.readonly).
 * startTime/endTime are epoch milliseconds (number or numeric string).
 */
async function listCalendarEvents(integrationEnv, { calendarId, userId, groupId, startTime, endTime } = {}) {
  const { locationId } = resolveConfig(integrationEnv);
  if (!calendarId && !userId && !groupId) {
    throw new Error('calendarId, userId, or groupId is required to list GHL calendar events.');
  }
  const start = startTime != null ? String(startTime) : String(Date.now() - 30 * 24 * 60 * 60 * 1000);
  const end = endTime != null ? String(endTime) : String(Date.now() + 90 * 24 * 60 * 60 * 1000);
  return ghlRequest('GET', '/calendars/events', {
    integrationEnv,
    apiVersion: '2021-04-15',
    query: {
      locationId,
      calendarId: calendarId || undefined,
      userId: userId || undefined,
      groupId: groupId || undefined,
      startTime: start,
      endTime: end,
    },
  });
}

module.exports = {
  resolveConfig,
  ghlRequest,
  isConfigured,
  testConnection,
  isGhlLocationAccessError,
  isValidEmailForGhl,
  collectLeadEmailsForGhl,
  collectLeadPhonesForGhl,
  leadToGhlContactPayload,
  ghlContactToLeadPatch,
  payloadFillMissingOnly,
  createContact,
  updateContact,
  updateContactChannels,
  patchContactCustomFields,
  listLocationContactCustomFields,
  createLocationContactCustomField,
  addTagsToContact,
  removeTagsFromContact,
  syncContactTags,
  syncedDateTagFor,
  focusModeSyncTags,
  isSyncedDateTag,
  getContact,
  searchContactByEmailOrPhone,
  listContacts,
  listOpportunityPipelines,
  addPipelineStages,
  searchOpportunities,
  upsertOpportunity,
  updateOpportunity,
  listContactNotes,
  listFormSubmissions,
  createContactNote,
  createContactTask,
  updateContactTask,
  normalizePhoneE164,
  sendConversationMessage,
  searchConversations,
  listRecentConversations,
  getConversationMessages,
  getLocation,
  searchLocations,
  createLocation,
  listCalendars,
  listCalendarEvents,
  extractLocationRecord,
  extractLocationId,
  extractCompanyId,
  locationsFromSearch,
  splitName,
  GHL_CONVERSATIONS_API_VERSION,
};
