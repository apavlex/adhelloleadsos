/**
 * First name / last name / company for GHL, Instantly, and Directory sync.
 * Normal Title Case (Yana, Alex) — never ALL CAPS dumps. Company acronyms
 * like LLC / INC / SE are forced uppercase (Llc → LLC, Inc → INC).
 */
const SYNC_ACRONYMS = new Set([
  'LLC',
  'PLLC',
  'INC',
  'LTD',
  'CORP',
  'CO',
  'SE',
  'USA',
  'US',
  'UK',
  'NW',
  'NE',
  'SW',
  'PC',
  'LP',
  'LLP',
]);

function titleCaseToken(token) {
  const bare = String(token || '').replace(/\.$/, '');
  if (!bare) return '';
  const titled = bare.charAt(0).toUpperCase() + bare.slice(1).toLowerCase();
  if (SYNC_ACRONYMS.has(titled.toUpperCase())) return titled.toUpperCase();
  return titled;
}

function titleCaseWord(word) {
  // Keep intentional short ALL-CAPS tokens (SE, NW) and legal suffixes.
  const upper = String(word || '').toUpperCase().replace(/\.$/, '');
  if (SYNC_ACRONYMS.has(upper)) return upper;
  // Title Case each hyphen/apostrophe part: ARDON-LOBOS → Ardon-Lobos, O'BRIEN → O'Brien
  return String(word || '')
    .split(/([-'])/)
    .map((part) => (part === '-' || part === "'" ? part : titleCaseToken(part)))
    .join('');
}

function toSyncDisplayName(input, maxLen = 160) {
  let s = String(input == null ? '' : input).replace(/\s+/g, ' ').trim();
  if (!s || /^n\/?a$/i.test(s)) return '';
  // Normalize dotted / mixed legal suffixes before title-casing.
  s = s
    .replace(/\bP\.?\s*L\.?\s*L\.?\s*C\.?\b/gi, 'PLLC')
    .replace(/\bL\.?\s*L\.?\s*C\.?\b/gi, 'LLC')
    .replace(/\bI\.?\s*N\.?\s*C\.?\b/gi, 'INC')
    .replace(/\bL\.?\s*T\.?\s*D\.?\b/gi, 'LTD')
    .replace(/\bC\.?\s*O\.?\s*R\.?\s*P\.?\b/gi, 'CORP')
    .replace(/\b(LLC|INC|LTD|CORP|PLLC|SE)\./gi, '$1');

  s = s.split(' ').filter(Boolean).map(titleCaseWord).join(' ');

  return s.slice(0, Math.max(1, Number(maxLen) || 160));
}

/** True when a stored/exported name is still an ALL CAPS dump. */
function isAllCapsName(value) {
  const letters = String(value == null ? '' : value).replace(/[^A-Za-z]/g, '');
  return letters.length >= 2 && letters === letters.toUpperCase();
}

/** @deprecated Use toSyncDisplayName — kept as alias for in-progress callers. */
function toSyncCapsName(input, maxLen = 160) {
  return toSyncDisplayName(input, maxLen);
}

/**
 * Normalizes a domain or business name into a friendly, Title Case display name.
 * Example: 'pressocoffee.co' -> 'Presso Coffee'
 * Example: 'https://www.apple.com/shop' -> 'Apple'
 */
function cleanBusinessName(input) {
  if (!input) return 'New Lead';

  let name = input.trim();

  // 1. If it looks like a URL/Domain, extract the primary part
  try {
    // Basic check for domain-like structure (contains a dot and no spaces)
    if (name.includes('.') && !name.includes(' ')) {
      let hostname = name;
      
      // Add protocol if missing for URL parsing
      if (!hostname.startsWith('http')) {
        hostname = 'https://' + hostname;
      }
      
      const url = new URL(hostname);
      name = url.hostname;
    }
  } catch (e) {
    // If URL parsing fails, stick with original string and proceed to cleaning
  }

  // 2. Strip common prefixes/suffixes
  name = name.replace(/^www\./i, '');
  
  // Split by common domain separators
  const parts = name.split('.');
  
  // If we have multiple parts (e.g. ['pressocoffee', 'co']), 
  // take the first one unless it's too short (like 'co.uk' -> 'co')
  // For now, let's take the first significant part.
  if (parts.length > 1) {
    // If first part is 'www', take second
    if (parts[0].toLowerCase() === 'www') {
      name = parts[1];
    } else {
      name = parts[0];
    }
  }

  const commonAcronyms = ['Llc', 'Inc', 'Corp', 'Ltd', 'Pllc'];
  
  // 3. Handle CamelCase and separators
  name = name
    .replace(/([a-z])([A-Z])/g, '$1 $2') // Split CamelCase
    .replace(/([-_\.])/g, ' ')            // Replace hyphens/underscores/dots with space
    .split(' ')                           // Split into words
    .filter(Boolean)                      // Remove empty strings
    .map(word => {
      const capitalized = word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
      return commonAcronyms.includes(capitalized) ? capitalized.toUpperCase() : capitalized;
    }) // Title Case + Acronym handling
    .join(' ');

  return name || 'New Lead';
}

module.exports = { cleanBusinessName, toSyncDisplayName, toSyncCapsName, isAllCapsName };
