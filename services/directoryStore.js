/**
 * Public business directory per workspace — curated listings from Pipeline leads.
 * Persists under workspace.directory; public sites read via publish token.
 */
const crypto = require('crypto');
const { postalCodeOf } = require('../public/js/directory-list-filter');
const dbService = require('./database');
const { JOB_TYPES } = require('./scrapeJobTypes');
const { toPublicReviewSummary, toPublicReviewSnippet } = require('./reviewIntel');
const { toSyncDisplayName } = require('../utils/nameCleaner');
const {
  resolveGoogleMapsSearchHref,
  isGoogleMapsListingUrl,
} = require('./googleMapsSearchHref');

const TOKEN_KV_PREFIX = 'directoryToken:';

/** Pipeline jobType slugs — never show these as a business category. */
const JOB_TYPE_CATEGORY_SLUGS = new Set(
  Object.values(JOB_TYPES)
    .map((v) => String(v || '').trim().toLowerCase())
    .filter(Boolean)
    .concat(['maps', 'business', 'n/a', 'na', 'none', 'unknown']),
);

function newListingId() {
  return `dir_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
}

function newPublicToken() {
  return `dir_${crypto.randomBytes(18).toString('hex')}`;
}

function clean(v, max = 500) {
  return String(v == null ? '' : v)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function slugify(value) {
  const base = clean(value, 120)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
  return base || `listing-${crypto.randomBytes(3).toString('hex')}`;
}

/**
 * Turn slug-style business names into readable display names.
 * "4-Elements-Landscape-Design" → "4 Elements Landscape Design"
 * Keeps single-hyphen names (A-1, Coca-Cola) and restores A-1 / 24/7 patterns.
 */
function humanizeListingName(value) {
  let name = clean(value, 160);
  if (!name) return name;
  // Already a normal display name (has spaces) — leave alone.
  if (/\s/.test(name)) return name;
  const hyphens = (name.match(/-/g) || []).length;
  // One hyphen is often intentional (A-1, Twenty-Four); two+ usually means a slug.
  if (hyphens < 2) return name;
  name = name.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  // Restore common patterns that slugs flattened (A-1, 24/7).
  name = name.replace(/\b([A-Za-z]) (\d)\b/g, '$1-$2');
  name = name.replace(/^(\d+) (\d+)\b/, '$1/$2');
  return name;
}

function emptyBundle(workspaceId) {
  return {
    workspaceId: String(workspaceId || ''),
    settings: {
      pageUrl: '',
      pageTitle: 'Local Business Directory',
      businessName: '',
      pathPrefix: '/directory',
      publicToken: '',
      showPhone: true,
      showWebsite: true,
      showAddress: true,
      showRating: true,
      showReviews: true,
      showDescription: true,
    },
    listings: {},
    updatedAt: new Date().toISOString(),
  };
}

function deriveReviewSentiment(rating, reviewCount) {
  const r = rating != null ? Number(rating) : NaN;
  if (!Number.isFinite(r) || r <= 0) return '';
  const n = reviewCount != null ? Number(reviewCount) : 0;
  if (r >= 4.6) return 'positive';
  if (r >= 4.2) return n >= 10 ? 'mostly_positive' : 'positive';
  if (r >= 3.7) return 'mixed';
  if (r >= 3.0) return 'needs_attention';
  return 'negative';
}

function leadReviewSnippets(lead) {
  const l = lead && typeof lead === 'object' ? lead : {};
  const raw = Array.isArray(l.reviewSnippets)
    ? l.reviewSnippets
    : Array.isArray(l.reviews)
      ? l.reviews.map((r) => (r && typeof r === 'object' ? r.text || r.review_text || r.snippet || '' : r))
      : [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const text = clean(item, 400);
    if (!text || text.length < 8) continue;
    const key = text.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(text);
    if (out.length >= 5) break;
  }
  return out;
}

function isJobTypeCategorySlug(value) {
  const key = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return !key || JOB_TYPE_CATEGORY_SLUGS.has(key);
}

/** Real Maps / GMB category only — never pipeline jobType like maps_business. */
function leadCategoryLabel(lead) {
  const l = lead && typeof lead === 'object' ? lead : {};
  const candidates = [];
  const push = (v) => {
    if (Array.isArray(v)) {
      for (const item of v) push(item);
      return;
    }
    if (v && typeof v === 'object') {
      push(v.name || v.title || v.category || v.type || '');
      return;
    }
    const text = clean(v, 120);
    if (!text || isJobTypeCategorySlug(text)) return;
    candidates.push(text);
  };
  push(l.categoryName);
  push(l.categories);
  push(l.category);
  push(l.primaryCategory);
  push(l.industry);
  push(l.subtypes);
  push(l.type);
  // Deliberately omit jobType / sourceType — those are pipeline buckets, not categories.
  return candidates[0] || '';
}

function googlePlacesUrlFromLead(lead) {
  const l = lead && typeof lead === 'object' ? lead : {};
  const placeId = clean(l.placeId || l.place_id, 200);
  if (placeId) {
    return `https://www.google.com/maps/search/?api=1&query=place_id:${encodeURIComponent(placeId)}`;
  }
  const href = resolveGoogleMapsSearchHref({
    url: l.url,
    title: l.title || l.name || l.companyName,
    address: l.address || l.fullAddress,
    city: l.city || (l.addressComponents && l.addressComponents.city),
    state: l.state || (l.addressComponents && l.addressComponents.state),
    zip: l.zip || l.zipCode,
    postalCode: l.postalCode || (l.addressComponents && l.addressComponents.postalCode),
  });
  return clean(href, 500);
}

function leadPublicFields(lead) {
  const l = lead && typeof lead === 'object' ? lead : {};
  const title = humanizeListingName(clean(l.title || l.name || l.companyName, 160));
  const city = clean(l.city || (l.addressComponents && l.addressComponents.city), 80);
  const state = clean(l.state || (l.addressComponents && l.addressComponents.state), 40);
  const address = clean(l.address || l.fullAddress || [l.street, city, state].filter(Boolean).join(', '), 240);
  const postalCode = postalCodeOf({
    postalCode:
      l.postalCode ||
      l.zip ||
      l.zipCode ||
      (l.addressComponents && (l.addressComponents.postalCode || l.addressComponents.zip)) ||
      '',
    address,
    state,
  });
  const category = leadCategoryLabel(l);
  const phone = clean(l.phone || l.phoneNumber || '', 40);
  const rawUrl = clean(l.url, 400);
  const websiteCandidate = clean(l.website || l.websiteUrl, 400);
  const website =
    websiteCandidate ||
    (rawUrl && !isGoogleMapsListingUrl(rawUrl) ? rawUrl : '');
  const placeId = clean(l.placeId || l.place_id, 200);
  const googlePlacesUrl = googlePlacesUrlFromLead(l);
  const ratingRaw =
    l.rating != null
      ? Number(l.rating)
      : l.totalScore != null
        ? Number(l.totalScore)
        : l.stars != null
          ? Number(l.stars)
          : null;
  const rating = Number.isFinite(ratingRaw) && ratingRaw > 0 ? Math.round(ratingRaw * 10) / 10 : null;
  const reviewsRaw =
    l.reviewsCount != null
      ? Number(l.reviewsCount)
      : l.reviewCount != null
        ? Number(l.reviewCount)
        : l.reviews != null && !Array.isArray(l.reviews)
          ? Number(l.reviews)
          : null;
  const reviewCount = Number.isFinite(reviewsRaw) ? Math.max(0, Math.floor(reviewsRaw)) : null;
  const imageUrl = clean(l.imageUrl || l.photoUrl || l.thumbnailUrl || '', 500);
  const description = clean(
    l.description ||
      l.about ||
      l.businessDescription ||
      l.snippet ||
      l.notes ||
      '',
    1200,
  );
  const reviewSnippets = leadReviewSnippets(l)
    .map((s) => toPublicReviewSnippet(s, 400))
    .filter(Boolean)
    .slice(0, 5);
  const intel = l.reviewIntel && typeof l.reviewIntel === 'object' ? l.reviewIntel : null;
  // Public directory is customer-facing — never publish sales-coaching intel copy.
  const reviewSummary = toPublicReviewSummary(
    (intel && (intel.summary || intel.text)) || '',
    800,
  );
  const reviewSentiment =
    clean(l.reviewSentiment || l.sentiment, 40) || deriveReviewSentiment(rating, reviewCount);
  const blurb =
    clean(l.blurb, 400) ||
    (description ? description.slice(0, 220) : '') ||
    (reviewSummary ? reviewSummary.slice(0, 220) : '') ||
    (reviewSnippets[0] ? reviewSnippets[0].slice(0, 220) : '');
  const licenseNumber = clean(
    l.contractorLicenseNumber || l.licenseNumber || l.ccbLicense || l.license_number || '',
    80,
  );
  const registry = String(l.contractorRegistry || '').trim().toUpperCase();
  const licenseLabel = licenseNumber
    ? registry.indexOf('OR') === 0 || registry.indexOf('CCB') !== -1
      ? 'CCB'
      : registry.indexOf('WA') === 0
        ? 'WA L&I'
        : 'License'
    : '';
  return {
    name: title,
    category,
    city,
    state,
    address,
    postalCode,
    phone,
    website,
    placeId,
    googlePlacesUrl,
    rating,
    reviewCount,
    imageUrl,
    description,
    blurb,
    reviewSnippets,
    reviewSummary,
    reviewSentiment,
    licenseNumber,
    licenseLabel,
  };
}

function normalizeListingContact(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = toSyncDisplayName(clean(raw.name, 120), 120);
  const title = clean(raw.title || raw.role, 80);
  let email = clean(raw.email, 160).toLowerCase();
  if (email === 'n/a') email = '';
  let phone = clean(raw.phone, 40);
  if (!phone || phone.toUpperCase() === 'N/A') phone = '';
  const linkedin = clean(raw.linkedin || raw.linkedIn, 240);
  if (!name && !email && !phone) return null;
  return { name, title, email, phone, linkedin };
}

function normalizeListingContacts(list) {
  const src = Array.isArray(list) ? list : [];
  const out = [];
  const seen = new Set();
  for (const item of src) {
    const row = normalizeListingContact(item);
    if (!row) continue;
    const key = [row.email, row.phone.replace(/\D/g, ''), row.name.toLowerCase()].filter(Boolean).join('|');
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(row);
    if (out.length >= 25) break;
  }
  return out;
}

/** One contact per line: Name | Title | email | phone */
function parseListingContactsText(value) {
  if (Array.isArray(value)) return normalizeListingContacts(value);
  const lines = String(value || '')
    .split(/\n+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return normalizeListingContacts(
    lines.map((line) => {
      const parts = line.split(/\s*[|·]\s*/).map((s) => s.trim()).filter(Boolean);
      const row = { name: '', title: '', email: '', phone: '' };
      const leftover = [];
      for (const part of parts) {
        if (!row.email && part.includes('@')) row.email = part;
        else if (!row.phone && part.replace(/\D/g, '').length >= 7) row.phone = part;
        else leftover.push(part);
      }
      row.name = leftover[0] || '';
      row.title = leftover.slice(1).join(' ');
      if (!row.name && !row.email && !row.phone && line.includes('@')) row.email = line;
      return row;
    }),
  );
}

function formatListingContactsText(list) {
  return normalizeListingContacts(list)
    .map((c) => [c.name, c.title, c.email, c.phone].filter(Boolean).join(' | '))
    .join('\n');
}

function normalizeListing(raw, fallbackId) {
  const row = raw && typeof raw === 'object' ? raw : {};
  const id = clean(row.id || fallbackId || newListingId(), 80) || newListingId();
  const leadKey = clean(row.leadKey, 200);
  const name =
    toSyncDisplayName(humanizeListingName(clean(row.name, 160) || 'Business') || 'Business', 160) ||
    'Business';
  const slug = slugify(row.slug || name);
  const rating =
    row.rating == null || row.rating === '' ? null : Number(row.rating);
  const reviewCount =
    row.reviewCount == null || row.reviewCount === ''
      ? null
      : Math.max(0, Math.floor(Number(row.reviewCount) || 0));
  const reviewSnippets = Array.isArray(row.reviewSnippets)
    ? row.reviewSnippets
        .map((s) => toPublicReviewSnippet(s, 400))
        .filter(Boolean)
        .slice(0, 5)
    : [];
  const reviewSentiment =
    clean(row.reviewSentiment, 40) ||
    deriveReviewSentiment(Number.isFinite(rating) ? rating : null, reviewCount);
  const categoryRaw = clean(row.category, 120);
  return {
    id,
    leadKey,
    /** Explicit Reviews-app network member (preferred over soft leadKey/name match). */
    memberId: clean(row.memberId, 80),
    slug,
    name,
    category: isJobTypeCategorySlug(categoryRaw) ? '' : categoryRaw,
    city: clean(row.city, 80),
    state: clean(row.state, 40),
    address: clean(row.address, 240),
    postalCode: postalCodeOf(row),
    phone: clean(row.phone, 40),
    email: clean(row.email, 160).toLowerCase() === 'n/a' ? '' : clean(row.email, 160),
    contactName: toSyncDisplayName(clean(row.contactName, 120), 120),
    contacts: normalizeListingContacts(row.contacts),
    website: clean(row.website, 400),
    placeId: clean(row.placeId, 200),
    googlePlacesUrl: clean(row.googlePlacesUrl, 500),
    rating: Number.isFinite(rating) ? rating : null,
    reviewCount,
    imageUrl: clean(row.imageUrl, 500),
    description: clean(row.description, 1200),
    blurb: clean(row.blurb, 400),
    reviewSnippets,
    reviewSummary: toPublicReviewSummary(row.reviewSummary || '', 800),
    reviewSentiment,
    licenseNumber: clean(row.licenseNumber, 80),
    licenseLabel: clean(row.licenseLabel, 40),
    published: row.published === true,
    ghlContactId: clean(row.ghlContactId, 80),
    ghlSyncedAt: clean(row.ghlSyncedAt, 40) || null,
    instantlyListId: clean(row.instantlyListId, 80),
    instantlyListName: clean(row.instantlyListName, 120),
    instantlyCampaignId: clean(row.instantlyCampaignId, 80),
    instantlyCampaignName: clean(row.instantlyCampaignName, 120),
    instantlySyncedAt: clean(row.instantlySyncedAt, 40) || null,
    createdAt: row.createdAt || new Date().toISOString(),
    publishedAt: row.publishedAt || (row.published === true ? new Date().toISOString() : null),
    updatedAt: row.updatedAt || new Date().toISOString(),
  };
}

async function load(workspaceId, opts = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return emptyBundle('');
  const normalize = opts.normalize !== false;
  const ws =
    opts.workspace && typeof opts.workspace === 'object'
      ? opts.workspace
      : (await dbService.getWorkspace(wid)) || { id: wid };
  const raw = ws.directory && typeof ws.directory === 'object' ? ws.directory : null;
  const base = emptyBundle(wid);
  if (!raw) return { ...base, workspace: ws };
  const settings = {
    ...base.settings,
    ...(raw.settings && typeof raw.settings === 'object' ? raw.settings : {}),
  };
  const listings = {};
  const src = raw.listings && typeof raw.listings === 'object' ? raw.listings : {};
  for (const [id, row] of Object.entries(src)) {
    if (!row || typeof row !== 'object') continue;
    listings[id] = normalize ? normalizeListing(row, id) : { ...row, id: row.id || id };
  }
  return {
    workspaceId: wid,
    settings,
    listings,
    updatedAt: raw.updatedAt || null,
    workspace: ws,
  };
}

async function indexPublicToken(workspaceId, token, prevToken) {
  const wid = String(workspaceId || '').trim();
  const next = clean(token, 80);
  const prev = clean(prevToken, 80);
  if (prev && prev !== next) {
    try {
      dbService.deleteKvSync(TOKEN_KV_PREFIX + prev);
    } catch (_) {
      /* ignore */
    }
  }
  if (next) {
    dbService.setKvSync(TOKEN_KV_PREFIX + next, { workspaceId: wid, at: new Date().toISOString() });
  }
}

async function save(workspaceId, patch) {
  const wid = String(workspaceId || '').trim();
  const prev = await load(wid);
  const ws = prev.workspace || (await dbService.getWorkspace(wid)) || { id: wid };
  const nextSettings = {
    ...prev.settings,
    ...((patch && patch.settings) || {}),
  };
  let listings = { ...prev.listings };
  if (patch && patch.listings && typeof patch.listings === 'object') {
    listings = {};
    for (const [id, row] of Object.entries(patch.listings)) {
      if (!row) continue;
      listings[id] = normalizeListing(row, id);
    }
  }
  const next = {
    workspaceId: wid,
    settings: nextSettings,
    listings,
    updatedAt: new Date().toISOString(),
  };
  // Yield so Reviews/Q&A / session reads can run before the sync writer locks SQLite.
  await new Promise((r) => setImmediate(r));
  await dbService.saveWorkspace(wid, { ...ws, id: wid, directory: next });
  await new Promise((r) => setImmediate(r));
  await indexPublicToken(wid, next.settings.publicToken, prev.settings.publicToken);
  return { ...next, workspace: { ...ws, directory: next } };
}

async function ensurePublicToken(workspaceId, opts = {}) {
  const bundle = await load(workspaceId, { workspace: opts.workspace, normalize: false });
  if (bundle.settings.publicToken) return bundle;
  return save(workspaceId, {
    settings: { ...bundle.settings, publicToken: newPublicToken() },
  });
}

async function resolveWorkspaceIdByToken(token) {
  const t = clean(token, 80);
  if (!t || !t.startsWith('dir_')) return '';
  let raw = dbService.getKvSync(TOKEN_KV_PREFIX + t);
  if (typeof raw === 'string') {
    const s = raw.trim();
    if (!s) return '';
    if (s.startsWith('{')) {
      try {
        raw = JSON.parse(s);
      } catch {
        return s;
      }
    } else {
      return s;
    }
  }
  if (raw && typeof raw === 'object' && raw.workspaceId) return String(raw.workspaceId);
  return '';
}

/**
 * Fast dashboard/inbox projection — no reviewIntel sanitize, no slug rewrite.
 * Full normalizeListing stays for writes / public feed.
 * Omits description / blurb / image / snippets (Edit loads :id.json).
 */
function lightListing(raw, fallbackId) {
  const row = raw && typeof raw === 'object' ? raw : {};
  const id = clean(row.id || fallbackId || newListingId(), 80) || newListingId();
  const ratingRaw = row.rating == null || row.rating === '' ? NaN : Number(row.rating);
  const countRaw =
    row.reviewCount == null || row.reviewCount === '' ? NaN : Number(row.reviewCount);
  const categoryRaw = clean(row.category, 120);
  return {
    id,
    leadKey: clean(row.leadKey, 200),
    memberId: clean(row.memberId, 80),
    slug: clean(row.slug, 120) || slugify(row.name || id),
    name: humanizeListingName(clean(row.name, 160) || 'Business') || 'Business',
    category: isJobTypeCategorySlug(categoryRaw) ? '' : categoryRaw,
    city: clean(row.city, 80),
    state: clean(row.state, 40),
    address: clean(row.address, 240),
    postalCode: postalCodeOf(row),
    phone: clean(row.phone, 40),
    email: clean(row.email, 160),
    contactName: toSyncDisplayName(clean(row.contactName, 120), 120),
    website: clean(row.website, 400),
    placeId: clean(row.placeId, 200),
    googlePlacesUrl: clean(row.googlePlacesUrl, 500),
    rating: Number.isFinite(ratingRaw) ? ratingRaw : null,
    reviewCount: Number.isFinite(countRaw) ? Math.max(0, Math.floor(countRaw)) : null,
    // Short list teaser only — full sanitize + long copy stay on public/detail paths.
    reviewSummary: toPublicReviewSummary(row.reviewSummary || '', 180),
    reviewSentiment: clean(row.reviewSentiment, 40),
    licenseNumber: clean(row.licenseNumber, 80),
    licenseLabel: clean(row.licenseLabel, 40),
    published: row.published === true,
    ghlContactId: clean(row.ghlContactId, 80),
    ghlSyncedAt: clean(row.ghlSyncedAt, 40) || null,
    instantlyListId: clean(row.instantlyListId, 80),
    instantlyListName: clean(row.instantlyListName, 120),
    instantlyCampaignId: clean(row.instantlyCampaignId, 80),
    instantlyCampaignName: clean(row.instantlyCampaignName, 120),
    instantlySyncedAt: clean(row.instantlySyncedAt, 40) || null,
    createdAt: row.createdAt || null,
    publishedAt: row.publishedAt || null,
    updatedAt: row.updatedAt || null,
  };
}

function listListings(bundle, { published, light = false } = {}) {
  let rows = Object.values((bundle && bundle.listings) || {})
    .filter(Boolean)
    .map((r) => {
      try {
        return light
          ? lightListing(r, r && r.id)
          : normalizeListing(r, r && r.id);
      } catch (e) {
        console.warn('[directoryStore] listing project failed:', e && e.message);
        return null;
      }
    })
    .filter(Boolean);
  if (published === true) rows = rows.filter((r) => r.published === true);
  if (published === false) rows = rows.filter((r) => r.published !== true);
  return rows.sort((a, b) => {
    if (!!a.published !== !!b.published) return a.published ? -1 : 1;
    return String(a.name || '').localeCompare(String(b.name || ''));
  });
}

/**
 * Replace pipeline jobType slugs (e.g. maps_business) with the lead's real
 * Maps/GMB category. Persists when anything changes.
 */
async function repairJobTypeCategories(workspaceId, bundle, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const src = bundle && bundle.listings && typeof bundle.listings === 'object' ? bundle.listings : {};
  const need = Object.values(src).filter((r) => r && isJobTypeCategorySlug(r.category));
  if (!need.length) return { bundle, changed: 0 };
  // Background page kicks must stay warm-cache-only. N×getLead locked SQLite and
  // froze Reviews/Q&A hydrate. Explicit repairs (tests / admin) may pass allowGetLead.
  const allowGetLead = opts.allowGetLead === true;

  const byKey = new Map();
  try {
    const cached = typeof dbService.peekCachedLeads === 'function' ? dbService.peekCachedLeads(wid) : null;
    if (Array.isArray(cached)) {
      for (const lead of cached) {
        if (lead && lead.key) byKey.set(String(lead.key), lead);
      }
    }
  } catch (_) {
    /* ignore */
  }

  let changed = 0;
  const nextListings = { ...src };
  for (let i = 0; i < need.length; i += 1) {
    const row = need[i];
    let lead = row.leadKey ? byKey.get(String(row.leadKey)) : null;
    if (!lead && allowGetLead && row.leadKey) {
      try {
        lead = await dbService.getLead(row.leadKey, wid);
      } catch (_) {
        lead = null;
      }
      if (i > 0 && i % 5 === 0) {
        await new Promise((r) => setImmediate(r));
      }
    }
    if (!lead) continue;
    const category = leadCategoryLabel(lead) || '';
    if (category === (row.category || '')) continue;
    nextListings[row.id] = normalizeListing(
      { ...row, category, updatedAt: new Date().toISOString() },
      row.id,
    );
    changed += 1;
  }
  if (!changed) return { bundle, changed: 0 };
  const saved = await save(wid, {
    listings: nextListings,
    settings: (bundle && bundle.settings) || {},
  });
  return { bundle: saved, changed };
}

function inboxSummary(bundle) {
  const rows = Object.values((bundle && bundle.listings) || {});
  return {
    total: rows.length,
    published: rows.filter((r) => r.published === true).length,
    draft: rows.filter((r) => r.published !== true).length,
  };
}

function uniqueSlug(listings, desired, excludeId) {
  let slug = slugify(desired);
  const used = new Set(
    Object.values(listings || {})
      .filter((r) => r && r.id !== excludeId)
      .map((r) => String(r.slug || '').toLowerCase()),
  );
  if (!used.has(slug)) return slug;
  let i = 2;
  while (used.has(`${slug}-${i}`) && i < 500) i += 1;
  return `${slug}-${i}`;
}

function applyLeadToBundle(bundle, lead, leadKey, opts = {}) {
  const key = clean(leadKey, 200);
  const fields = leadPublicFields(lead);
  if (!fields.name) {
    const err = new Error('That lead needs a business name before it can be listed.');
    err.code = 'INVALID';
    throw err;
  }
  const existing = Object.values(bundle.listings).find((r) => r && r.leadKey === key);
  const id = existing ? existing.id : newListingId();
  const now = new Date().toISOString();
  const publish =
    opts.published === undefined
      ? existing
        ? !!existing.published
        : true
      : opts.published === true || opts.published === '1' || opts.published === 'on';
  const slug = uniqueSlug(
    bundle.listings,
    opts.slug || (existing && existing.slug) || fields.name,
    id,
  );
  const row = normalizeListing(
    {
      ...(existing || {}),
      id,
      leadKey: key,
      slug,
      ...fields,
      blurb:
        opts.blurb != null
          ? opts.blurb
          : fields.blurb || (existing && existing.blurb) || '',
      description:
        opts.description != null
          ? opts.description
          : fields.description || (existing && existing.description) || '',
      category:
        opts.category != null
          ? opts.category
          : fields.category ||
            (existing && !isJobTypeCategorySlug(existing.category) ? existing.category : '') ||
            '',
      reviewSnippets:
        opts.reviewSnippets != null
          ? opts.reviewSnippets
          : (fields.reviewSnippets && fields.reviewSnippets.length
              ? fields.reviewSnippets
              : (existing && existing.reviewSnippets) || []),
      reviewSummary:
        opts.reviewSummary != null
          ? opts.reviewSummary
          : fields.reviewSummary || (existing && existing.reviewSummary) || '',
      reviewSentiment:
        opts.reviewSentiment != null
          ? opts.reviewSentiment
          : fields.reviewSentiment || (existing && existing.reviewSentiment) || '',
      published: publish,
      createdAt: (existing && existing.createdAt) || now,
      publishedAt: publish ? (existing && existing.publishedAt) || now : null,
      updatedAt: now,
    },
    id,
  );
  bundle.listings[id] = row;
  return { row, created: !existing, updated: !!existing };
}

async function upsertFromLead(workspaceId, leadKey, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const key = clean(leadKey, 200);
  if (!key) {
    const err = new Error('Lead key is required.');
    err.code = 'INVALID';
    throw err;
  }
  const lead = await dbService.getLead(key, wid);
  if (!lead) {
    const err = new Error('Lead not found in this workspace.');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const bundle = await load(wid);
  const { row } = applyLeadToBundle(bundle, lead, key, opts);
  const saved = await save(wid, { listings: bundle.listings, settings: bundle.settings });
  return saved.listings[row.id];
}

/** Per-request cap. The pipeline bar posts the full selection in batches of this size. */
const BULK_UPSERT_MAX = 200;

/**
 * Bulk-add Pipeline leads into this workspace's directory (one load/save).
 * Each workspace keeps its own listings — never crosses workspaces.
 */
async function upsertManyFromLeads(workspaceId, leadKeys, opts = {}) {
  const wid = String(workspaceId || '').trim();
  const unique = [
    ...new Set(
      (Array.isArray(leadKeys) ? leadKeys : [])
        .map((k) => clean(k, 200))
        .filter(Boolean),
    ),
  ];
  const keys = unique.slice(0, BULK_UPSERT_MAX);
  const omitted = unique.length - keys.length;
  if (!keys.length) {
    const err = new Error('Select at least one lead.');
    err.code = 'INVALID';
    throw err;
  }
  const bundle = await load(wid);
  const added = [];
  const refreshed = [];
  const errors = [];
  for (const key of keys) {
    try {
      const lead = await dbService.getLead(key, wid);
      if (!lead) {
        errors.push({ leadKey: key, error: 'Lead not found in this workspace.' });
        continue;
      }
      const result = applyLeadToBundle(bundle, lead, key, opts);
      if (result.created) added.push(result.row);
      else refreshed.push(result.row);
    } catch (e) {
      errors.push({ leadKey: key, error: (e && e.message) || 'Could not add.' });
    }
  }
  if (!added.length && !refreshed.length) {
    const err = new Error(
      (errors[0] && errors[0].error) || 'None of those leads could be added to the directory.',
    );
    err.code = 'INVALID';
    err.details = errors;
    throw err;
  }
  await save(wid, { listings: bundle.listings, settings: bundle.settings });
  return {
    added: added.length,
    refreshed: refreshed.length,
    failed: errors.length,
    omitted,
    listings: [...added, ...refreshed],
    errors,
  };
}

async function updateListing(workspaceId, listingId, patch = {}) {
  const bundle = await load(workspaceId);
  const id = String(listingId || '');
  const prev = bundle.listings[id];
  if (!prev) {
    const err = new Error('Listing not found.');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const now = new Date().toISOString();
  const nextSlug =
    patch.slug != null
      ? uniqueSlug(bundle.listings, patch.slug, id)
      : prev.slug;
  let published = prev.published;
  if (patch.published !== undefined) {
    published = patch.published === true || patch.published === '1' || patch.published === 'on';
  }
  const nextPatch = { ...patch };
  if (Object.prototype.hasOwnProperty.call(patch, 'reviewSnippets')) {
    nextPatch.reviewSnippets = Array.isArray(patch.reviewSnippets)
      ? patch.reviewSnippets
      : String(patch.reviewSnippets || '')
          .split(/\n+/)
          .map((s) => clean(s, 400))
          .filter(Boolean)
          .slice(0, 5);
  }
  // Allow clearing category (do not keep stale maps_business from prev).
  if (Object.prototype.hasOwnProperty.call(patch, 'category')) {
    nextPatch.category = isJobTypeCategorySlug(patch.category) ? '' : clean(patch.category, 120);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'contacts')) {
    nextPatch.contacts = parseListingContactsText(patch.contacts);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'email')) {
    nextPatch.email = clean(patch.email, 160);
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'contactName')) {
    nextPatch.contactName = toSyncDisplayName(clean(patch.contactName, 120), 120);
  }
  bundle.listings[id] = normalizeListing(
    {
      ...prev,
      ...nextPatch,
      id,
      slug: nextSlug,
      published,
      publishedAt: published ? prev.publishedAt || now : null,
      updatedAt: now,
    },
    id,
  );
  const saved = await save(workspaceId, { listings: bundle.listings, settings: bundle.settings });
  return saved.listings[id];
}

async function setPublished(workspaceId, listingId, published) {
  return updateListing(workspaceId, listingId, { published: !!published });
}

/**
 * Bulk publish / unpublish. One load + one save (no N× updateListing).
 * - except=false: set `published` on listingIds only
 * - except=true: unpublish every listing whose id is NOT in listingIds (keep selected)
 */
async function setPublishedBulk(workspaceId, { listingIds = [], published = true, except = false } = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const want = new Set(
    (Array.isArray(listingIds) ? listingIds : [])
      .map((id) => String(id || '').trim())
      .filter(Boolean),
  );
  if (!except && !want.size) {
    const err = new Error('Select at least one listing.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  if (except && !want.size) {
    const err = new Error('Select the listings to keep published first.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const bundle = await load(wid);
  const now = new Date().toISOString();
  const nextListings = { ...(bundle.listings || {}) };
  let changed = 0;
  for (const [id, row] of Object.entries(nextListings)) {
    if (!row || typeof row !== 'object') continue;
    const inSet = want.has(String(id));
    const touch = except ? !inSet : inSet;
    if (!touch) continue;
    const nextPub = except ? false : !!published;
    if (!!row.published === nextPub) continue;
    nextListings[id] = normalizeListing(
      {
        ...row,
        id,
        published: nextPub,
        publishedAt: nextPub ? row.publishedAt || now : null,
        updatedAt: now,
      },
      id,
    );
    changed += 1;
  }
  if (changed) {
    await save(wid, { listings: nextListings, settings: bundle.settings || {} });
  }
  return {
    changed,
    kept: except ? want.size : 0,
    published: except ? false : !!published,
    except: !!except,
  };
}

async function removeListing(workspaceId, listingId) {
  const bundle = await load(workspaceId);
  const id = String(listingId || '');
  if (!bundle.listings[id]) {
    const err = new Error('Listing not found.');
    err.code = 'NOT_FOUND';
    throw err;
  }
  delete bundle.listings[id];
  await save(workspaceId, { listings: bundle.listings, settings: bundle.settings });
  return { ok: true, id };
}

/**
 * Remove many listings in one load + one save. Missing ids are skipped.
 * Pipeline leads are not deleted.
 */
async function removeListingsBulk(workspaceId, listingIds = []) {
  const wid = String(workspaceId || '').trim();
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const want = [
    ...new Set(
      (Array.isArray(listingIds) ? listingIds : [])
        .map((id) => String(id || '').trim())
        .filter(Boolean),
    ),
  ];
  if (!want.length) {
    const err = new Error('Select at least one listing.');
    err.code = 'BAD_REQUEST';
    throw err;
  }
  const bundle = await load(wid);
  const nextListings = { ...(bundle.listings || {}) };
  let removed = 0;
  let missing = 0;
  for (const id of want) {
    if (!nextListings[id]) {
      missing += 1;
      continue;
    }
    delete nextListings[id];
    removed += 1;
  }
  if (removed) {
    await save(wid, { listings: nextListings, settings: bundle.settings || {} });
  }
  return { removed, missing };
}

function findBySlug(bundle, slug) {
  const want = slugify(slug);
  return Object.values((bundle && bundle.listings) || {}).find(
    (r) => r && r.published === true && slugify(r.slug) === want,
  ) || null;
}

module.exports = {
  TOKEN_KV_PREFIX,
  newListingId,
  newPublicToken,
  clean,
  slugify,
  humanizeListingName,
  leadPublicFields,
  googlePlacesUrlFromLead,
  leadCategoryLabel,
  normalizeListing,
  normalizeListingContacts,
  parseListingContactsText,
  formatListingContactsText,
  isJobTypeCategorySlug,
  emptyBundle,
  load,
  save,
  ensurePublicToken,
  resolveWorkspaceIdByToken,
  listListings,
  lightListing,
  inboxSummary,
  repairJobTypeCategories,
  applyLeadToBundle,
  upsertFromLead,
  upsertManyFromLeads,
  updateListing,
  setPublished,
  setPublishedBulk,
  removeListing,
  removeListingsBulk,
  findBySlug,
  deriveReviewSentiment,
  leadReviewSnippets,
};
