/**
 * Signal Qualifier — fill reviews, paid ads, BuiltWith, and website-live cells
 * for a lead list using connected integrations.
 */

const { checkLeadAds } = require('./outscraperAdsCheck');
const { enrichLeadFromBuiltWith } = require('./builtWithEnrich');
const { runReviewsRefresh } = require('./leadDeepEnrich');
const { classifyWebsiteStatus } = require('./localProspectScore');
const outscraperLeadEnrich = require('./outscraperLeadEnrich');

const CRITERIA = [
  {
    id: 'reviews',
    label: 'Reviews',
    detail: 'Google rating and review count',
  },
  {
    id: 'paidAds',
    label: 'Paid ads',
    detail: 'Running Google or LinkedIn ads',
  },
  {
    id: 'builtWith',
    label: 'BuiltWith',
    detail: 'CMS and tech stack',
  },
  {
    id: 'websiteLive',
    label: 'Website live',
    detail: 'Public site responds',
  },
];

const CRITERIA_IDS = new Set(CRITERIA.map((c) => c.id));

function emptyCell(status = 'pending', label = '—', detail = '') {
  return {
    status,
    label,
    detail: String(detail || '').slice(0, 240),
    at: null,
  };
}

function normalizeCriteria(input) {
  const src = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const row of CRITERIA) {
    out[row.id] = src[row.id] !== false && src[row.id] !== 0 && src[row.id] !== '0';
  }
  return out;
}

function enabledCriteriaIds(criteria) {
  const flags = normalizeCriteria(criteria);
  return CRITERIA.map((c) => c.id).filter((id) => flags[id]);
}

function websiteUrl(lead) {
  const raw = String((lead && lead.website) || '').trim();
  if (!raw || raw === 'N/A' || raw === '—') return '';
  try {
    const u = new URL(raw.includes('://') ? raw : `https://${raw}`);
    if (!/^https?:$/i.test(u.protocol)) return '';
    return u.toString();
  } catch {
    return '';
  }
}

function reviewsCellFromLead(lead) {
  const count = parseInt(lead && (lead.reviewsCount != null ? lead.reviewsCount : lead.reviews), 10) || 0;
  const rating = parseFloat(lead && (lead.totalScore != null ? lead.totalScore : lead.rating)) || 0;
  if (!count && !rating) {
    return emptyCell('fail', 'No reviews', 'No Google review count on this lead yet.');
  }
  const label = rating
    ? `${rating.toFixed(1)} ★ · ${count.toLocaleString()} reviews`
    : `${count.toLocaleString()} reviews`;
  const status = count >= 10 || rating >= 4 ? 'pass' : count > 0 ? 'warn' : 'fail';
  return {
    status,
    label,
    detail: count >= 10 ? 'Solid review volume' : count > 0 ? 'Low review volume' : 'Rating only',
    at: new Date().toISOString(),
  };
}

async function fillReviews(lead, workspaceId, { forceRefresh = false } = {}) {
  const has = (parseInt(lead && (lead.reviewsCount != null ? lead.reviewsCount : lead.reviews), 10) || 0) > 0
    || (parseFloat(lead && (lead.totalScore != null ? lead.totalScore : lead.rating)) || 0) > 0;
  if (has && !forceRefresh) {
    return { cell: reviewsCellFromLead(lead), patch: {}, lead };
  }
  try {
    const result = await runReviewsRefresh(lead, workspaceId);
    const next = (result && result.lead) || lead;
    if (result && result.success) {
      return { cell: reviewsCellFromLead(next), patch: {}, lead: next };
    }
    if (has) return { cell: reviewsCellFromLead(lead), patch: {}, lead };
    return {
      cell: emptyCell(
        'error',
        'Reviews failed',
        (result && result.error) || 'Could not refresh Google reviews.',
      ),
      patch: {},
      lead,
    };
  } catch (err) {
    if (has) return { cell: reviewsCellFromLead(lead), patch: {}, lead };
    return {
      cell: emptyCell('error', 'Reviews failed', err && err.message ? err.message : 'Reviews failed'),
      patch: {},
      lead,
    };
  }
}

async function fillPaidAds(lead, integrationEnv) {
  try {
    const pack = await checkLeadAds(lead, integrationEnv);
    if (pack.skipped && pack.reason === 'not_configured') {
      return {
        cell: emptyCell('skip', 'Outscraper off', 'Connect Outscraper under Workspace → Integrations.'),
        patch: {},
      };
    }
    if (pack.skipped && pack.reason === 'no_website') {
      return {
        cell: emptyCell('fail', 'No website', 'Need a website to check paid ads.'),
        patch: {},
      };
    }
    if (!pack.used && pack.reason === 'empty') {
      return {
        cell: emptyCell('warn', 'No data', pack.message || 'Ads checker returned nothing.'),
        patch: {},
      };
    }
    const ads = !!(pack.result && pack.result.ads);
    const patch = pack.patch || {};
    return {
      cell: {
        status: ads ? 'pass' : 'fail',
        label: ads ? 'Running ads' : 'No paid ads',
        detail: pack.message || '',
        at: new Date().toISOString(),
      },
      patch,
    };
  } catch (err) {
    return {
      cell: emptyCell('error', 'Ads failed', err && err.message ? err.message : 'Ads check failed'),
      patch: {},
    };
  }
}

async function fillBuiltWith(lead, integrationEnv) {
  const domain = outscraperLeadEnrich.resolveLeadDomain(lead);
  if (!domain) {
    return {
      cell: emptyCell('fail', 'No website', 'Need a website for BuiltWith.'),
      patch: {},
    };
  }
  const existingCms = String((lead && lead.cmsPlatform) || '').trim();
  const existingTags = Array.isArray(lead && lead.techStackTags)
    ? lead.techStackTags
    : String((lead && lead.techStackTags) || '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
  if (existingCms || existingTags.length) {
    const label = existingCms || existingTags.slice(0, 3).join(', ');
    return {
      cell: {
        status: 'pass',
        label: label.slice(0, 48),
        detail: existingTags.slice(0, 8).join(', '),
        at: new Date().toISOString(),
      },
      patch: {},
    };
  }
  try {
    const pack = await enrichLeadFromBuiltWith(lead, integrationEnv);
    if (!pack.used && pack.error === 'no_domain') {
      return { cell: emptyCell('fail', 'No website', 'Need a website for BuiltWith.'), patch: {} };
    }
    if (!pack.used) {
      return {
        cell: emptyCell(
          pack.stack ? 'warn' : 'skip',
          pack.stack ? 'No stack found' : 'BuiltWith off',
          pack.stack
            ? 'Outscraper returned no CMS/tech tags.'
            : 'Connect Outscraper under Workspace → Integrations.',
        ),
        patch: {},
      };
    }
    const cms = String((pack.patch && pack.patch.cmsPlatform) || (pack.stack && pack.stack.cmsPlatform) || '').trim();
    const tags = (pack.patch && pack.patch.techStackTags)
      || (pack.stack && pack.stack.techStackTags)
      || [];
    const label = cms || (Array.isArray(tags) ? tags.slice(0, 3).join(', ') : 'Stack found');
    return {
      cell: {
        status: 'pass',
        label: String(label).slice(0, 48) || 'Stack found',
        detail: Array.isArray(tags) ? tags.slice(0, 8).join(', ') : '',
        at: new Date().toISOString(),
      },
      patch: pack.patch || {},
    };
  } catch (err) {
    return {
      cell: emptyCell('error', 'BuiltWith failed', err && err.message ? err.message : 'BuiltWith failed'),
      patch: {},
    };
  }
}

async function fillWebsiteLive(lead, { fetchImpl } = {}) {
  const url = websiteUrl(lead);
  if (!url) {
    const classified = classifyWebsiteStatus(lead);
    return {
      cell: emptyCell(
        'fail',
        classified.label || 'No site',
        'No website URL on this lead.',
      ),
      patch: {
        websiteLive: false,
        websiteLiveCheckedAt: new Date().toISOString(),
      },
    };
  }
  const doFetch = typeof fetchImpl === 'function' ? fetchImpl : fetch;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => {
    try {
      if (controller) controller.abort();
    } catch (_) { /* ignore */ }
  }, 8000);
  try {
    async function probe(method) {
      const res = await doFetch(url, {
        method,
        redirect: 'follow',
        signal: controller ? controller.signal : undefined,
        headers: { 'User-Agent': 'AdHelloBot/1.0 (+signal qualifier)' },
      });
      try {
        if (res && res.body && typeof res.body.cancel === 'function') await res.body.cancel();
      } catch (_) { /* ignore */ }
      return res;
    }
    let res = await probe('HEAD');
    if (res && (res.status === 405 || res.status === 501 || res.status === 403 || res.status === 400)) {
      res = await probe('GET');
    }
    const status = Number(res && res.status) || 0;
    const live = status >= 200 && status < 400;
    return {
      cell: {
        status: live ? 'pass' : status === 404 ? 'fail' : 'warn',
        label: live ? 'Live' : status ? `HTTP ${status}` : 'Down',
        detail: live ? url : `Could not load ${url}`,
        at: new Date().toISOString(),
      },
      patch: {
        websiteLive: live,
        websiteLiveStatus: status,
        websiteLiveCheckedAt: new Date().toISOString(),
      },
    };
  } catch (err) {
    return {
      cell: emptyCell('fail', 'Down', err && err.message ? err.message : 'Site did not respond'),
      patch: {
        websiteLive: false,
        websiteLiveCheckedAt: new Date().toISOString(),
      },
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fill every enabled criterion for one lead. Returns cells + lead patches.
 */
async function fillLeadSignals(lead, workspaceId, criteria, opts = {}) {
  const enabled = enabledCriteriaIds(criteria);
  const cells = {};
  let patch = {};
  let current = lead;

  for (const id of enabled) {
    let result = { cell: emptyCell('skip', '—'), patch: {} };
    if (id === 'reviews') {
      result = await fillReviews(current, workspaceId, { forceRefresh: !!opts.forceRefresh });
      if (result.lead) current = result.lead;
    } else if (id === 'paidAds') {
      result = await fillPaidAds(current, opts.integrationEnv);
    } else if (id === 'builtWith') {
      result = await fillBuiltWith(current, opts.integrationEnv);
    } else if (id === 'websiteLive') {
      result = await fillWebsiteLive(current, { fetchImpl: opts.fetchImpl });
    }
    cells[id] = result.cell || emptyCell('error', 'Failed');
    if (result.patch && typeof result.patch === 'object') {
      patch = { ...patch, ...result.patch };
      if (Array.isArray(result.patch.logs) && Array.isArray(current.logs)) {
        patch.logs = [...(current.logs || []), ...result.patch.logs].slice(-40);
      }
      current = { ...current, ...result.patch };
    }
  }

  return { cells, patch, lead: current };
}

function cellFromStoredLead(lead, id) {
  if (!lead) return emptyCell('pending');
  if (id === 'reviews') return reviewsCellFromLead(lead);
  if (id === 'paidAds') {
    if (lead.adsCheckedAt == null && lead.adsRunning == null) return emptyCell('pending');
    const ads = lead.adsRunning === true;
    return {
      status: ads ? 'pass' : 'fail',
      label: ads ? 'Running ads' : 'No paid ads',
      detail: lead.adsCheckDomain || '',
      at: lead.adsCheckedAt || null,
    };
  }
  if (id === 'builtWith') {
    const cms = String(lead.cmsPlatform || '').trim();
    const tags = Array.isArray(lead.techStackTags) ? lead.techStackTags : [];
    if (!cms && !tags.length) return emptyCell('pending');
    return {
      status: 'pass',
      label: (cms || tags.slice(0, 3).join(', ') || 'Stack').slice(0, 48),
      detail: tags.slice(0, 8).join(', '),
      at: null,
    };
  }
  if (id === 'websiteLive') {
    if (lead.websiteLiveCheckedAt == null && lead.websiteLive == null) {
      const classified = classifyWebsiteStatus(lead);
      if (classified.status === 'no_site' || classified.status === 'social_only') {
        return emptyCell('fail', classified.label, 'No public site listed.');
      }
      return emptyCell('pending');
    }
    const live = lead.websiteLive === true;
    return {
      status: live ? 'pass' : 'fail',
      label: live ? 'Live' : 'Down',
      detail: lead.website || '',
      at: lead.websiteLiveCheckedAt || null,
    };
  }
  return emptyCell('pending');
}

module.exports = {
  CRITERIA,
  CRITERIA_IDS,
  emptyCell,
  normalizeCriteria,
  enabledCriteriaIds,
  fillLeadSignals,
  cellFromStoredLead,
  websiteUrl,
  fillWebsiteLive,
  reviewsCellFromLead,
};
