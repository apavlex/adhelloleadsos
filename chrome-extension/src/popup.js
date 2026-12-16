const form = document.getElementById('leadForm');
const importForm = document.getElementById('importForm');
const bulkForm = document.getElementById('bulkForm');
const statusEl = document.getElementById('status');
const importStatusEl = document.getElementById('importStatus');
const bulkStatusEl = document.getElementById('bulkStatus');
const bulkProgressEl = document.getElementById('bulkProgress');
const bulkMapsHintEl = document.getElementById('bulkMapsHint');
const platformLabel = document.getElementById('platformLabel');
const saveTypeLabel = document.getElementById('saveTypeLabel');
const setupNotice = document.getElementById('setupNotice');
const saveBtn = document.getElementById('saveBtn');
const saveBtnTop = document.getElementById('saveBtnTop');
const openOptions = document.getElementById('openOptions');
const panelSave = document.getElementById('panelSave');
const panelImport = document.getElementById('panelImport');
const panelBulk = document.getElementById('panelBulk');
const panelLibrary = document.getElementById('panelLibrary');
const workspaceSelect = document.getElementById('workspaceSelect');
const workspaceThemeRow = document.getElementById('workspaceThemeRow');
const showSaveLeadFabEl = document.getElementById('showSaveLeadFab');
const findLoyaltyBtn = document.getElementById('findLoyaltyBtn');
const loyaltyStatusEl = document.getElementById('loyaltyStatus');
const EXT_VERSION = '1.9.16';
const PARALLEL_LABEL = '5 at a time';

let bulkRunning = false;
let bulkStopRequested = false;
let reEnrichRunning = false;
let websiteEnrichRunning = false;
let cachedSettings = null;
let lastLoyaltyResult = null;

document.getElementById('extVersion').textContent = `v${EXT_VERSION}`;

openOptions.addEventListener('click', (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

showSaveLeadFabEl?.addEventListener('change', async () => {
  await chrome.storage.sync.set({ showSaveLeadFab: !!showSaveLeadFabEl.checked });
});

document.querySelectorAll('.popup-tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => {
    const tab = tabBtn.getAttribute('data-tab');
    document.querySelectorAll('.popup-tab').forEach((b) => {
      b.classList.toggle('popup-tab--active', b === tabBtn);
    });
    panelSave.classList.toggle('hidden', tab !== 'save');
    if (panelLibrary) panelLibrary.classList.toggle('hidden', tab !== 'library');
    panelBulk.classList.toggle('hidden', tab !== 'bulk');
    panelImport.classList.toggle('hidden', tab !== 'import');
    if (tab === 'bulk') {
      refreshBulkMapsHint();
      refreshWebsiteQueueHint({ autoStart: true });
    }
    if (tab === 'library') {
      loadLibraryPanel();
    }
    if (tab === 'save') {
      detectActiveFacebookGroup();
    }
  });
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.action !== 'bulkScrapeProgress') return;
  if (message?.phase === 'import' && message.message && bulkProgressEl) {
    bulkProgressEl.textContent = message.message;
    bulkProgressEl.classList.add('bulk-progress--active');
    return;
  }
  if (message?.phase === 'import-done' && bulkProgressEl) {
    bulkProgressEl.textContent =
      message.source === 'zillow'
        ? `Saved ${message.businessCount || 0} Zillow listings to “${message.folderName || 'folder'}”.`
        : `Saved ${message.businessCount || 0} leads to “${message.folderName || 'folder'}”. Fetching websites…`;
    bulkProgressEl.classList.add('bulk-progress--active');
    return;
  }
  if (message?.phase === 'extract' && bulkProgressEl) {
    bulkProgressEl.textContent =
      message.source === 'zillow'
        ? 'Collecting Zillow listing links from the results list…'
        : 'Extracting business data from results list…';
    bulkProgressEl.classList.add('bulk-progress--active');
    return;
  }
  if (message?.phase === 're-enrich-start' && bulkProgressEl) {
    bulkProgressEl.textContent = `Leads saved — fetching websites (${PARALLEL_LABEL})…`;
    bulkProgressEl.classList.add('bulk-progress--active');
    return;
  }
  if (!bulkProgressEl) return;
  if (message?.phase === 'enrich-parallel') {
    bulkProgressEl.textContent =
      message.source === 'zillow'
        ? `Opening listing tabs for agent cards… ${message.current || 0}/${message.total || 0}`
        : `Fetching websites (${PARALLEL_LABEL})… ${message.current || 0}/${message.total || 0}`;
  } else if (message?.phase === 're-enrich-parallel') {
    bulkProgressEl.textContent = `Re-enriching (${PARALLEL_LABEL})… ${message.current || 0}/${message.total || 0}`;
  } else if (message?.phase === 'website-enrich-parallel') {
    bulkProgressEl.textContent = `Scraping websites (${PARALLEL_LABEL})… ${message.current || 0}/${message.total || 0}`;
  } else if (message.phase === 'enrich') {
    bulkProgressEl.textContent = `Fetching websites… ${message.current || 0}/${message.total || 0}`;
  } else {
    const noun = message.source === 'zillow' ? 'listings' : 'businesses';
    bulkProgressEl.textContent = `Scrolling… ${message.businessCount || 0} ${noun} loaded (${message.scrollAttempts || 0} scrolls)`;
  }
  bulkProgressEl.classList.add('bulk-progress--active');
});

function setStatus(msg, type = '') {
  statusEl.textContent = msg;
  statusEl.className = `status${type ? ` status--${type}` : ''}`;
}

function setLoyaltyStatus(msg, type = '') {
  if (!loyaltyStatusEl) return;
  loyaltyStatusEl.textContent = msg;
  loyaltyStatusEl.className = `status loyalty-status${type ? ` status--${type}` : ''}`;
}

function loyaltyFieldsFromResult(result) {
  if (!result) return {};
  return {
    loyaltyProgram: result.found ? 'yes' : 'no',
    hasLoyaltyProgram: !!result.found,
    loyaltyProgramEvidence: String(result.evidence || '').slice(0, 500),
    loyaltyProgramUrl: String(result.url || '').slice(0, 2000),
    loyaltyProgramCheckedAt: new Date().toISOString(),
  };
}

function formatLoyaltyResult(result) {
  if (!result) return '';
  if (result.found) {
    const extra = [result.evidence, result.url].filter(Boolean).join('\n');
    return extra ? `Found\n${extra}` : 'Found';
  }
  return 'Not found — no on-site loyalty program';
}

function setBulkStatus(msg, type = '') {
  if (!bulkStatusEl) return;
  bulkStatusEl.textContent = msg;
  bulkStatusEl.className = `status${type ? ` status--${type}` : ''}`;
}

function isGoogleMapsUrl(url) {
  const u = String(url || '').toLowerCase();
  return u.includes('google.com/maps') || u.includes('maps.google.com');
}

function isGoogleMapsSearchUrl(url) {
  const u = String(url || '').toLowerCase();
  return u.includes('/maps/search') || (u.includes('google.com/maps') && u.includes('search?'));
}

function isZillowUrl(url) {
  const u = String(url || '').toLowerCase();
  return u.includes('zillow.com');
}

function isZillowSearchUrl(url) {
  if (!isZillowUrl(url)) return false;
  const u = String(url || '').toLowerCase();
  if (u.includes('/homedetails/')) return false;
  if (u.includes('/profile/') || u.includes('/agent/')) return false;
  return (
    u.includes('/homes') ||
    u.includes('/for_sale') ||
    u.includes('/for_rent') ||
    u.includes('/sold') ||
    /zillow\.com\/[a-z0-9-]+-[a-z]{2}/i.test(u)
  );
}

function detectBulkSource(url) {
  if (isGoogleMapsUrl(url)) return 'maps';
  if (isZillowSearchUrl(url) || (isZillowUrl(url) && !String(url || '').toLowerCase().includes('/homedetails/'))) {
    return 'zillow';
  }
  return '';
}

function parsePriceInput(raw) {
  const n = parseInt(String(raw || '').replace(/[^\d]/g, ''), 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatReviewsField(lead) {
  if (!lead) return '';
  let rating = parseFloat(lead.totalScore || lead.rating || 0);
  let count = parseInt(lead.reviewsCount || lead.reviews || 0, 10) || 0;
  if (!count && lead.note) {
    const fromNote = String(lead.note).match(/(\d[\d,]*)\s*reviews?\b/i);
    if (fromNote) count = parseInt(fromNote[1].replace(/,/g, ''), 10) || 0;
  }
  const parts = [];
  if (Number.isFinite(rating) && rating > 0) parts.push(`${rating}★`);
  if (count > 0) parts.push(`${count.toLocaleString()} review${count === 1 ? '' : 's'}`);
  return parts.join(' · ');
}

function parseReviewsField(raw) {
  const s = String(raw || '').trim();
  if (!s) return { totalScore: 0, reviewsCount: 0 };
  const ratingMatch = s.match(/([\d.]+)\s*★/);
  const countMatch = s.match(/([\d,]+)\s*reviews?\b/i);
  const totalScore = ratingMatch ? parseFloat(ratingMatch[1]) : parseFloat(s) || 0;
  const reviewsCount = countMatch ? parseInt(countMatch[1].replace(/,/g, ''), 10) : 0;
  return {
    totalScore: Number.isFinite(totalScore) ? totalScore : 0,
    reviewsCount: Number.isFinite(reviewsCount) ? reviewsCount : 0,
  };
}

function enrichPayloadGeo(payload) {
  if (window.AdHelloListingHelpers?.enrichLeadGeo) {
    return window.AdHelloListingHelpers.enrichLeadGeo({ ...payload });
  }
  if (window.AdHelloAddressUtils?.parseCityState) {
    const raw = payload.address && payload.address !== 'N/A' ? payload.address : payload.title || '';
    const parsed = window.AdHelloAddressUtils.parseCityState(raw);
    if (!payload.city && parsed.city) payload.city = parsed.city;
    if (!payload.state && parsed.state) payload.state = parsed.state;
    if ((!payload.address || payload.address === 'N/A') && parsed.street) payload.address = parsed.street;
    const zipMatch = String(raw).match(/\b(\d{5})(?:-\d{4})?\b/);
    if (zipMatch && !payload.zip && !payload.postalCode) {
      payload.zip = zipMatch[1];
      payload.postalCode = zipMatch[1];
    }
  }
  return payload;
}

function buildListingPayload(base, formEl) {
  if (!base?.listing && !base?.jobType && !base?.listingType) return {};
  const price = parsePriceInput(formEl.price.value);
  const beds = formEl.beds.value !== '' ? parseFloat(formEl.beds.value) : null;
  const baths = formEl.baths.value !== '' ? parseFloat(formEl.baths.value) : null;
  const sqft = formEl.sqft.value !== '' ? parseInt(formEl.sqft.value, 10) : null;
  const listing = {
    ...(base.listing || {}),
    source: base.listing?.source || base.sourceChannel || 'chrome_extension',
    price: price ?? base.listing?.price ?? null,
    beds: beds ?? base.listing?.beds ?? null,
    baths: baths ?? base.listing?.baths ?? null,
    sqft: sqft ?? base.listing?.sqft ?? null,
  };
  return {
    jobType: base.jobType || base.listingType || 'real_estate',
    sourceType: base.sourceType,
    listing,
  };
}

async function getActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) throw new Error('No active tab');
  return tab;
}

function detectActiveSiteLabel(url) {
  const u = String(url || '').toLowerCase();
  if (isGoogleMapsUrl(url)) return 'Google Maps';
  if (u.includes('yelp.com')) return 'Yelp';
  if (u.includes('yellowpages.com')) return 'Yellow Pages';
  if (u.includes('bbb.org')) return 'BBB';
  if (u.includes('tripadvisor.com')) return 'TripAdvisor';
  if (u.includes('angi.com')) return 'Angi';
  if (u.includes('homeadvisor.com')) return 'HomeAdvisor';
  if (u.includes('thumbtack.com')) return 'Thumbtack';
  if (u.includes('linkedin.com')) return 'LinkedIn';
  if (u.includes('facebook.com')) return 'Facebook';
  if (u.includes('instagram.com')) return 'Instagram';
  if (u.includes('zillow.com')) return 'Zillow';
  if (/^https?:\/\//i.test(u) && !u.includes('google.com') && !u.includes('chrome://')) {
    return 'Business website';
  }
  return '';
}

function syncBulkEnrichUi(source) {
  const row = document.getElementById('bulkEnrichDetailsRow');
  const label = document.getElementById('bulkEnrichDetailsLabel');
  const checkbox = document.getElementById('bulkEnrichDetails');
  if (!row || !label || !checkbox) return;
  if (source === 'zillow') {
    row.style.display = 'none';
    checkbox.checked = false;
    label.innerHTML =
      'Zillow always opens each listing in a background tab to grab the agent card (name / phone / email when shown).';
  } else {
    row.style.display = '';
    label.innerHTML =
      'After import, fetch websites in parallel (<strong>5 Maps tabs</strong> at once)';
  }
}

async function refreshBulkMapsHint() {
  if (!bulkMapsHintEl) return;
  try {
    const tab = await getActiveTab();
    const site = detectActiveSiteLabel(tab.url);
    const bulkSource = detectBulkSource(tab.url);
    syncBulkEnrichUi(bulkSource);
    if (bulkSource === 'maps') {
      bulkMapsHintEl.textContent = 'Connected to Google Maps — ready to bulk scrape this results list.';
      bulkMapsHintEl.className = 'bulk-maps-hint bulk-maps-hint--ready';
    } else if (bulkSource === 'zillow') {
      bulkMapsHintEl.textContent =
        'Connected to Zillow — ready to bulk scrape listings (opens each home in a tab for the agent card).';
      bulkMapsHintEl.className = 'bulk-maps-hint bulk-maps-hint--ready';
    } else if (site) {
      bulkMapsHintEl.textContent = `${site} — bulk scrape works on Google Maps or Zillow search results. Use Save lead here, or Import CSV.`;
      bulkMapsHintEl.className = 'bulk-maps-hint bulk-maps-hint--warn';
    } else {
      bulkMapsHintEl.textContent =
        'Open Google Maps or a Zillow homes search first. Other sites: Save lead or Import CSV.';
      bulkMapsHintEl.className = 'bulk-maps-hint bulk-maps-hint--warn';
    }
  } catch (_) {
    bulkMapsHintEl.textContent = 'Could not detect the active tab.';
    bulkMapsHintEl.className = 'bulk-maps-hint bulk-maps-hint--warn';
  }
}

function setBulkButtonsRunning(running, asStop = false) {
  const buttons = [document.getElementById('bulkRunBtnTop')].filter(Boolean);
  buttons.forEach((btn) => {
    btn.disabled = false;
    btn.classList.toggle('btn-stop', running && asStop);
    if (running && asStop) {
      btn.textContent = 'Stop scrolling';
    } else if (running) {
      btn.textContent = 'Working…';
      btn.disabled = true;
    } else {
      btn.textContent = 'Scrape & import to AdHello';
      btn.classList.remove('btn-stop');
    }
  });
}

async function getActiveTabLead() {
  const tab = await getActiveTab();

  const scripts = [
    'src/address-utils.js',
    'src/website-utils.js',
    'src/website-scrape.js',
    'src/listing-helpers.js',
    'src/listing-extractors.js',
    'src/extractors.js',
  ];
  for (const file of scripts) {
    try {
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: [file] });
    } catch (_) {
      /* content script may already be present */
    }
  }

  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => {
      if (!window.AdHelloExtractors) return null;
      return window.AdHelloExtractors.extractLeadFromPage();
    },
  });

  return { tab, lead: result };
}

function cleanAddress(raw) {
  if (window.AdHelloAddressUtils && typeof window.AdHelloAddressUtils.cleanAddress === 'function') {
    return window.AdHelloAddressUtils.cleanAddress(raw);
  }
  return String(raw || '')
    .replace(/[\uE000-\uF8FF\u200B-\u200D\uFEFF]/g, '')
    .replace(/^[^\dA-Za-z#]+/, '')
    .trim();
}

function formatSourceChannelLabel(sourceChannel) {
  const key = String(sourceChannel || '').trim().toLowerCase();
  if (!key) return '';
  const labels = {
    yelp: 'Yelp',
    google_maps: 'Google Maps',
    chrome_extension_maps_bulk: 'Google Maps',
    yellowpages: 'Yellow Pages',
    bbb: 'BBB',
    tripadvisor: 'TripAdvisor',
    angi: 'Angi',
    homeadvisor: 'HomeAdvisor',
    thumbtack: 'Thumbtack',
    linkedin_company: 'LinkedIn Company',
    linkedin_profile: 'LinkedIn Profile',
    facebook: 'Facebook',
    instagram: 'Instagram',
    groupon: 'Groupon',
    craigslist: 'Craigslist',
    nextdoor: 'Nextdoor',
    houzz: 'Houzz',
    business_website: 'Business Website',
    web: 'Business Website',
  };
  if (labels[key]) return labels[key];
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

const emailListEl = document.getElementById('emailList');
const emailScanStatusEl = document.getElementById('emailScanStatus');
/** Every email found for this lead, in display order; the Email field holds the main one. */
let foundEmails = [];
const emailSourcePages = new Map();

function looksLikeEmail(v) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(v || '').trim());
}

function mainEmail() {
  return String(form.email.value || '').trim().toLowerCase();
}

function addFoundEmails(list, page) {
  let added = 0;
  (list || []).forEach((raw) => {
    const email = String(raw || '').trim().toLowerCase();
    if (!looksLikeEmail(email) || foundEmails.includes(email)) return;
    foundEmails.push(email);
    if (page) emailSourcePages.set(email, page);
    added++;
  });
  return added;
}

function renderEmailList() {
  if (!emailListEl) return;
  const main = mainEmail();
  const shown = main && looksLikeEmail(main) && !foundEmails.includes(main) ? [main, ...foundEmails] : foundEmails;
  if (shown.length < 2) {
    emailListEl.classList.add('hidden');
    emailListEl.innerHTML = '';
    return;
  }
  emailListEl.classList.remove('hidden');
  emailListEl.innerHTML = '';
  const title = document.createElement('p');
  title.className = 'email-list__title';
  title.textContent = `${shown.length} emails · all are saved to the lead`;
  emailListEl.appendChild(title);
  shown.forEach((email) => {
    const row = document.createElement('div');
    row.className = 'email-list__row';
    const addr = document.createElement('span');
    addr.className = 'email-list__addr';
    addr.textContent = email;
    const page = emailSourcePages.get(email);
    addr.title = page ? `Found on ${page}` : email;
    row.appendChild(addr);
    if (email === main) {
      const badge = document.createElement('span');
      badge.className = 'email-list__badge';
      badge.textContent = 'Main';
      row.appendChild(badge);
    } else {
      const makeMain = document.createElement('button');
      makeMain.type = 'button';
      makeMain.className = 'email-list__btn';
      makeMain.textContent = 'Make main';
      makeMain.addEventListener('click', () => {
        if (main && looksLikeEmail(main) && !foundEmails.includes(main)) foundEmails.unshift(main);
        form.email.value = email;
        renderEmailList();
      });
      row.appendChild(makeMain);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'email-list__btn email-list__btn--remove';
    remove.textContent = '×';
    remove.title = 'Don’t save this email';
    remove.setAttribute('aria-label', `Remove ${email}`);
    remove.addEventListener('click', () => {
      foundEmails = foundEmails.filter((e) => e !== email);
      if (email === main) form.email.value = foundEmails[0] || '';
      renderEmailList();
    });
    row.appendChild(remove);
    emailListEl.appendChild(row);
  });
}

function setEmailScanStatus(text) {
  if (!emailScanStatusEl) return;
  emailScanStatusEl.textContent = text || '';
  emailScanStatusEl.classList.toggle('hidden', !text);
}

/** Check Contact / About / Team pages on the open site for more emails. */
async function scanSiteForEmails(tab) {
  setEmailScanStatus('Checking Contact, About & Team pages for more emails…');
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: async () => {
        if (!window.AdHelloWebsiteScrape?.collectSiteEmails) return null;
        return window.AdHelloWebsiteScrape.collectSiteEmails({ maxPages: 5 });
      },
    });
    if (!result) {
      setEmailScanStatus('');
      return;
    }
    let added = 0;
    (result.emails || []).forEach((row) => {
      added += addFoundEmails([row.email], row.page);
    });
    if (!mainEmail() && foundEmails[0]) form.email.value = foundEmails[0];
    renderEmailList();
    const pages = (result.pagesChecked || []).length;
    const checked = `Checked ${pages} other page${pages === 1 ? '' : 's'} on this site`;
    setEmailScanStatus(added ? `${checked} · ${added} more email${added === 1 ? '' : 's'} found` : `${checked} · no other emails`);
  } catch (_) {
    setEmailScanStatus('');
  }
}

form.email.addEventListener('input', renderEmailList);

function fillForm(lead, defaultFolderName) {
  if (!lead) return;
  form.title.value = lead.title || '';
  const sourceKey = String(lead.sourceChannel || '').trim();
  if (form.sourceChannel) form.sourceChannel.value = sourceKey;
  if (form.sourceChannelDisplay) {
    form.sourceChannelDisplay.value = formatSourceChannelLabel(sourceKey) || '';
  }
  form.price.value =
    lead.listingPrice != null
      ? `$${Number(lead.listingPrice).toLocaleString()}`
      : lead.listing?.price != null
        ? `$${Number(lead.listing.price).toLocaleString()}`
        : '';
  form.beds.value = lead.listingBeds ?? lead.listing?.beds ?? '';
  form.baths.value = lead.listingBaths ?? lead.listing?.baths ?? '';
  form.sqft.value = lead.listingSqft ?? lead.listing?.sqft ?? '';
  form.note.value = lead.note || '';
  form.address.value =
    lead.address && lead.address !== 'N/A' ? cleanAddress(lead.address) : '';
  form.city.value = lead.city || '';
  form.state.value = lead.state || '';
  if (form.zip) form.zip.value = lead.zip || lead.postalCode || '';
  form.website.value = lead.website && lead.website !== 'N/A' ? lead.website : '';
  form.email.value = lead.email && lead.email !== 'N/A' ? lead.email : '';
  foundEmails = [];
  emailSourcePages.clear();
  addFoundEmails([form.email.value, ...(Array.isArray(lead.emails) ? lead.emails : [])]);
  if (!form.email.value && foundEmails[0]) form.email.value = foundEmails[0];
  renderEmailList();
  form.phone.value = lead.phone && lead.phone !== 'N/A' ? lead.phone : '';
  if (form.facebook) form.facebook.value = lead.facebook && lead.facebook !== 'N/A' ? lead.facebook : '';
  if (form.instagram) form.instagram.value = lead.instagram && lead.instagram !== 'N/A' ? lead.instagram : '';
  if (form.twitter) form.twitter.value = lead.twitter && lead.twitter !== 'N/A' ? lead.twitter : '';
  if (form.linkedin) form.linkedin.value = lead.linkedin && lead.linkedin !== 'N/A' ? lead.linkedin : '';
  if (form.tiktok) form.tiktok.value = lead.tiktok && lead.tiktok !== 'N/A' ? lead.tiktok : '';
  const socialDetails = document.getElementById('socialDetails');
  if (socialDetails) {
    const hasSocial = [lead.facebook, lead.instagram, lead.twitter, lead.linkedin, lead.tiktok].some(
      (v) => v && v !== 'N/A',
    );
    socialDetails.open = hasSocial;
  }
  form.reviews.value = formatReviewsField(lead);

  const listingDetails = document.getElementById('listingDetails');
  if (listingDetails) {
    const hasListing = !!(
      form.price.value ||
      form.beds.value ||
      form.baths.value ||
      form.sqft.value ||
      lead.listingType === 'products' ||
      lead.jobType === 'products' ||
      lead.listingType === 'real_estate' ||
      lead.jobType === 'real_estate'
    );
    listingDetails.open = hasListing;
  }

  const listingLabel =
    lead.listingType === 'products' || lead.jobType === 'products'
      ? 'Product listing'
      : lead.listingType === 'real_estate' || lead.jobType === 'real_estate'
        ? 'Real estate listing'
        : '';
  if (listingLabel) {
    saveTypeLabel.textContent = listingLabel;
    saveTypeLabel.classList.remove('hidden');
  } else {
    saveTypeLabel.textContent = '';
    saveTypeLabel.classList.add('hidden');
  }
}

function getSelectedWorkspaceId() {
  return workspaceSelect?.value || cachedSettings?.workspaceId || 'default';
}

const saveFolderPicker = {
  select: () => document.getElementById('folderSelect'),
  wrap: () => document.getElementById('saveFolderNewWrap'),
  input: () => form?.folderName || null,
  allowDefault: true,
};
const bulkFolderPicker = {
  select: () => document.getElementById('bulkFolderSelect'),
  wrap: () => document.getElementById('bulkFolderNewWrap'),
  input: () => bulkForm?.bulkFolderName || null,
  allowDefault: false,
};
const importFolderPicker = {
  select: () => document.getElementById('importFolderSelect'),
  wrap: () => document.getElementById('importFolderNewWrap'),
  input: () => importForm?.importFolderName || null,
  allowDefault: false,
};
const folderPickers = [saveFolderPicker, bulkFolderPicker, importFolderPicker];

function wireFolderPickers() {
  if (!window.AdHelloFolderPicker) return;
  folderPickers.forEach((picker) => {
    picker.select()?.addEventListener('change', () => {
      window.AdHelloFolderPicker.syncNew(picker.select(), picker.wrap(), picker.input());
    });
  });
}

function renderFolderPicker(picker, folders, preferredName) {
  if (!window.AdHelloFolderPicker) return;
  window.AdHelloFolderPicker.render(picker.select(), folders, {
    preferredName,
    allowDefault: picker.allowDefault,
    defaultLabel: 'Default folder',
    wrap: picker.wrap(),
    input: picker.input(),
  });
}

async function rememberFolderChoice(workspaceId, name) {
  const folderName = String(name || '').trim();
  if (!folderName) return;
  const wid = workspaceId || 'default';
  const stored = await chrome.storage.local.get('lastFolderByWorkspace');
  const map = { ...(stored.lastFolderByWorkspace || {}), [wid]: folderName };
  await chrome.storage.local.set({ lastFolderByWorkspace: map });
}

async function loadFolderPickers(workspaceId, preferredName) {
  const wid = workspaceId || 'default';
  let remembered = '';
  try {
    const stored = await chrome.storage.local.get('lastFolderByWorkspace');
    remembered = (stored.lastFolderByWorkspace || {})[wid] || '';
  } catch (_) {
    remembered = '';
  }
  let folders = [];
  try {
    const res = await chrome.runtime.sendMessage({ type: 'GET_FOLDERS', workspaceId: wid });
    if (res?.ok) folders = res.data?.folders || [];
  } catch (_) {
    folders = [];
  }
  const preferred = remembered || preferredName || '';
  folderPickers.forEach((picker) => renderFolderPicker(picker, folders, preferred));
}

function folderNameFrom(picker) {
  if (!window.AdHelloFolderPicker) return String(picker.input()?.value || '').trim();
  return window.AdHelloFolderPicker.chosenName(picker.select(), picker.input());
}

function folderErrorFrom(picker) {
  if (!window.AdHelloFolderPicker) {
    return folderNameFrom(picker) || picker.allowDefault ? '' : 'Choose a folder.';
  }
  return window.AdHelloFolderPicker.selectionError(picker.select(), picker.input(), {
    allowDefault: picker.allowDefault,
  });
}

async function persistWorkspaceSelection(workspaceId) {
  const wid = String(workspaceId || '').trim();
  if (!wid) return;
  await chrome.storage.sync.set({ workspaceId: wid });
  if (cachedSettings) cachedSettings.workspaceId = wid;
}

async function loadWorkspacePicker(settings) {
  if (!workspaceSelect || !window.AdHelloTheme) return settings;
  cachedSettings = { ...settings };

  try {
    const data = await window.AdHelloTheme.fetchWorkspaces(settings);
    const activeId = data.activeWorkspaceId || settings.workspaceId || 'default';
    window.AdHelloTheme.renderWorkspaceSelect(workspaceSelect, data.workspaces, activeId);
    workspaceThemeRow?.classList.remove('hidden');

    const active =
      data.workspaces.find((w) => w.id === activeId) ||
      data.workspaces[0] ||
      null;
    if (active) {
      window.AdHelloTheme.applyWorkspaceTheme(active);
    } else {
      await window.AdHelloTheme.fetchAndApplyTheme({ ...settings, workspaceId: activeId });
    }

    if (data.requiresEmail && data.workspaces.length <= 1) {
      setupNotice.classList.remove('hidden');
      setupNotice.innerHTML =
        'Add your <strong>AdHello login email</strong> in <a href="#" id="openOptionsEmail">Settings</a> to switch workspaces (e.g. Flooring).';
      document.getElementById('openOptionsEmail')?.addEventListener('click', (e) => {
        e.preventDefault();
        chrome.runtime.openOptionsPage();
      });
    }

    if (activeId !== settings.workspaceId) {
      await persistWorkspaceSelection(activeId);
    }
    return { ...settings, workspaceId: activeId };
  } catch (_) {
    window.AdHelloTheme.renderWorkspaceSelect(
      workspaceSelect,
      [{ id: settings.workspaceId, name: settings.workspaceId }],
      settings.workspaceId,
    );
    workspaceThemeRow?.classList.remove('hidden');
    await window.AdHelloTheme.fetchAndApplyTheme(settings);
    return settings;
  }
}

workspaceSelect?.addEventListener('change', async () => {
  const wid = getSelectedWorkspaceId();
  await persistWorkspaceSelection(wid);
  const nextSettings = { ...(cachedSettings || {}), workspaceId: wid };
  cachedSettings = nextSettings;
  const ws = await window.AdHelloTheme.fetchAndApplyTheme(nextSettings);
  const swatch = document.getElementById('workspaceThemeSwatch');
  if (swatch && ws?.accentColor) swatch.style.backgroundColor = ws.accentColor;
  await loadFolderPickers(wid, nextSettings.defaultFolderName || '');
});

async function init() {
  const settingsRes = await chrome.runtime.sendMessage({ type: 'GET_SETTINGS' });
  let settings = settingsRes?.settings || {};
  const hasKey = !!settings.apiKey;
  const defaultFolderName = settings.defaultFolderName || '';
  setupNotice.classList.toggle('hidden', hasKey);

  if (showSaveLeadFabEl) {
    showSaveLeadFabEl.checked = settings.showSaveLeadFab !== false;
  }

  if (window.AdHelloTheme && hasKey) {
    settings = await loadWorkspacePicker(settings);
  } else if (window.AdHelloTheme && settings) {
    await window.AdHelloTheme.fetchAndApplyTheme(settings);
  }

  if (hasKey) {
    await loadFolderPickers(settings.workspaceId || 'default', defaultFolderName);
  } else {
    folderPickers.forEach((picker) => renderFolderPicker(picker, [], defaultFolderName));
  }

  refreshBulkMapsHint();
  refreshWebsiteQueueHint({ autoStart: true });

  try {
    const { tab, lead } = await getActiveTabLead();
    const onMapsSearch =
      isGoogleMapsUrl(tab.url) &&
      (isGoogleMapsSearchUrl(tab.url) ||
        !lead?.title ||
        /^(results?|search)$/i.test(String(lead.title || '').trim()) ||
        /find local businesses/i.test(String(lead?.address || '')));
    const onZillowSearch = isZillowSearchUrl(tab.url);

    if (onMapsSearch) {
      platformLabel.textContent = 'Maps search results — use Bulk scrape to import the full list.';
      document.querySelector('.popup-tab[data-tab="bulk"]')?.click();
      return;
    }
    if (onZillowSearch) {
      platformLabel.textContent = 'Zillow search results — use Bulk scrape to open each listing for agent contacts.';
      document.querySelector('.popup-tab[data-tab="bulk"]')?.click();
      return;
    }

    const platform = lead?.sourceChannel || 'current page';
    platformLabel.textContent = lead
      ? `From ${formatSourceChannelLabel(platform) || platform.replace(/_/g, ' ')} · ${new URL(tab.url).hostname}`
      : 'Open a supported listing, profile, or business page to auto-fill.';
    fillForm(lead, defaultFolderName);
    if (lead && lead.sourceChannel === 'business_website') scanSiteForEmails(tab);
    await detectActiveFacebookGroup();
  } catch (err) {
    platformLabel.textContent = 'Could not read this page. Save from this popup, or enable the on-page button in Settings.';
    setStatus(err.message, 'error');
    await detectActiveFacebookGroup().catch(() => {});
  }
}

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  setStatus('');

  const title = form.title.value.trim();
  if (!title) {
    setStatus('Title is required.', 'error');
    return;
  }

  const saveButtons = [saveBtn, saveBtnTop].filter(Boolean);
  saveButtons.forEach((btn) => {
    btn.disabled = true;
    btn.textContent = 'Saving…';
  });

  let saveSucceeded = false;

  try {
    const { lead: base } = await getActiveTabLead();
    const reviews = parseReviewsField(form.reviews.value);
    const payload = enrichPayloadGeo({
      ...(base || {}),
      ...buildListingPayload(base, form),
      title,
      note: form.note.value.trim(),
      address: form.address.value.trim() || 'N/A',
      city: form.city.value.trim(),
      state: form.state.value.trim(),
      zip: form.zip?.value?.trim() || base?.zip || base?.postalCode || '',
      postalCode: form.zip?.value?.trim() || base?.postalCode || base?.zip || '',
      website: form.website.value.trim() || 'N/A',
      email: form.email.value.trim() || 'N/A',
      emails: Array.from(new Set([mainEmail(), ...foundEmails].filter(looksLikeEmail))),
      phone: form.phone.value.trim() || 'N/A',
      facebook: form.facebook?.value?.trim() || base?.facebook || 'N/A',
      instagram: form.instagram?.value?.trim() || base?.instagram || 'N/A',
      twitter: form.twitter?.value?.trim() || base?.twitter || 'N/A',
      linkedin: form.linkedin?.value?.trim() || base?.linkedin || 'N/A',
      tiktok: form.tiktok?.value?.trim() || base?.tiktok || 'N/A',
      totalScore: reviews.totalScore || base?.totalScore || 0,
      reviewsCount: reviews.reviewsCount || base?.reviewsCount || 0,
      url: base?.url || '',
      categoryName: base?.categoryName || undefined,
      reviewSnippets: base?.reviewSnippets || undefined,
      sponsored: typeof base?.sponsored === 'boolean' ? base.sponsored : undefined,
      source: 'chrome_extension',
      sourceChannel: String(form.sourceChannel?.value || base?.sourceChannel || '').trim(),
      ...loyaltyFieldsFromResult(lastLoyaltyResult),
    });
    const folderError = folderErrorFrom(saveFolderPicker);
    if (folderError) {
      setStatus(folderError, 'error');
      return;
    }
    const folderName = folderNameFrom(saveFolderPicker);
    if (folderName) payload.folderName = folderName;

    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_LEAD',
      lead: payload,
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Save failed');
    const folderNote =
      res.data?.folderName && res.data?.folderUrl
        ? ` · Open ${res.data.folderName} folder in AdHello`
        : res.data?.folderName
          ? ` · ${res.data.folderName} folder`
          : '';
    const mergeNote =
      res.data?.merged && res.data?.folderApplied === false
        ? ' · Updated existing lead (kept in current folder)'
        : res.data?.merged
          ? ' · Updated existing lead'
          : '';
    setStatus(`Saved (${res.data?.key || 'ok'})${mergeNote}${folderNote}`, 'success');
    saveSucceeded = true;
    if (folderName) {
      await rememberFolderChoice(getSelectedWorkspaceId(), res.data?.folderName || folderName);
    }
    saveButtons.forEach((btn) => {
      btn.textContent = 'Saved';
    });
    setTimeout(() => {
      saveButtons.forEach((btn) => {
        btn.textContent = 'Save';
      });
    }, 2500);
  } catch (err) {
    setStatus(err.message || 'Save failed', 'error');
  } finally {
    saveButtons.forEach((btn) => {
      btn.disabled = false;
      if (!saveSucceeded) btn.textContent = 'Save';
    });
  }
});

findLoyaltyBtn?.addEventListener('click', async () => {
  setLoyaltyStatus('Scanning this site…');
  findLoyaltyBtn.disabled = true;
  findLoyaltyBtn.textContent = 'Scanning…';
  try {
    const tab = await getActiveTab();
    const res = await chrome.runtime.sendMessage({ type: 'FIND_LOYALTY_PROGRAM', tabId: tab.id });
    if (!res?.ok) throw new Error(res?.error || 'Scan failed');
    lastLoyaltyResult = res.data || { found: false, evidence: '', url: tab.url || '' };
    setLoyaltyStatus(formatLoyaltyResult(lastLoyaltyResult), lastLoyaltyResult.found ? 'success' : '');
    const title = form.title.value.trim();
    if (!title) {
      setStatus('Enter a title, then Save to mark this lead.', 'error');
      return;
    }
    form.requestSubmit();
  } catch (err) {
    lastLoyaltyResult = null;
    setLoyaltyStatus(err.message || 'Scan failed', 'error');
  } finally {
    findLoyaltyBtn.disabled = false;
    findLoyaltyBtn.textContent = 'Find loyalty rewards';
  }
});

async function runBulkScrapeSubmit(e) {
  e.preventDefault();
  if (reEnrichRunning || websiteEnrichRunning) return;
  if (bulkRunning) {
    bulkStopRequested = true;
    try {
      const tab = await getActiveTab();
      await chrome.runtime.sendMessage({ type: 'BULK_SCRAPE_STOP', tabId: tab.id });
    } catch (_) {
      /* ignore */
    }
    if (bulkProgressEl) bulkProgressEl.textContent = 'Stopping scroll…';
    return;
  }

  setBulkStatus('');
  if (bulkProgressEl) {
    bulkProgressEl.textContent = '';
    bulkProgressEl.classList.remove('bulk-progress--active');
  }

  const folderError = folderErrorFrom(bulkFolderPicker);
  const folderName = folderNameFrom(bulkFolderPicker);
  const scrollAll = !!bulkForm.bulkScrollAll?.checked;
  const enrichDetails = !!bulkForm.bulkEnrichDetails?.checked;
  if (folderError) {
    setBulkStatus(folderError, 'error');
    return;
  }

  bulkRunning = true;
  bulkStopRequested = false;
  setBulkButtonsRunning(true, scrollAll);

  try {
    const tab = await getActiveTab();
    const bulkSource = detectBulkSource(tab.url);
    if (!bulkSource) {
      throw new Error('Open a Google Maps or Zillow search results page first.');
    }

    const res = await chrome.runtime.sendMessage({
      type: 'RUN_BULK_SCRAPE',
      tabId: tab.id,
      folderName,
      scrollAll,
      enrichDetails: bulkSource === 'zillow' ? false : enrichDetails,
      source: bulkSource === 'zillow' ? 'zillow' : 'maps',
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Bulk scrape failed');

    const data = res.data || {};
    const parts = [`${data.created || 0} new`];
    if (data.updated) parts.push(`${data.updated} updated`);
    if (data.failed) parts.push(`${data.failed} failed`);
    if (data.scrapeFailed) parts.push(`${data.scrapeFailed} listing tabs failed`);
    const enrichNote =
      bulkSource === 'maps' && enrichDetails && data.enrichData?.updated
        ? ` · ${data.enrichData.updated} websites backfilled`
        : bulkSource === 'maps' && enrichDetails && data.enrichData?.empty
          ? ' · websites already complete'
          : bulkSource === 'zillow'
            ? ' · agent cards scraped from listing pages when shown'
            : '';
    const folderLabel = data.folderName || folderName;
    const noun = bulkSource === 'zillow' ? 'listings' : 'businesses';
    setBulkStatus(
      `Imported ${data.companiesCount || 0} ${noun} (${parts.join(', ')}) into “${folderLabel}”.${enrichNote} Check Pipeline → Folders.`,
      'success',
    );
    await rememberFolderChoice(getSelectedWorkspaceId(), folderLabel);
    await loadFolderPickers(getSelectedWorkspaceId(), folderLabel);
    if (bulkProgressEl) bulkProgressEl.textContent = '';
  } catch (err) {
    setBulkStatus(err.message || 'Bulk scrape failed', 'error');
  } finally {
    bulkRunning = false;
    bulkStopRequested = false;
    setBulkButtonsRunning(false);
  }
}

bulkForm?.addEventListener('submit', runBulkScrapeSubmit);

async function runReEnrichFolder() {
  if (bulkRunning || reEnrichRunning || websiteEnrichRunning) return;

  const folderError = folderErrorFrom(bulkFolderPicker);
  const folderName = folderNameFrom(bulkFolderPicker);
  if (folderError) {
    setBulkStatus(folderError, 'error');
    return;
  }

  reEnrichRunning = true;
  setBulkStatus('');
  const reEnrichBtn = document.getElementById('bulkReEnrichBtn');
  if (reEnrichBtn) {
    reEnrichBtn.disabled = true;
    reEnrichBtn.textContent = 'Re-enriching…';
  }

  try {
    if (bulkProgressEl) {
      bulkProgressEl.textContent = `Loading folder queue…`;
      bulkProgressEl.classList.add('bulk-progress--active');
    }

    const res = await chrome.runtime.sendMessage({
      type: 'PARALLEL_REENRICH_FOLDER',
      folderName,
      limit: 150,
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Re-enrich failed');

    const data = res.data || {};
    if (data.empty) {
      setBulkStatus(`No leads in “${folderName}” need website or city/state backfill.`, 'success');
      if (bulkProgressEl) bulkProgressEl.textContent = '';
      return;
    }
    const updated = data.updated || 0;
    const attempted = data.attempted || 0;
    const remaining = Math.max(0, (data.totalNeeding || attempted) - updated);
    setBulkStatus(
      `Re-enriched ${updated} of ${attempted} leads in “${data.folderName || folderName}” (${PARALLEL_LABEL}).${remaining ? ` Run again for any that timed out.` : ''}`,
      'success',
    );
    if (bulkProgressEl) bulkProgressEl.textContent = '';
  } catch (err) {
    setBulkStatus(err.message || 'Re-enrich failed', 'error');
  } finally {
    reEnrichRunning = false;
    if (reEnrichBtn) {
      reEnrichBtn.disabled = false;
      reEnrichBtn.textContent = 'Re-enrich folder (websites & domains)';
    }
  }
}

document.getElementById('bulkReEnrichBtn')?.addEventListener('click', runReEnrichFolder);

async function runWebsiteEnrichQueue() {
  if (bulkRunning || reEnrichRunning || websiteEnrichRunning) return;

  websiteEnrichRunning = true;
  setBulkStatus('');
  const btn = document.getElementById('bulkWebsiteEnrichBtn');
  const prevLabel = btn ? btn.textContent : '';
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Scraping websites…';
  }

  try {
    if (bulkProgressEl) {
      bulkProgressEl.textContent = 'Loading pipeline website queue…';
      bulkProgressEl.classList.add('bulk-progress--active');
    }

    const res = await chrome.runtime.sendMessage({
      type: 'PARALLEL_WEBSITE_ENRICH_QUEUE',
      limit: 2000,
      workspaceId: getSelectedWorkspaceId(),
      clearWhenDone: true,
    });
    if (!res?.ok) throw new Error(res?.error || 'Website enrich failed');

    const data = res.data || {};
    if (data.empty) {
      setBulkStatus(
        'No website queue. In AdHello Directory, select listings → Scrape websites (or Pipeline → Enrich leads), then open Bulk here or click Scrape websites again.',
        'success',
      );
      if (bulkProgressEl) bulkProgressEl.textContent = '';
      return;
    }
    const updated = data.updated || 0;
    const attempted = data.attempted || 0;
    setBulkStatus(
      `Website enrich: updated ${updated} of ${attempted} leads (${PARALLEL_LABEL}). Refresh Pipeline if columns look stale.`,
      'success',
    );
    if (bulkProgressEl) bulkProgressEl.textContent = '';
  } catch (err) {
    setBulkStatus(err.message || 'Website enrich failed', 'error');
  } finally {
    websiteEnrichRunning = false;
    if (btn) {
      btn.disabled = false;
      btn.textContent = prevLabel || 'Process website queue (pipeline)';
    }
  }
}

document.getElementById('bulkWebsiteEnrichBtn')?.addEventListener('click', runWebsiteEnrichQueue);

async function refreshWebsiteQueueHint(opts) {
  const btn = document.getElementById('bulkWebsiteEnrichBtn');
  if (!btn) return;
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'GET_WEBSITE_ENRICH_QUEUE',
      limit: 2000,
      workspaceId: getSelectedWorkspaceId(),
    });
    const count = res?.ok ? Number(res.data?.count || 0) : 0;
    if (count > 0) {
      btn.textContent = `Process website queue (${count})`;
      btn.classList.add('btn-accent');
      if (opts && opts.autoStart && !bulkRunning && !reEnrichRunning && !websiteEnrichRunning) {
        void runWebsiteEnrichQueue();
      }
    } else {
      btn.textContent = 'Process website queue (pipeline)';
      btn.classList.remove('btn-accent');
    }
  } catch (_) {
    /* ignore */
  }
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsText(file);
  });
}

importForm?.addEventListener('submit', async (e) => {
  e.preventDefault();
  importStatusEl.textContent = '';
  importStatusEl.className = 'status';

  const folderError = folderErrorFrom(importFolderPicker);
  const folderName = folderNameFrom(importFolderPicker);
  const file = importForm.importFile.files && importForm.importFile.files[0];
  if (folderError) {
    importStatusEl.textContent = folderError;
    importStatusEl.className = 'status status--error';
    return;
  }
  if (!file) {
    importStatusEl.textContent = 'Choose a CSV file.';
    importStatusEl.className = 'status status--error';
    return;
  }

  const importBtn = document.getElementById('importBtn');
  const importBtnTop = document.getElementById('importBtnTop');
  const importButtons = [importBtn, importBtnTop].filter(Boolean);
  importButtons.forEach((btn) => {
    btn.disabled = true;
    btn.textContent = 'Importing…';
  });

  try {
    const csvContent = await readFileAsText(file);
    const res = await chrome.runtime.sendMessage({
      type: 'IMPORT_CSV',
      csvContent,
      fileName: file.name || 'import.csv',
      folderName,
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Import failed');
    const data = res.data || {};
    const savedFolder = data.folderName || folderName;
    importStatusEl.textContent = `Imported ${data.created || 0} lead(s) into “${savedFolder}”.`;
    importStatusEl.className = 'status status--success';
    importForm.importFile.value = '';
    await rememberFolderChoice(getSelectedWorkspaceId(), savedFolder);
    await loadFolderPickers(getSelectedWorkspaceId(), savedFolder);
  } catch (err) {
    importStatusEl.textContent = err.message || 'Import failed';
    importStatusEl.className = 'status status--error';
  } finally {
    importButtons.forEach((btn) => {
      btn.disabled = false;
      btn.textContent = 'Import list to AdHello';
    });
  }
});

let libraryCache = null;
let libraryActiveTabUrl = '';
let libraryUsedCache = { scripts: {}, bookmarks: {} };
const LIBRARY_USED_STORAGE_KEY = 'adhelloLibraryUsed';

function libraryUsedWorkspaceKey() {
  return String(getSelectedWorkspaceId() || 'default').trim() || 'default';
}

function libraryItemId(kind, item, fallbackIdx) {
  if (!item) return `${kind}:${fallbackIdx}`;
  const raw = item.id != null && String(item.id).trim() ? String(item.id).trim() : '';
  if (raw) return `${kind}:${raw}`;
  const title = String(item.title || item.hook || '').trim().slice(0, 80);
  const body = String(item.body || item.content || '').trim().slice(0, 120);
  return `${kind}:${title}|${body}` || `${kind}:${fallbackIdx}`;
}

async function loadLibraryUsedCache() {
  try {
    const store = await chrome.storage.local.get(LIBRARY_USED_STORAGE_KEY);
    const all =
      store && store[LIBRARY_USED_STORAGE_KEY] && typeof store[LIBRARY_USED_STORAGE_KEY] === 'object'
        ? store[LIBRARY_USED_STORAGE_KEY]
        : {};
    const bucket = all[libraryUsedWorkspaceKey()] || {};
    libraryUsedCache = {
      scripts: bucket.scripts && typeof bucket.scripts === 'object' ? bucket.scripts : {},
      bookmarks: bucket.bookmarks && typeof bucket.bookmarks === 'object' ? bucket.bookmarks : {},
    };
  } catch (_) {
    libraryUsedCache = { scripts: {}, bookmarks: {} };
  }
  return libraryUsedCache;
}

async function persistLibraryUsedCache() {
  try {
    const store = await chrome.storage.local.get(LIBRARY_USED_STORAGE_KEY);
    const all =
      store && store[LIBRARY_USED_STORAGE_KEY] && typeof store[LIBRARY_USED_STORAGE_KEY] === 'object'
        ? { ...store[LIBRARY_USED_STORAGE_KEY] }
        : {};
    all[libraryUsedWorkspaceKey()] = {
      scripts: libraryUsedCache.scripts || {},
      bookmarks: libraryUsedCache.bookmarks || {},
    };
    await chrome.storage.local.set({ [LIBRARY_USED_STORAGE_KEY]: all });
  } catch (_) {}
}

function isLibraryItemUsed(kind, id) {
  const map = kind === 'bookmark' ? libraryUsedCache.bookmarks : libraryUsedCache.scripts;
  return !!(map && map[id]);
}

function availableLibraryScripts() {
  const list = Array.isArray(libraryCache && libraryCache.scripts) ? libraryCache.scripts : [];
  return list
    .map((s, i) => ({ item: s, id: libraryItemId('script', s, i), idx: i }))
    .filter((row) => !isLibraryItemUsed('script', row.id));
}

function availableLibraryBookmarks() {
  const list = Array.isArray(libraryCache && libraryCache.bookmarks) ? libraryCache.bookmarks : [];
  return list
    .map((b, i) => ({ item: b, id: libraryItemId('bookmark', b, i), idx: i }))
    .filter((row) => !isLibraryItemUsed('bookmark', row.id));
}

function usedLibraryItems() {
  const scripts = Object.values(libraryUsedCache.scripts || {}).map((s) => ({
    ...s,
    kind: 'script',
  }));
  const bookmarks = Object.values(libraryUsedCache.bookmarks || {}).map((b) => ({
    ...b,
    kind: 'bookmark',
  }));
  return scripts
    .concat(bookmarks)
    .sort((a, b) => String(b.usedAt || '').localeCompare(String(a.usedAt || '')));
}

async function markLibraryItemUsed(kind, item, idx) {
  if (kind !== 'script' && kind !== 'bookmark') return;
  const id = libraryItemId(kind, item, idx);
  const body =
    kind === 'script'
      ? String((item && item.body) || '')
      : String(
          (item && (item.content || [item.hook, item.cta].filter(Boolean).join('\n\n'))) || '',
        );
  const entry = {
    id,
    sourceId: item && item.id != null ? String(item.id) : '',
    title:
      kind === 'script'
        ? String((item && item.title) || 'Script')
        : String((item && (item.hook || body || 'Post')) || 'Post').slice(0, 80),
    body,
    categoryLabel:
      kind === 'script'
        ? String((item && item.categoryLabel) || '')
        : String((item && item.platform) || 'post'),
    usedAt: new Date().toISOString(),
  };
  if (kind === 'script') libraryUsedCache.scripts[id] = entry;
  else libraryUsedCache.bookmarks[id] = entry;
  await persistLibraryUsedCache();
}

async function restoreLibraryItem(kind, id) {
  if (kind === 'script' && libraryUsedCache.scripts[id]) delete libraryUsedCache.scripts[id];
  else if (kind === 'bookmark' && libraryUsedCache.bookmarks[id]) delete libraryUsedCache.bookmarks[id];
  await persistLibraryUsedCache();
}

function escapeHtml(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function setLibraryStatus(msg, type) {
  const el = document.getElementById('libraryStatus');
  if (!el) return;
  el.textContent = msg || '';
  el.className = `status${type ? ` status--${type}` : ''}`;
}

function copyLibraryTextFallback(value) {
  const ta = document.createElement('textarea');
  ta.value = value;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
  document.body.appendChild(ta);
  ta.focus();
  ta.select();
  ta.setSelectionRange(0, value.length);
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(ta);
  }
  if (!ok) throw new Error('Could not copy');
}

async function copyLibraryText(text) {
  const value = String(text || '');
  if (!value) throw new Error('Nothing to copy');
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch (_) {
      /* fall through — popup contexts often need execCommand */
    }
  }
  copyLibraryTextFallback(value);
}

function renderLibraryScripts() {
  const host = document.getElementById('libraryScripts');
  if (!host) return;
  const rows = availableLibraryScripts();
  if (!rows.length) {
    host.innerHTML =
      '<p class="import-hint">No unused scripts left. Open <strong>Used</strong> to restore one, or wait for new pack updates.</p>';
    return;
  }
  host.innerHTML = rows
    .map((row) => {
      const s = row.item;
      const body = String(s.body || '');
      return (
        `<article class="library-card" data-kind="script" data-id="${escapeHtml(row.id)}" data-idx="${row.idx}">` +
        `<p class="library-card__meta">${escapeHtml(s.categoryLabel || '')}</p>` +
        `<p class="library-card__title">${escapeHtml(s.title || 'Script')}</p>` +
        `<p class="library-card__body">${escapeHtml(body)}</p>` +
        `<div class="library-card__actions"><button type="button" class="js-lib-copy" data-copy="${encodeURIComponent(body)}">Copy</button></div>` +
        `</article>`
      );
    })
    .join('');
}

function renderLibraryBookmarks() {
  const host = document.getElementById('libraryBookmarks');
  if (!host) return;
  const rows = availableLibraryBookmarks();
  if (!rows.length) {
    host.innerHTML =
      '<p class="import-hint">No unused bookmarks. Bookmark ideas on /social-posts, or restore from <strong>Used</strong>.</p>';
    return;
  }
  host.innerHTML = rows
    .map((row) => {
      const b = row.item;
      const body = String(b.content || [b.hook, b.cta].filter(Boolean).join('\n\n') || '');
      return (
        `<article class="library-card" data-kind="bookmark" data-id="${escapeHtml(row.id)}" data-idx="${row.idx}">` +
        `<p class="library-card__meta">${escapeHtml(b.platform || 'post')}</p>` +
        `<p class="library-card__title">${escapeHtml((b.hook || body || 'Post').slice(0, 80))}</p>` +
        `<p class="library-card__body">${escapeHtml(body)}</p>` +
        `<div class="library-card__actions"><button type="button" class="js-lib-copy" data-copy="${encodeURIComponent(body)}">Copy</button></div>` +
        `</article>`
      );
    })
    .join('');
}

function renderLibraryUsed() {
  const host = document.getElementById('libraryUsed');
  if (!host) return;
  const items = usedLibraryItems();
  if (!items.length) {
    host.innerHTML =
      '<p class="import-hint">Nothing used yet. Copy a script or bookmark and it moves here so you don’t reuse it by accident.</p>';
    return;
  }
  host.innerHTML = items
    .map((item) => {
      const body = String(item.body || '');
      const when = item.usedAt ? String(item.usedAt).slice(0, 10) : '';
      return (
        `<article class="library-card" data-kind="used" data-used-kind="${escapeHtml(item.kind)}" data-id="${escapeHtml(item.id)}">` +
        `<p class="library-card__meta">${escapeHtml(
          (item.kind === 'script' ? 'Script' : 'Bookmark') +
            (item.categoryLabel ? ` · ${item.categoryLabel}` : '') +
            (when ? ` · Used ${when}` : ''),
        )}</p>` +
        `<p class="library-card__title">${escapeHtml(item.title || 'Used item')}</p>` +
        `<p class="library-card__body">${escapeHtml(body)}</p>` +
        `<div class="library-card__actions">` +
        `<button type="button" class="js-lib-copy" data-copy="${encodeURIComponent(body)}">Copy again</button>` +
        `<button type="button" class="js-lib-restore">Restore</button>` +
        `</div></article>`
      );
    })
    .join('');
}

function renderLibraryGroups(groups) {
  const host = document.getElementById('libraryGroups');
  if (!host) return;
  if (!groups || !groups.length) {
    host.innerHTML =
      '<p class="import-hint">No saved groups yet. Open a group and tap Save this group, or add one on /fb-groups.</p>';
    return;
  }
  const sorted = groups.slice().sort((a, b) => {
    const ba = a && (a.bookmarked === true || a.bookmarked === 1) ? 1 : 0;
    const bb = b && (b.bookmarked === true || b.bookmarked === 1) ? 1 : 0;
    if (bb !== ba) return bb - ba;
    return 0;
  });
  host.innerHTML = sorted
    .map((g, i) => {
      const url = String(g.url || '');
      const members =
        g.memberCountLabel ||
        (g.memberCount != null ? `${Number(g.memberCount).toLocaleString()} members` : '');
      const latestNote =
        (Array.isArray(g.notes) && g.notes[0] && g.notes[0].text) || g.note || '';
      const tags = Array.isArray(g.tags) ? g.tags : [];
      const bookmarked = g.bookmarked === true || g.bookmarked === 1;
      const metaBits = [
        bookmarked ? 'Bookmarked' : '',
        g.category || 'Facebook Group',
        members,
        g.privacy,
        tags.length ? tags.map((t) => '#' + t).join(' ') : '',
        g.lastPosted ? `Posted ${g.lastPosted}` : '',
        g.adminContact ? `Admin ${g.adminContact}` : '',
      ].filter(Boolean);
      const origIdx = groups.indexOf(g);
      return (
        `<article class="library-card" data-kind="group" data-idx="${origIdx >= 0 ? origIdx : i}">` +
        `<p class="library-card__meta">${escapeHtml(metaBits.join(' · '))}</p>` +
        `<p class="library-card__title">${escapeHtml(g.title || 'Group')}</p>` +
        (latestNote
          ? `<p class="library-card__body">${escapeHtml(String(latestNote).slice(0, 220))}${String(latestNote).length > 220 ? '…' : ''}</p>`
          : '') +
        (g.location ? `<p class="library-card__body">${escapeHtml(g.location)}</p>` : '') +
        `<div class="library-card__actions">` +
        `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">Open</a>` +
        `<button type="button" class="js-lib-copy" data-copy="${encodeURIComponent(url)}">Copy URL</button>` +
        `</div></article>`
      );
    })
    .join('');
}

function libraryTextForCard(card) {
  if (!card || !libraryCache) return '';
  const kind = card.getAttribute('data-kind');
  if (kind === 'used') {
    const id = card.getAttribute('data-id');
    const usedKind = card.getAttribute('data-used-kind');
    const map = usedKind === 'bookmark' ? libraryUsedCache.bookmarks : libraryUsedCache.scripts;
    return (map && map[id] && map[id].body) || '';
  }
  const idx = Number(card.getAttribute('data-idx'));
  if (!Number.isFinite(idx) || idx < 0) return '';
  if (kind === 'script') {
    const s = (libraryCache.scripts || [])[idx];
    return (s && s.body) || '';
  }
  if (kind === 'bookmark') {
    const b = (libraryCache.bookmarks || [])[idx];
    if (!b) return '';
    return b.content || [b.hook, b.cta].filter(Boolean).join('\n\n');
  }
  if (kind === 'group') {
    const g = (libraryCache.groups || [])[idx];
    return (g && g.url) || '';
  }
  return '';
}

function flashCopyButton(btn, ok) {
  if (!btn) return;
  const previous = btn.textContent;
  clearTimeout(btn._copyFlashTimer);
  btn.classList.toggle('is-copied', !!ok);
  btn.classList.toggle('is-copy-failed', !ok);
  btn.textContent = ok ? 'Copied!' : 'Failed';
  btn._copyFlashTimer = setTimeout(() => {
    btn.classList.remove('is-copied', 'is-copy-failed');
    btn.textContent = previous;
  }, 1600);
}

function libraryStatusCounts() {
  const scriptsLeft = availableLibraryScripts().length;
  const bookmarksLeft = availableLibraryBookmarks().length;
  const usedCount = usedLibraryItems().length;
  const groups = (libraryCache && libraryCache.groups) || [];
  return `${scriptsLeft} scripts · ${bookmarksLeft} bookmarks · ${usedCount} used · ${groups.length} groups`;
}

async function refreshLibraryPanels(activeSection) {
  renderLibraryScripts();
  renderLibraryBookmarks();
  renderLibraryUsed();
  renderLibraryGroups((libraryCache && libraryCache.groups) || []);
  bindLibraryCopyClicks(document.getElementById('libraryScripts'));
  bindLibraryCopyClicks(document.getElementById('libraryBookmarks'));
  bindLibraryCopyClicks(document.getElementById('libraryUsed'));
  bindLibraryCopyClicks(document.getElementById('libraryGroups'));
  bindLibraryRestoreClicks(document.getElementById('libraryUsed'));
  setLibraryStatus(libraryStatusCounts());
  if (activeSection) showLibrarySection(activeSection);
}

function bindLibraryRestoreClicks(root) {
  if (!root) return;
  root.querySelectorAll('.js-lib-restore').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.library-card');
      if (!card) return;
      const kind = card.getAttribute('data-used-kind');
      const id = card.getAttribute('data-id');
      await restoreLibraryItem(kind, id);
      await refreshLibraryPanels('used');
      setLibraryStatus('Restored to library', 'success');
    });
  });
}

function bindLibraryCopyClicks(root) {
  if (!root) return;
  root.querySelectorAll('.js-lib-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const card = btn.closest('.library-card');
      let text = '';
      const encoded = btn.getAttribute('data-copy');
      if (encoded) {
        try {
          text = decodeURIComponent(encoded);
        } catch (_) {
          text = '';
        }
      }
      if (!text) text = libraryTextForCard(card);
      try {
        await copyLibraryText(text);
        flashCopyButton(btn, true);
        const kind = card && card.getAttribute('data-kind');
        if (kind === 'script' || kind === 'bookmark') {
          const idx = Number(card.getAttribute('data-idx'));
          const list = kind === 'script' ? libraryCache.scripts || [] : libraryCache.bookmarks || [];
          const item = Number.isFinite(idx) ? list[idx] : null;
          if (item) {
            await markLibraryItemUsed(kind, item, idx);
            await refreshLibraryPanels(kind === 'script' ? 'scripts' : 'bookmarks');
            setLibraryStatus('Copied — moved to Used', 'success');
            return;
          }
        }
        setLibraryStatus('Copied — paste into Facebook', 'success');
      } catch (err) {
        flashCopyButton(btn, false);
        setLibraryStatus(err.message || 'Could not copy', 'error');
      }
    });
  });
}

function showLibrarySection(which) {
  document.querySelectorAll('.library-subtab').forEach((b) => {
    b.classList.toggle('library-subtab--active', b.getAttribute('data-lib') === which);
  });
  const scripts = document.getElementById('libraryScripts');
  const bookmarks = document.getElementById('libraryBookmarks');
  const used = document.getElementById('libraryUsed');
  const groups = document.getElementById('libraryGroups');
  if (scripts) scripts.classList.toggle('hidden', which !== 'scripts');
  if (bookmarks) bookmarks.classList.toggle('hidden', which !== 'bookmarks');
  if (used) used.classList.toggle('hidden', which !== 'used');
  if (groups) groups.classList.toggle('hidden', which !== 'groups');
}

async function detectActiveFacebookGroup() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  const url = String((tab && tab.url) || '');
  libraryActiveTabUrl = url;
  let isGroup = false;
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, '').toLowerCase();
    isGroup =
      (h === 'facebook.com' || h === 'm.facebook.com' || h === 'web.facebook.com') &&
      /\/groups\//i.test(u.pathname);
  } catch (_) {
    isGroup = false;
  }
  const bar = document.getElementById('saveGroupBar');
  if (bar) bar.classList.toggle('hidden', !isGroup);
  if (isGroup) {
    hydrateSaveGroupFields(url).catch(function () {});
  }
  return { isGroup, url, title: (tab && tab.title) || '', tabId: tab && tab.id };
}

function normalizeGroupUrlKey(url) {
  try {
    const u = new URL(url);
    const m = u.pathname.match(/\/groups\/([^/?#]+)/i);
    return m ? m[1].toLowerCase() : String(url || '').toLowerCase();
  } catch (_) {
    return String(url || '').toLowerCase();
  }
}

function latestNoteFromGroup(g) {
  if (!g) return '';
  if (Array.isArray(g.notes) && g.notes.length && g.notes[0].text) return String(g.notes[0].text);
  return String(g.note || '');
}

async function hydrateSaveGroupFields(url) {
  const noteEl = document.getElementById('saveGroupLatestNote');
  const tagsPreview = document.getElementById('saveGroupTagsPreview');
  const tagsInput = document.getElementById('saveGroupTags');
  try {
    const res = await chrome.runtime.sendMessage({
      type: 'GET_PROSPECTING_LIBRARY',
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) return;
    const groups = (res.data && res.data.groups) || [];
    const key = normalizeGroupUrlKey(url);
    const match = groups.find((g) => normalizeGroupUrlKey(g.url) === key);
    if (!match) {
      if (noteEl) {
        noteEl.textContent = '';
        noteEl.classList.add('hidden');
      }
      if (tagsPreview) {
        tagsPreview.textContent = '';
        tagsPreview.classList.add('hidden');
      }
      return;
    }
    const latest = latestNoteFromGroup(match);
    if (noteEl) {
      if (latest) {
        noteEl.textContent = 'Latest note: ' + latest.slice(0, 280) + (latest.length > 280 ? '…' : '');
        noteEl.classList.remove('hidden');
      } else {
        noteEl.textContent = '';
        noteEl.classList.add('hidden');
      }
    }
    const tags = Array.isArray(match.tags) ? match.tags : [];
    if (tagsPreview) {
      if (tags.length) {
        tagsPreview.textContent = tags.map((t) => '#' + t).join('  ');
        tagsPreview.classList.remove('hidden');
      } else {
        tagsPreview.textContent = '';
        tagsPreview.classList.add('hidden');
      }
    }
    if (tagsInput && !String(tagsInput.value || '').trim() && tags.length) {
      tagsInput.value = tags.join(', ');
    }
  } catch (_) {}
}

function scrapeFbGroupMetaInPage() {
  function cleanTitle(raw) {
    let t = String(raw || '').trim();
    t = t.replace(/^\(\d+\)\s*/, '');
    t = t.replace(/\s*[|·•]\s*Groups\s*[|·•]\s*Facebook\s*$/i, '');
    t = t.replace(/\s*[|·•]\s*Facebook\s*$/i, '');
    t = t.replace(/\s*[|·•]\s*Groups\s*$/i, '');
    return t.trim();
  }
  function isJunkTitle(raw) {
    const s = cleanTitle(raw).toLowerCase();
    if (!s) return true;
    return /^(notifications?|facebook|home|watch|marketplace|menu|friends|feeds?|groups?|search|reels|gaming|messages?|inbox|profile|settings|login|log in)$/i.test(
      s,
    );
  }
  function titleFromPath() {
    try {
      const m = location.pathname.match(/\/groups\/([^/?#]+)/i);
      if (!m) return '';
      const slug = decodeURIComponent(m[1]).replace(/[-_]+/g, ' ').trim();
      if (/^\d+$/.test(slug)) return '';
      return slug.replace(/\b\w/g, (c) => c.toUpperCase());
    } catch (_) {
      return '';
    }
  }
  const candidates = [];
  const og = document.querySelector('meta[property="og:title"]');
  if (og && og.getAttribute('content')) candidates.push(og.getAttribute('content'));
  document.querySelectorAll('h1').forEach((el) => {
    if (el && el.textContent) candidates.push(el.textContent);
  });
  candidates.push(document.title || '');
  let title = '';
  for (let i = 0; i < candidates.length; i += 1) {
    const cleaned = cleanTitle(candidates[i]);
    if (cleaned && !isJunkTitle(cleaned)) {
      title = cleaned;
      break;
    }
  }
  if (!title) title = titleFromPath();
  const text = String((document.body && document.body.innerText) || '').slice(0, 80000);
  let memberCount = null;
  let memberCountLabel = '';
  const memberMatch = text.match(/([\d][\d,]*(?:\.\d+)?)\s*([KkMm])?\s*\+?\s*members?\b/);
  if (memberMatch) {
    let n = Number(String(memberMatch[1]).replace(/,/g, ''));
    if (Number.isFinite(n)) {
      if (/k/i.test(memberMatch[2] || '')) n *= 1000;
      if (/m/i.test(memberMatch[2] || '')) n *= 1000000;
      memberCount = Math.round(n);
      memberCountLabel = memberMatch[0].replace(/\s+/g, ' ').trim();
    }
  }
  let privacy = '';
  if (/\bPublic\s+group\b/i.test(text)) privacy = 'public';
  else if (/\bPrivate\s+group\b/i.test(text)) privacy = 'private';
  let lastPosted = '';
  // Prefer relative Facebook timestamps — absolute "Sep 20" often matches events/upcoming UI.
  const relativeMatch = text.match(
    /\b((?:\d+\s*(?:min|mins|minute|minutes|hr|hrs|hour|hours|d|day|days|w|week|weeks)\s*ago)|Yesterday(?:\s+at\s+\d{1,2}:\d{2}\s*[AP]M)?)\b/i,
  );
  if (relativeMatch) {
    lastPosted = relativeMatch[1].replace(/\s+/g, ' ').trim().slice(0, 80);
  } else {
    const absoluteMatch = text.match(
      /\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,?\s+\d{4})?(?:\s+at\s+\d{1,2}:\d{2}\s*[AP]M)?)\b/i,
    );
    if (absoluteMatch) lastPosted = absoluteMatch[1].replace(/\s+/g, ' ').trim().slice(0, 80);
  }
  let adminContact = '';
  const adminMatch = text.match(
    /(?:Group\s+)?(?:Admin|Admins|Owner)\s*[:\-]?\s*([A-Z][A-Za-z0-9 .'-]{1,48})/,
  );
  if (adminMatch) adminContact = adminMatch[1].trim().slice(0, 200);
  return {
    title,
    memberCount,
    memberCountLabel,
    privacy,
    location: '',
    lastPosted,
    adminContact,
  };
}

async function scrapeActiveFbGroupMeta(tabId) {
  if (!tabId) return null;
  try {
    const [{ result }] = await chrome.scripting.executeScript({
      target: { tabId },
      func: scrapeFbGroupMetaInPage,
    });
    return result || null;
  } catch (_) {
    return null;
  }
}

async function loadLibraryPanel() {
  setLibraryStatus('Loading library…');
  try {
    await loadLibraryUsedCache();
    const res = await chrome.runtime.sendMessage({
      type: 'GET_PROSPECTING_LIBRARY',
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Could not load library');
    libraryCache = res.data || {};
    await refreshLibraryPanels();
  } catch (err) {
    setLibraryStatus(err.message || 'Could not load library', 'error');
  }
}

document.querySelectorAll('.library-subtab').forEach((btn) => {
  btn.addEventListener('click', () => {
    showLibrarySection(btn.getAttribute('data-lib') || 'scripts');
  });
});

document.getElementById('saveGroupBtn')?.addEventListener('click', async () => {
  const statusEl = document.getElementById('saveGroupStatus');
  const btn = document.getElementById('saveGroupBtn');
  const noteInput = document.getElementById('saveGroupNote');
  const tagsInput = document.getElementById('saveGroupTags');
  if (btn) {
    btn.disabled = true;
    btn.textContent = 'Saving…';
  }
  if (statusEl) {
    statusEl.textContent = '';
    statusEl.className = 'status';
  }
  try {
    const detected = await detectActiveFacebookGroup();
    if (!detected.isGroup) throw new Error('Open a Facebook group tab first.');
    const meta = (await scrapeActiveFbGroupMeta(detected.tabId)) || {};
    const noteText = noteInput ? String(noteInput.value || '').trim() : '';
    const tags = tagsInput ? String(tagsInput.value || '').trim() : '';
    const res = await chrome.runtime.sendMessage({
      type: 'SAVE_FB_GROUP',
      url: detected.url,
      title: meta.title || detected.title,
      memberCount: meta.memberCount,
      memberCountLabel: meta.memberCountLabel || '',
      privacy: meta.privacy || '',
      location: meta.location || '',
      lastPosted: meta.lastPosted || '',
      adminContact: meta.adminContact || '',
      noteText,
      tags,
      workspaceId: getSelectedWorkspaceId(),
    });
    if (!res?.ok) throw new Error(res?.error || 'Save failed');
    const already = res.data && res.data.alreadySaved;
    const saved = res.data && res.data.group;
    let msg = already ? 'Updated in AdHello.' : 'Group saved to AdHello.';
    if (noteText) msg += ' · note synced';
    if (tags) msg += ' · tags synced';
    if (saved && saved.memberCountLabel) msg += ` · ${saved.memberCountLabel}`;
    if (statusEl) {
      statusEl.textContent = msg;
      statusEl.className = 'status status--success';
    }
    if (noteInput) noteInput.value = '';
    await hydrateSaveGroupFields(detected.url);
  } catch (err) {
    if (statusEl) {
      statusEl.textContent = err.message || 'Could not save group';
      statusEl.className = 'status status--error';
    }
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = 'Save group + note to AdHello';
    }
  }
});

wireFolderPickers();
init();
