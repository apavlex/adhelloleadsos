/**
 * Insurance / policy effective dates on CRM leads.
 * Carrier CSV imports store the date on the lead, in import fields, and in the import note
 * ("Effective: 1/15/2025"). Renewal questions match the month, because the stored year is
 * often the original policy year rather than the upcoming renewal.
 */

const MONTH_NAMES = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

const MONTH_LABELS = [
  '',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

const IMPORT_DATE_KEYS = [
  'effdate',
  'effective_date',
  'insurance_effective',
  'eff_date',
  'policy_effective',
  'policy_effective_date',
];

const LABELED_DATE =
  /(?:effective(?:\s+date)?|eff(?:ective)?\.?\s*date|policy\s+effective)\s*[:\-]?\s*([0-9]{4}-[0-9]{2}-[0-9]{2}|[0-9]{1,2}[\/\-.][0-9]{1,2}[\/\-.][0-9]{2,4}|(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4})/gi;

function isPlaceholder(value) {
  const s = String(value == null ? '' : value).trim();
  return !s || s === 'N/A' || s === '—' || /^[/.\-\s]+$/.test(s);
}

function expandYear(year) {
  const n = Number(year);
  if (!Number.isFinite(n)) return null;
  if (n >= 100) return n;
  return n >= 70 ? 1900 + n : 2000 + n;
}

function validYmd(year, month, day) {
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return { year, month, day, iso: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}` };
}

/** Parse one effective-date string. Returns { year, month, day, iso } or null. */
function parseEffectiveDate(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (isPlaceholder(s)) return null;

  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return validYmd(Number(m[1]), Number(m[2]), Number(m[3]));

  m = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
  if (m) return validYmd(expandYear(m[3]), Number(m[1]), Number(m[2]));

  m = s.match(
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})$/i,
  );
  if (m) return validYmd(Number(m[3]), MONTH_NAMES[m[1].toLowerCase()], Number(m[2]));

  return null;
}

function parseMonth(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number' || /^\d{1,2}$/.test(String(value).trim())) {
    const n = Number(value);
    return n >= 1 && n <= 12 ? n : null;
  }
  const key = String(value).trim().toLowerCase();
  return MONTH_NAMES[key] || null;
}

function ymdInZone(date, timeZone) {
  const zone = String(timeZone || '').trim() || 'America/Los_Angeles';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
    }).formatToParts(date);
    const p = Object.fromEntries(parts.map((x) => [x.type, x.value]));
    return { year: Number(p.year), month: Number(p.month), day: Number(p.day) };
  } catch {
    return {
      year: date.getUTCFullYear(),
      month: date.getUTCMonth() + 1,
      day: date.getUTCDate(),
    };
  }
}

function addMonths(year, month, delta) {
  const idx = year * 12 + (month - 1) + delta;
  return { year: Math.floor(idx / 12), month: (idx % 12) + 1 };
}

function noteTexts(lead) {
  const out = [];
  const push = (value) => {
    const s = String(value || '').trim();
    if (s) out.push(s);
  };
  push(lead && lead.note);
  push(lead && lead.notes);
  for (const entry of Array.isArray(lead && lead.updates) ? lead.updates : []) {
    push(entry && entry.message);
  }
  for (const entry of Array.isArray(lead && lead.logs) ? lead.logs : []) {
    push(entry && (entry.message || entry.note));
  }
  return out;
}

function importFieldDate(lead) {
  const imp = lead && lead.importFields && typeof lead.importFields === 'object' ? lead.importFields : {};
  const entries = Object.entries(imp);
  for (const want of IMPORT_DATE_KEYS) {
    for (const [key, value] of entries) {
      if (String(key || '').toLowerCase() === want && !isPlaceholder(value)) return String(value).trim();
    }
  }
  return '';
}

/**
 * Distinct effective dates on a lead, earliest first.
 * @returns {{ raw: string, year: number, month: number, day: number, iso: string, source: string }[]}
 */
function leadEffectiveDates(lead) {
  if (!lead || typeof lead !== 'object') return [];
  const found = [];
  const seen = new Set();
  const add = (raw, source) => {
    const parsed = parseEffectiveDate(raw);
    if (!parsed || seen.has(parsed.iso)) return;
    seen.add(parsed.iso);
    found.push({ raw: String(raw).trim(), ...parsed, source });
  };

  add(lead.insuranceEffectiveDate, 'insuranceEffectiveDate');
  add(importFieldDate(lead), 'importFields');

  for (const text of noteTexts(lead)) {
    LABELED_DATE.lastIndex = 0;
    let match;
    while ((match = LABELED_DATE.exec(text))) add(match[1], 'note');
  }

  if (!found.length && !isPlaceholder(lead.carrierCoverage)) {
    const parts = String(lead.carrierCoverage)
      .split('·')
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length) add(parts[parts.length - 1], 'carrierCoverage');
  }

  found.sort((a, b) => a.iso.localeCompare(b.iso));
  return found;
}

function dateMatchesWindow(date, window) {
  if (!date || !window) return false;
  if (window.from || window.to) {
    if (window.from && date.iso < window.from) return false;
    if (window.to && date.iso > window.to) return false;
    return true;
  }
  if (window.month && date.month !== window.month) return false;
  if (window.year && date.year !== window.year) return false;
  return !!(window.month || window.year);
}

/**
 * Resolve the scan window from tool args.
 * Default: next month, anniversary match (month only).
 */
function resolveEffectiveDateWindow(args = {}, { now = new Date(), timeZone = 'America/Los_Angeles' } = {}) {
  const fromRaw = String(args.from || '').trim();
  const toRaw = String(args.to || '').trim();
  if (fromRaw || toRaw) {
    const from = fromRaw ? parseEffectiveDate(fromRaw) : null;
    const to = toRaw ? parseEffectiveDate(toRaw) : null;
    if (fromRaw && !from) {
      const err = new Error('from must be a date like 2027-01-01 or 1/1/2027.');
      err.code = 'INVALID_ARGUMENT';
      throw err;
    }
    if (toRaw && !to) {
      const err = new Error('to must be a date like 2027-01-31 or 1/31/2027.');
      err.code = 'INVALID_ARGUMENT';
      throw err;
    }
    if (from && to && from.iso > to.iso) {
      const err = new Error('from must be on or before to.');
      err.code = 'INVALID_ARGUMENT';
      throw err;
    }
    return {
      match: 'range',
      from: from ? from.iso : '',
      to: to ? to.iso : '',
      label: [from ? from.iso : '…', to ? to.iso : '…'].join(' to '),
    };
  }

  const today = ymdInZone(now, timeZone);
  let month = parseMonth(args.month);
  let year = args.year == null || args.year === '' ? null : Number(args.year);
  if (year != null && (!Number.isInteger(year) || year < 1900 || year > 2100)) {
    const err = new Error('year must be a four-digit year.');
    err.code = 'INVALID_ARGUMENT';
    throw err;
  }

  const when = String(args.when || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!month && (when === 'this_month' || when === 'current_month')) {
    month = today.month;
    if (year == null && args.year !== 0) year = null;
  } else if (!month && (!when || when === 'next_month')) {
    const next = addMonths(today.year, today.month, 1);
    month = next.month;
  } else if (!month && when) {
    const err = new Error('when must be next_month or this_month, or pass month.');
    err.code = 'INVALID_ARGUMENT';
    throw err;
  }

  if (args.month != null && args.month !== '' && !month) {
    const err = new Error('month must be 1-12 or a month name.');
    err.code = 'INVALID_ARGUMENT';
    throw err;
  }

  const match = year ? 'calendar' : 'anniversary';
  const label = year ? `${MONTH_LABELS[month]} ${year}` : `${MONTH_LABELS[month]} (any year)`;
  return { match, month, year: year || null, label };
}

module.exports = {
  MONTH_LABELS,
  parseEffectiveDate,
  parseMonth,
  leadEffectiveDates,
  dateMatchesWindow,
  resolveEffectiveDateWindow,
  ymdInZone,
};
