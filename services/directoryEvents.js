/**
 * Directory site activity: page visits, listing claims, and form submits.
 * Stored beside the workspace (not inside the directory document) so a busy
 * public site does not rewrite the workspace on every page view.
 */
const dbService = require('./database');

const KV_PREFIX = 'directoryEvents:';
const TYPES = new Set(['page_view', 'listing_claim', 'form_submit']);
const MAX_PAGES = 150;
const DEDUPE_MS = 20000;
const recentHits = new Map();

function clean(value, max) {
  return String(value == null ? '' : value)
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function cleanPath(raw) {
  let text = clean(raw, 400);
  if (!text) return '';
  try {
    if (/^https?:\/\//i.test(text)) text = new URL(text).pathname || '/';
  } catch (_) {
    /* keep the raw path */
  }
  text = text.split('?')[0].split('#')[0];
  if (!text.startsWith('/')) text = `/${text}`;
  return text.slice(0, 300);
}

function emptyDoc() {
  return { pages: {}, claims: {}, forms: {}, updatedAt: null };
}

function readDoc(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return emptyDoc();
  let raw = dbService.getKvSync(KV_PREFIX + wid);
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw);
    } catch (_) {
      raw = null;
    }
  }
  if (!raw || typeof raw !== 'object') return emptyDoc();
  return {
    pages: raw.pages && typeof raw.pages === 'object' ? raw.pages : {},
    claims: raw.claims && typeof raw.claims === 'object' ? raw.claims : {},
    forms: raw.forms && typeof raw.forms === 'object' ? raw.forms : {},
    updatedAt: raw.updatedAt || null,
  };
}

function writeDoc(workspaceId, doc) {
  dbService.setKvSync(KV_PREFIX + workspaceId, doc);
}

function seenRecently(workspaceId, type, key, visitor) {
  if (!visitor) return false;
  const id = `${workspaceId}|${type}|${key}|${visitor}`;
  const now = Date.now();
  const prev = recentHits.get(id);
  if (prev && now - prev < DEDUPE_MS) return true;
  recentHits.set(id, now);
  if (recentHits.size > 5000) recentHits.clear();
  return false;
}

function trimPages(pages) {
  const keys = Object.keys(pages);
  if (keys.length <= MAX_PAGES) return pages;
  keys
    .sort((a, b) => String(pages[a].lastAt || '').localeCompare(String(pages[b].lastAt || '')))
    .slice(0, keys.length - MAX_PAGES)
    .forEach((key) => {
      delete pages[key];
    });
  return pages;
}

function recordEvent(workspaceId, input = {}) {
  const wid = String(workspaceId || '').trim();
  if (!wid) {
    const err = new Error('Workspace required.');
    err.code = 'INVALID';
    throw err;
  }
  const type = clean(input.type, 40);
  if (!TYPES.has(type)) {
    const err = new Error('Event type must be page_view, listing_claim, or form_submit.');
    err.code = 'INVALID';
    throw err;
  }
  const path = cleanPath(input.path || input.page || input.url || input.page_url);
  const slug = clean(input.slug, 80).toLowerCase();
  const title = clean(input.title || input.name, 160);
  if (type === 'page_view' && !path) {
    const err = new Error('Page visits need a path.');
    err.code = 'INVALID';
    throw err;
  }
  if (type !== 'page_view' && !slug) {
    const err = new Error('Claims and form submits need a listing slug.');
    err.code = 'INVALID';
    throw err;
  }
  const key = type === 'page_view' ? path : slug;
  if (seenRecently(wid, type, key, clean(input.visitor, 40))) {
    return { deduped: true, type, path, slug };
  }
  const doc = readDoc(wid);
  const at = new Date().toISOString();
  if (type === 'page_view') {
    const prev = doc.pages[path] || { path, title: '', views: 0, lastAt: null };
    doc.pages[path] = {
      path,
      title: title || prev.title || '',
      views: (Number(prev.views) || 0) + 1,
      lastAt: at,
    };
    trimPages(doc.pages);
  } else if (type === 'listing_claim') {
    const prev = doc.claims[slug] || {};
    doc.claims[slug] = {
      slug,
      title: title || prev.title || '',
      path: path || prev.path || '',
      at: prev.at || at,
      lastAt: at,
    };
  } else {
    const prev = doc.forms[slug] || { slug, title: '', path: '', count: 0, lastAt: null };
    doc.forms[slug] = {
      slug,
      title: title || prev.title || '',
      path: path || prev.path || '',
      count: (Number(prev.count) || 0) + 1,
      lastAt: at,
    };
  }
  doc.updatedAt = at;
  writeDoc(wid, doc);
  return { deduped: false, type, path, slug };
}

function named(row, nameBySlug) {
  const slug = row && row.slug;
  const fromListing = slug && nameBySlug && typeof nameBySlug.get === 'function' ? nameBySlug.get(slug) : '';
  return fromListing || (row && row.title) || slug || '';
}

function present(workspaceId, nameBySlug) {
  const doc = readDoc(workspaceId);
  const pages = Object.values(doc.pages)
    .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0) || String(b.lastAt).localeCompare(String(a.lastAt)))
    .slice(0, 12);
  const claims = Object.values(doc.claims)
    .map((row) => ({ ...row, title: named(row, nameBySlug) }))
    .sort((a, b) => String(b.lastAt || b.at).localeCompare(String(a.lastAt || a.at)));
  const forms = Object.values(doc.forms)
    .map((row) => ({ ...row, title: named(row, nameBySlug) }))
    .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const pageViews = pages.reduce((sum, row) => sum + (Number(row.views) || 0), 0);
  return {
    pages,
    claims,
    forms,
    totals: {
      pageViews,
      claims: claims.length,
      forms: forms.reduce((sum, row) => sum + (Number(row.count) || 0), 0),
    },
    updatedAt: doc.updatedAt,
  };
}

function clearForTests() {
  recentHits.clear();
}

module.exports = {
  KV_PREFIX,
  recordEvent,
  present,
  clearForTests,
};
