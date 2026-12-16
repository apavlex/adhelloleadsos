importScripts('bulk-import-utils.js');
importScripts('loyalty-detect.js');

const DEFAULTS = {
  apiBaseUrl: 'https://adhelloleadsos.onrender.com',
  apiKey: '',
  accountEmail: '',
  workspaceId: 'default',
  defaultFolderName: '',
  showSaveLeadFab: true,
};

async function getSettings(overrides = {}) {
  const stored = await chrome.storage.sync.get(DEFAULTS);
  const workspaceOverride = overrides.workspaceId != null ? String(overrides.workspaceId).trim() : '';
  return {
    apiBaseUrl: String(stored.apiBaseUrl || DEFAULTS.apiBaseUrl).replace(/\/+$/, ''),
    apiKey: String(stored.apiKey || '').trim(),
    accountEmail: String(stored.accountEmail || '').trim().toLowerCase(),
    workspaceId:
      workspaceOverride ||
      String(stored.workspaceId || DEFAULTS.workspaceId).trim() ||
      'default',
    defaultFolderName: String(stored.defaultFolderName || '').trim(),
    showSaveLeadFab: stored.showSaveLeadFab !== false,
  };
}

async function saveLeadToAdHello(lead, opts = {}) {
  const settings = await getSettings({ workspaceId: opts.workspaceId });
  if (!settings.apiKey) {
    throw new Error('Add your API key in extension settings.');
  }

  const payload = { ...lead };
  if (!payload.folderName && settings.defaultFolderName) {
    payload.folderName = settings.defaultFolderName;
  }

  const res = await fetch(`${settings.apiBaseUrl}/autonomous/leads`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'x-workspace-id': settings.workspaceId,
    },
    body: JSON.stringify(payload),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error(
        'Unauthorized — API key does not match server API_INGEST_KEY. In Render (or .env), copy the full API_INGEST_KEY into extension Settings → Save, then try again.',
      );
    }
    throw new Error(data.error || data.message || `Save failed (${res.status})`);
  }
  return data;
}

async function importCsvToAdHello({ csvContent, fileName, folderName, workspaceId }) {
  const settings = await getSettings({ workspaceId });
  if (!settings.apiKey) {
    throw new Error('Add your API key in extension settings.');
  }
  const name = String(folderName || settings.defaultFolderName || '').trim();
  if (!name) {
    throw new Error('Enter a folder name for this import.');
  }
  if (!csvContent) {
    throw new Error('Choose a CSV or Excel file first.');
  }

  const res = await fetch(`${settings.apiBaseUrl}/autonomous/import-csv`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'x-workspace-id': settings.workspaceId,
    },
    body: JSON.stringify({
      csvContent,
      fileName: fileName || 'import.csv',
      folderName: name,
      source: 'chrome_extension',
      leadSource: 'chrome_extension',
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Unauthorized — check your API key in Settings.');
    }
    throw new Error(data.error || data.message || `Import failed (${res.status})`);
  }
  return data;
}

async function apiFetch(path, options = {}, workspaceOverride) {
  const settings = await getSettings({ workspaceId: workspaceOverride });
  if (!settings.apiKey) {
    throw new Error('Add your API key in extension settings.');
  }
  const res = await fetch(`${settings.apiBaseUrl}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': settings.apiKey,
      'x-workspace-id': settings.workspaceId,
      ...(options.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401) {
      throw new Error('Unauthorized — check your API key in Settings.');
    }
    throw new Error(data.error || data.message || `Request failed (${res.status})`);
  }
  return data;
}

async function getReEnrichQueue({ folderName, limit = 150, workspaceId }) {
  const name = String(folderName || '').trim();
  if (!name) throw new Error('Enter a folder name to re-enrich.');
  const params = new URLSearchParams({ folderName: name, limit: String(limit) });
  return apiFetch(`/autonomous/re-enrich-queue?${params.toString()}`, {}, workspaceId);
}

async function getWebsiteEnrichQueue({ limit = 2000, workspaceId } = {}) {
  const params = new URLSearchParams({ limit: String(limit) });
  return apiFetch(`/autonomous/website-enrich-queue?${params.toString()}`, {}, workspaceId);
}

async function clearWebsiteEnrichQueue({ workspaceId } = {}) {
  return apiFetch('/autonomous/website-enrich-queue', { method: 'DELETE' }, workspaceId);
}

async function patchLeadContact({ leadKey, patch, workspaceId }) {
  const key = encodeURIComponent(String(leadKey || '').replace(/^lead:/, ''));
  if (!key) throw new Error('Lead key is required.');
  return apiFetch(
    `/autonomous/leads/${key}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch || {}),
    },
    workspaceId,
  );
}

async function fetchPageHtml(url, timeoutMs = 6000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, credentials: 'omit', redirect: 'follow' });
    if (!res.ok) return '';
    const ct = String(res.headers.get('content-type') || '');
    if (ct && !/html|text|xml/i.test(ct)) return '';
    const text = await res.text();
    return String(text || '').slice(0, 250000);
  } catch (_) {
    return '';
  } finally {
    clearTimeout(t);
  }
}

function collectLoyaltySnapshotInPage() {
  if (!window.AdHelloLoyaltyDetect || typeof window.AdHelloLoyaltyDetect.collectSnapshot !== 'function') {
    return null;
  }
  return window.AdHelloLoyaltyDetect.collectSnapshot(document, location);
}

async function findLoyaltyProgramOnTab(tabId) {
  const detect = self.AdHelloLoyaltyDetect;
  if (!detect) throw new Error('Loyalty detector is not loaded.');
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['src/loyalty-detect.js'] });
  } catch (_) {
    /* already injected */
  }
  const [{ result: snapshot } = {}] = await chrome.scripting.executeScript({
    target: { tabId },
    func: collectLoyaltySnapshotInPage,
  });
  if (!snapshot) throw new Error('Could not read this page.');

  const extraPages = [];
  const candidates = detect.pickCandidateUrls(snapshot, snapshot.origin).slice(0, 4);
  for (const url of candidates) {
    const html = await fetchPageHtml(url);
    if (!html) continue;
    extraPages.push({
      url,
      text: detect.htmlToText(html),
      links: detect.extractLinksFromHtml(html, url),
    });
  }

  return detect.detectLoyaltyProgram({
    pageUrl: snapshot.pageUrl,
    pageText: snapshot.pageText,
    links: snapshot.links,
    extraPages,
  });
}

/** Open this many business-site tabs at once (Maps re-enrich + Directory/Pipeline website scrape). */
const PARALLEL_ENRICH_CONCURRENCY = 8;
const ZILLOW_BULK_CONCURRENCY = 3;
const ENRICH_SCRIPTS = ['src/address-utils.js', 'src/maps-bulk-scrape.js'];
const ZILLOW_LISTING_SCRIPTS = [
  'src/address-utils.js',
  'src/listing-helpers.js',
  'src/listing-extractors.js',
  'src/zillow-bulk-scrape.js',
];
const WEBSITE_SCRAPE_SCRIPTS = ['src/address-utils.js', 'src/website-utils.js', 'src/website-scrape.js'];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(label || `Timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function hostnameFromWebsite(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  try {
    const u = new URL(s.includes('://') ? s : `https://${s}`);
    return u.hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function parseCityStateSimple(address) {
  const raw = String(address || '').trim();
  if (!raw) return { city: '', state: '' };
  const full = raw.match(/,\s*([^,]+),\s*([A-Z]{2})(?:\s+\d{5})?\s*$/i);
  if (full) return { city: full[1].trim(), state: full[2].toUpperCase() };
  return { city: '', state: '' };
}

function waitForTabComplete(tabId, maxMs = 22000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      resolve();
    };
    const onUpdated = (updatedId, info) => {
      if (updatedId === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.get(tabId, (tab) => {
      if (chrome.runtime.lastError || tab?.status === 'complete') finish();
    });
    setTimeout(finish, maxMs);
  });
}

async function scrapeMapsPlaceUrl(mapsUrl) {
  const url = String(mapsUrl || '').trim();
  if (!url) throw new Error('Missing Maps URL');
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForTabComplete(tab.id);
    await sleep(850);
    for (const file of ENRICH_SCRIPTS) {
      try {
        await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
      } catch (_) {
        /* script may already be injected */
      }
    }
    await sleep(300);
    return await new Promise((resolve, reject) => {
      chrome.tabs.sendMessage(tab.id, { action: 'bulkScrapePlacePage' }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        resolve(response?.detail || {});
      });
    });
  } finally {
    try {
      await chrome.tabs.remove(tab.id);
    } catch (_) {
      /* tab may already be closed */
    }
  }
}

async function scrapeBusinessWebsiteUrl(websiteUrl, opts = {}) {
  const url = String(websiteUrl || '').trim();
  if (!url) throw new Error('Missing website URL');
  const maxPages = Math.min(Math.max(parseInt(opts.maxPages, 10) || 5, 0), 8);
  const overallMs = Math.min(Math.max(parseInt(opts.timeoutMs, 10) || 28000, 8000), 60000);
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    return await withTimeout(
      (async () => {
        await waitForTabComplete(tab.id, 16000);
        await sleep(700);
        for (const file of WEBSITE_SCRAPE_SCRIPTS) {
          try {
            await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
          } catch (_) {
            /* script may already be injected */
          }
        }
        await sleep(250);
        return await withTimeout(
          new Promise((resolve, reject) => {
            chrome.tabs.sendMessage(
              tab.id,
              { action: 'scrapeBusinessWebsite', maxPages, bulk: true },
              (response) => {
                if (chrome.runtime.lastError) {
                  reject(new Error(chrome.runtime.lastError.message));
                  return;
                }
                if (!response?.success) {
                  reject(new Error(response?.error || 'Website scrape failed'));
                  return;
                }
                resolve(response.detail || {});
              },
            );
          }),
          14000,
          'Website scrape message timed out',
        );
      })(),
      overallMs,
      'Website tab timed out',
    );
  } finally {
    try {
      await chrome.tabs.remove(tab.id);
    } catch (_) {
      /* tab may already be closed */
    }
  }
}

function buildWebsiteEnrichPatchFromDetail(detail, lead) {
  const missing = new Set(lead.missing || []);
  const patch = {};
  const email = String(detail?.email || '').trim().toLowerCase();
  if (email && email !== 'n/a' && missing.has('email')) patch.email = email;
  if (Array.isArray(detail?.emails) && detail.emails.length > 1) patch.emails = detail.emails;
  const phone = String(detail?.phone || '').trim();
  if (phone && phone !== 'N/A' && missing.has('phone')) patch.phone = phone;
  const address = String(detail?.address || '').trim();
  if (address && address !== 'N/A' && missing.has('address')) patch.address = address;
  const city = String(detail?.city || '').trim();
  if (city && missing.has('city')) patch.city = city;
  const state = String(detail?.state || '').trim();
  if (state && missing.has('state')) patch.state = state;
  const zip = String(detail?.zip || detail?.postalCode || '').trim();
  if (zip && missing.has('zip')) patch.zip = zip;
  for (const social of ['facebook', 'instagram', 'twitter', 'linkedin', 'tiktok']) {
    const val = String(detail?.[social] || '').trim();
    if (val && val !== 'N/A' && missing.has(social)) patch[social] = val;
  }
  return patch;
}

async function runParallelPool(items, worker, concurrency) {
  if (!items.length) return [];
  const results = new Array(items.length);
  let nextIndex = 0;
  async function runWorker() {
    while (nextIndex < items.length) {
      const i = nextIndex;
      nextIndex += 1;
      results[i] = await worker(items[i], i);
    }
  }
  const workers = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workers }, runWorker));
  return results;
}

function emitEnrichProgress(payload) {
  try {
    chrome.runtime.sendMessage({ action: 'bulkScrapeProgress', ...payload });
  } catch (_) {
    /* popup may be closed */
  }
}

function needsCompanyEnrichment(company) {
  const mapsUrl = String(company['Google Maps URL'] || '').trim();
  if (!mapsUrl) return false;
  if (!String(company.Website || '').trim()) return true;
  if (!String(company.Address || '').includes(',')) return true;
  if (!String(company.City || '').trim() || !String(company.State || '').trim()) return true;
  return false;
}

function mergeDetailIntoCompany(company, detail) {
  const out = { ...company };
  if (detail.Website && !out.Website) out.Website = detail.Website;
  if (detail.Address && (!out.Address || !out.Address.includes(','))) out.Address = detail.Address;
  if (detail['Phone Number'] && !out['Phone Number']) out['Phone Number'] = detail['Phone Number'];
  if (detail.City && !out.City) out.City = detail.City;
  if (detail.State && !out.State) out.State = detail.State;
  if (out.Address && (!out.City || !out.State)) {
    const geo = parseCityStateSimple(out.Address);
    if (!out.City && geo.city) out.City = geo.city;
    if (!out.State && geo.state) out.State = geo.state;
  }
  return out;
}

function buildReEnrichPatchFromDetail(detail, lead) {
  const patch = {};
  const missing = new Set(lead.missing || []);
  const website = String(detail?.Website || '').trim();
  if (website && missing.has('website')) {
    patch.website = website;
    const domain = hostnameFromWebsite(website);
    if (domain) patch.companyDomain = domain;
  }
  const address = String(detail?.Address || '').trim();
  if (address) {
    const geo = parseCityStateSimple(address);
    if (missing.has('city') && geo.city) patch.city = geo.city;
    if (missing.has('state') && geo.state) patch.state = geo.state;
    if (missing.has('city') && detail?.City) patch.city = detail.City;
    if (missing.has('state') && detail?.State) patch.state = detail.State;
    patch.address = address;
  }
  const phone = String(detail?.['Phone Number'] || '').trim();
  if (phone && missing.has('phone')) patch.phone = phone;
  else if (phone && !lead.phone) patch.phone = phone;
  return patch;
}

async function parallelEnrichCompanies(companies, concurrency = PARALLEL_ENRICH_CONCURRENCY) {
  const updated = companies.map((c) => ({ ...c }));
  const targets = updated
    .map((company, index) => ({ company, index }))
    .filter(({ company }) => needsCompanyEnrichment(company));

  let enrichedCount = 0;
  let completed = 0;

  await runParallelPool(
    targets,
    async ({ company, index }) => {
      try {
        const detail = await scrapeMapsPlaceUrl(company['Google Maps URL']);
        const beforeWebsite = updated[index].Website;
        updated[index] = mergeDetailIntoCompany(updated[index], detail);
        if (updated[index].Website && !beforeWebsite) enrichedCount += 1;
      } catch (_) {
        /* skip failed place */
      }
      completed += 1;
      emitEnrichProgress({
        phase: 'enrich-parallel',
        current: completed,
        total: targets.length,
        businessCount: companies.length,
      });
    },
    concurrency,
  );

  return { companies: updated, enrichedCount };
}

async function parallelReEnrichFolder({
  folderName,
  limit = 150,
  concurrency = PARALLEL_ENRICH_CONCURRENCY,
  workspaceId,
}) {
  const queue = await getReEnrichQueue({ folderName, limit, workspaceId });
  const leads = queue.leads || [];
  if (!leads.length) {
    return {
      updated: 0,
      attempted: 0,
      totalNeeding: 0,
      folderName: queue.folderName || folderName,
      empty: true,
    };
  }
  let updated = 0;
  let completed = 0;

  await runParallelPool(
    leads,
    async (lead) => {
      try {
        const detail = await scrapeMapsPlaceUrl(lead.mapsUrl);
        const patch = buildReEnrichPatchFromDetail(detail, lead);
        if (Object.keys(patch).length) {
          const res = await patchLeadContact({ leadKey: lead.key, patch, workspaceId });
          if (res?.updated) updated += 1;
        }
      } catch (_) {
        /* skip */
      }
      completed += 1;
      emitEnrichProgress({
        phase: 're-enrich-parallel',
        current: completed,
        total: leads.length,
      });
    },
    concurrency,
  );

  return {
    updated,
    attempted: leads.length,
    totalNeeding: queue.totalNeeding || leads.length,
    folderName: queue.folderName || folderName,
  };
}

async function parallelWebsiteEnrichQueue({
  limit = 2000,
  concurrency = PARALLEL_ENRICH_CONCURRENCY,
  workspaceId,
  clearWhenDone = false,
} = {}) {
  const queue = await getWebsiteEnrichQueue({ limit, workspaceId });
  const leads = queue.leads || [];
  if (!leads.length) {
    return {
      updated: 0,
      attempted: 0,
      totalNeeding: 0,
      totalQueued: queue.totalQueued || 0,
      empty: true,
    };
  }

  let updated = 0;
  let completed = 0;
  let started = 0;

  // Keep the MV3 service worker alive during long Directory runs.
  const keepAlive = setInterval(() => {
    try {
      chrome.storage.local.set({ websiteEnrichHeartbeat: Date.now() });
    } catch (_) {
      /* ignore */
    }
  }, 20000);

  emitEnrichProgress({
    phase: 'website-enrich-parallel',
    current: 0,
    total: leads.length,
    started: 0,
  });

  try {
    await runParallelPool(
      leads,
      async (lead) => {
        started += 1;
        emitEnrichProgress({
          phase: 'website-enrich-parallel',
          current: completed,
          started,
          total: leads.length,
        });
        try {
          const detail = await scrapeBusinessWebsiteUrl(lead.website, {
            maxPages: 5,
            timeoutMs: 28000,
          });
          const patch = buildWebsiteEnrichPatchFromDetail(detail, lead);
          if (Object.keys(patch).length) {
            const res = await patchLeadContact({ leadKey: lead.key, patch, workspaceId });
            if (res?.updated) updated += 1;
          }
        } catch (_) {
          /* skip failed / timed-out site */
        }
        completed += 1;
        emitEnrichProgress({
          phase: 'website-enrich-parallel',
          current: completed,
          started,
          total: leads.length,
        });
      },
      concurrency,
    );
  } finally {
    clearInterval(keepAlive);
  }

  if (clearWhenDone) {
    try {
      await clearWebsiteEnrichQueue({ workspaceId });
    } catch (_) {
      /* ignore */
    }
  }

  emitEnrichProgress({
    phase: 'website-enrich-done',
    current: leads.length,
    total: leads.length,
    updated,
    attempted: leads.length,
  });

  return {
    updated,
    attempted: leads.length,
    totalNeeding: queue.totalNeeding || leads.length,
    totalQueued: queue.totalQueued || leads.length,
    empty: false,
  };
}

const BULK_IMPORT_BATCH_SIZE = AdHelloBulkImport.BULK_IMPORT_BATCH_SIZE;

let bulkScrapeJobRunning = false;
let websiteEnrichQueueRunning = false;
let bulkScrapeStopRequested = false;

function emitBulkJobProgress(payload) {
  try {
    chrome.runtime.sendMessage({ action: 'bulkScrapeProgress', ...payload });
  } catch (_) {
    /* popup may be closed */
  }
  chrome.storage.local.set({
    bulkScrapeJob: { ...payload, updatedAt: Date.now() },
  });
}

async function ensureScripts(tabId, files) {
  for (const file of files) {
    try {
      await chrome.scripting.executeScript({ target: { tabId }, files: [file] });
    } catch (_) {
      /* content script may already be present */
    }
  }
}

async function ensureBulkScript(tabId) {
  await ensureScripts(tabId, ['src/address-utils.js', 'src/maps-bulk-scrape.js']);
}

async function ensureZillowBulkScript(tabId) {
  await ensureScripts(tabId, ZILLOW_LISTING_SCRIPTS);
}

async function scrapeZillowListingUrl(listingUrl) {
  const url = String(listingUrl || '').trim();
  if (!url) throw new Error('Missing Zillow listing URL');
  const tab = await chrome.tabs.create({ url, active: false });
  try {
    await waitForTabComplete(tab.id, 28000);
    await sleep(1100);
    await ensureZillowBulkScript(tab.id);
    await sleep(350);
    const response = await sendTabMessage(tab.id, { action: 'zillowBulkScrapeListing' });
    if (!response?.success || !response.lead) {
      throw new Error(response?.error || 'Zillow listing scrape failed');
    }
    return response.lead;
  } finally {
    try {
      await chrome.tabs.remove(tab.id);
    } catch (_) {
      /* tab may already be closed */
    }
  }
}

async function importZillowLeads(leads, folderName, workspaceId, onProgress) {
  let created = 0;
  let updated = 0;
  let failed = 0;
  let folderLabel = folderName;
  let folderKey = '';
  let folderUrl = '';
  const total = leads.length;

  for (let i = 0; i < total; i += 1) {
    const lead = leads[i];
    if (onProgress) {
      onProgress(`Saving listing ${i + 1}/${total}…`);
    }
    try {
      const data = await saveLeadToAdHello(
        {
          ...lead,
          folderName,
          source: 'chrome_extension',
          sourceChannel: lead.sourceChannel || 'zillow',
          forceFolderKey: true,
        },
        { workspaceId },
      );
      if (data?.merged) updated += 1;
      else created += 1;
      if (data?.folderName) folderLabel = data.folderName;
      if (data?.folderKey) folderKey = data.folderKey;
      if (data?.folderUrl) folderUrl = data.folderUrl;
    } catch (_) {
      failed += 1;
    }
  }

  return { created, updated, failed, folderName: folderLabel, folderKey, folderUrl };
}

async function runZillowBulkScrapeJob({ tabId, folderName, scrollAll, workspaceId }) {
  if (bulkScrapeJobRunning) {
    throw new Error('A bulk scrape is already running. Wait for it to finish or reload the extension.');
  }

  bulkScrapeJobRunning = true;
  bulkScrapeStopRequested = false;

  try {
    emitBulkJobProgress({ phase: 'start', folderName, source: 'zillow' });
    await chrome.tabs.update(tabId, { active: true });
    await ensureZillowBulkScript(tabId);

    if (scrollAll) {
      emitBulkJobProgress({ phase: 'scroll', businessCount: 0, scrollAttempts: 0, source: 'zillow' });
      const preload = await sendTabMessage(tabId, { action: 'zillowBulkPreload' });
      if (!preload?.success) {
        throw new Error(
          preload?.reason === 'no_container'
            ? 'Could not find the Zillow results list. Scroll the left list once, then try again.'
            : 'Could not scroll the Zillow results list.',
        );
      }
      if (bulkScrapeStopRequested || preload.stoppedByUser) {
        emitBulkJobProgress({
          phase: 'scroll-stopped',
          businessCount: preload.businessCount || 0,
          source: 'zillow',
        });
      }
    }

    emitBulkJobProgress({ phase: 'extract', source: 'zillow' });
    const listingRes = await sendTabMessage(tabId, { action: 'zillowBulkGetListingUrls' });
    const urls = Array.from(new Set((listingRes?.urls || []).filter(Boolean)));
    if (!urls.length) {
      throw new Error('No Zillow listings found. Open a search results page with property cards visible.');
    }

    emitBulkJobProgress({
      phase: 'enrich-parallel',
      current: 0,
      total: urls.length,
      businessCount: urls.length,
      source: 'zillow',
      message: `Opening ${Math.min(ZILLOW_BULK_CONCURRENCY, urls.length)} listing tabs…`,
    });

    const leads = [];
    let completed = 0;
    let scrapeFailed = 0;

    await runParallelPool(
      urls,
      async (url) => {
        if (bulkScrapeStopRequested) return;
        try {
          const lead = await scrapeZillowListingUrl(url);
          if (lead) leads.push(lead);
        } catch (_) {
          scrapeFailed += 1;
        }
        completed += 1;
        emitBulkJobProgress({
          phase: 'enrich-parallel',
          current: completed,
          total: urls.length,
          businessCount: urls.length,
          source: 'zillow',
        });
      },
      ZILLOW_BULK_CONCURRENCY,
    );

    if (!leads.length) {
      throw new Error(
        scrapeFailed
          ? `Opened ${urls.length} listings but none scraped successfully (Zillow may have blocked the tabs).`
          : 'No listings scraped.',
      );
    }

    emitBulkJobProgress({ phase: 'import', message: `Saving ${leads.length} listings…`, source: 'zillow' });
    const importData = await importZillowLeads(leads, folderName, workspaceId, (msg) => {
      emitBulkJobProgress({ phase: 'import', message: msg, source: 'zillow' });
    });

    const result = {
      companiesCount: leads.length,
      listingUrls: urls.length,
      scrapeFailed,
      ...importData,
      enrichData: null,
      source: 'zillow',
    };
    emitBulkJobProgress({
      phase: 'import-done',
      businessCount: leads.length,
      created: importData.created,
      updated: importData.updated,
      failed: importData.failed,
      folderName: importData.folderName || folderName,
      folderKey: importData.folderKey || '',
      folderUrl: importData.folderUrl || '',
      source: 'zillow',
    });
    emitBulkJobProgress({ phase: 'done', ...result });
    return result;
  } catch (err) {
    emitBulkJobProgress({ phase: 'error', error: err.message || String(err), source: 'zillow' });
    throw err;
  } finally {
    bulkScrapeJobRunning = false;
    bulkScrapeStopRequested = false;
  }
}

function sendTabMessage(tabId, message) {
  return new Promise((resolve, reject) => {
    chrome.tabs.sendMessage(tabId, message, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      resolve(response);
    });
  });
}

async function importCompaniesInBatches(companies, folderName, fileSlug, onProgress, workspaceId) {
  let created = 0;
  let updated = 0;
  let failed = 0;
  let folderLabel = folderName;
  let folderKey = '';
  let folderUrl = '';
  const total = companies.length;

  for (let i = 0; i < total; i += BULK_IMPORT_BATCH_SIZE) {
    const chunk = companies.slice(i, i + BULK_IMPORT_BATCH_SIZE);
    const batchNum = Math.floor(i / BULK_IMPORT_BATCH_SIZE) + 1;
    const batchTotal = Math.ceil(total / BULK_IMPORT_BATCH_SIZE);
    if (onProgress) {
      onProgress(
        `Importing batch ${batchNum}/${batchTotal} (${Math.min(i + chunk.length, total)}/${total} businesses)…`,
      );
    }

    const data = await importCsvToAdHello({
      csvContent: AdHelloBulkImport.companiesToCsv(chunk),
      fileName: `${fileSlug || 'maps-scrape'}-batch-${batchNum}.csv`,
      folderName,
      workspaceId,
    });

    created += data.created || 0;
    updated += data.updated || 0;
    failed += data.failed || 0;
    if (data.folderName) folderLabel = data.folderName;
    if (data.folderKey) folderKey = data.folderKey;
    if (data.folderUrl) folderUrl = data.folderUrl;
  }

  return { created, updated, failed, folderName: folderLabel, folderKey, folderUrl };
}

function slugFromSearchQuery(searchQuery) {
  return String(searchQuery || 'maps-scrape')
    .toLowerCase()
    .replace(/\s+/g, '-')
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 40);
}

async function runBulkScrapeJob({ tabId, folderName, scrollAll, enrichDetails, workspaceId }) {
  if (bulkScrapeJobRunning) {
    throw new Error('A bulk scrape is already running. Wait for it to finish or reload the extension.');
  }

  bulkScrapeJobRunning = true;
  bulkScrapeStopRequested = false;

  try {
    emitBulkJobProgress({ phase: 'start', folderName });

    await chrome.tabs.update(tabId, { active: true });
    await ensureBulkScript(tabId);

    if (scrollAll) {
      emitBulkJobProgress({ phase: 'scroll', businessCount: 0, scrollAttempts: 0 });
      const preload = await sendTabMessage(tabId, { action: 'bulkPreload' });
      if (!preload?.success) {
        throw new Error(
          preload?.reason === 'no_container'
            ? 'Could not find the Maps results list. Try opening the left-side results panel.'
            : 'Could not scroll the results list.',
        );
      }
      if (bulkScrapeStopRequested || preload.stoppedByUser) {
        emitBulkJobProgress({
          phase: 'scroll-stopped',
          businessCount: preload.businessCount || 0,
        });
      }
    }

    emitBulkJobProgress({ phase: 'extract' });
    const extract = await sendTabMessage(tabId, {
      action: 'bulkGetCompanies',
      enrichDetails: false,
    });
    const companies = extract?.companies || [];
    if (!companies.length) {
      throw new Error('No businesses found. Scroll the Maps list manually, then try again.');
    }

    const searchSlug = slugFromSearchQuery(extract?.searchQuery);
    const importData = await importCompaniesInBatches(
      companies,
      folderName,
      searchSlug,
      (msg) => {
        emitBulkJobProgress({ phase: 'import', message: msg });
      },
      workspaceId,
    );

    emitBulkJobProgress({
      phase: 'import-done',
      businessCount: companies.length,
      created: importData.created,
      updated: importData.updated,
      failed: importData.failed,
      folderName: importData.folderName || folderName,
      folderKey: importData.folderKey || '',
      folderUrl: importData.folderUrl || '',
    });

    let enrichData = null;
    const targetFolder = importData.folderName || folderName;
    if (enrichDetails) {
      emitBulkJobProgress({ phase: 're-enrich-start', folderName: targetFolder });
      enrichData = await parallelReEnrichFolder({
        folderName: targetFolder,
        limit: Math.max(companies.length, 150),
        workspaceId,
      });
    }

    const result = {
      companiesCount: companies.length,
      ...importData,
      enrichData,
    };
    emitBulkJobProgress({ phase: 'done', ...result });
    return result;
  } catch (err) {
    emitBulkJobProgress({ phase: 'error', error: err.message || String(err) });
    throw err;
  } finally {
    bulkScrapeJobRunning = false;
    bulkScrapeStopRequested = false;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'SAVE_LEAD') {
    saveLeadToAdHello(message.lead, { workspaceId: message.workspaceId })
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'IMPORT_CSV') {
    importCsvToAdHello(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'GET_SETTINGS') {
    getSettings().then((settings) => sendResponse({ ok: true, settings }));
    return true;
  }

  if (message?.type === 'GET_FOLDERS') {
    apiFetch('/autonomous/folders', {}, message.workspaceId)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'GET_REENRICH_QUEUE') {
    getReEnrichQueue(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'PATCH_LEAD') {
    patchLeadContact({ leadKey: message.leadKey, patch: message.patch })
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'FIND_LOYALTY_PROGRAM') {
    const tabId = Number(message.tabId) || Number(_sender?.tab?.id);
    if (!tabId) {
      sendResponse({ ok: false, error: 'No active tab to scan.' });
      return true;
    }
    findLoyaltyProgramOnTab(tabId)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'PARALLEL_ENRICH_COMPANIES') {
    parallelEnrichCompanies(message.companies, message.concurrency)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'PARALLEL_REENRICH_FOLDER') {
    parallelReEnrichFolder(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'GET_WEBSITE_ENRICH_QUEUE') {
    getWebsiteEnrichQueue(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'GET_PROSPECTING_LIBRARY') {
    apiFetch('/autonomous/library', {}, message.workspaceId)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'SAVE_FB_GROUP') {
    apiFetch(
      '/autonomous/fb-groups',
      {
        method: 'POST',
        body: JSON.stringify({
          url: message.url,
          title: message.title || '',
          note: message.note || '',
          category: message.category || '',
          location: message.location || '',
          privacy: message.privacy || '',
          memberCount: message.memberCount,
          memberCountLabel: message.memberCountLabel || '',
          lastPosted: message.lastPosted || '',
          adminContact: message.adminContact || '',
          noteText: message.noteText || message.note || '',
          tags: message.tags || '',
        }),
      },
      message.workspaceId,
    )
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'PARALLEL_WEBSITE_ENRICH_QUEUE') {
    if (websiteEnrichQueueRunning) {
      sendResponse({ ok: false, error: 'Website enrich is already running.' });
      return true;
    }
    websiteEnrichQueueRunning = true;
    parallelWebsiteEnrichQueue(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }))
      .finally(() => {
        websiteEnrichQueueRunning = false;
      });
    return true;
  }

  if (message?.type === 'RUN_BULK_SCRAPE') {
    const runner = message.source === 'zillow' ? runZillowBulkScrapeJob : runBulkScrapeJob;
    runner(message)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }

  if (message?.type === 'BULK_SCRAPE_STOP') {
    bulkScrapeStopRequested = true;
    if (message?.tabId) {
      sendTabMessage(message.tabId, { action: 'bulkStopPreload' }).catch(() => {});
      sendTabMessage(message.tabId, { action: 'zillowBulkStopPreload' }).catch(() => {});
    }
    sendResponse({ ok: true });
    return true;
  }

  if (message?.type === 'GET_BULK_SCRAPE_STATUS') {
    chrome.storage.local.get('bulkScrapeJob').then(({ bulkScrapeJob }) => {
      sendResponse({ ok: true, job: bulkScrapeJob || null, running: bulkScrapeJobRunning });
    });
    return true;
  }
});
