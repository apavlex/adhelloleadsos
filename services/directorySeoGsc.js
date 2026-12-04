/**
 * Google Search Console for a directory SEO project.
 * Uses the workspace Google OAuth client. This is not a DataForSEO call.
 */

const {
  summarizeGscRows,
  mapGscRows,
} = require('./directorySeoParse');

const GSC_SCOPE = 'https://www.googleapis.com/auth/webmasters.readonly';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SITES_URL = 'https://www.googleapis.com/webmasters/v3/sites';

function googleConfigured() {
  return !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

function buildAuthUrl({ clientId, redirectUri, state }) {
  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: GSC_SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state: String(state || ''),
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

async function readJson(res) {
  return res.json().catch(() => ({}));
}

async function exchangeCode({ code, clientId, clientSecret, redirectUri, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const body = new URLSearchParams({
    code: String(code || ''),
    client_id: clientId,
    client_secret: clientSecret,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await readJson(res);
  if (!res.ok || !json.access_token) {
    const err = new Error(json.error_description || json.error || 'Google token exchange failed');
    err.code = 'GSC_OAUTH';
    throw err;
  }
  return {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : '',
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

async function refreshAccessToken({ refreshToken, clientId, clientSecret, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const body = new URLSearchParams({
    refresh_token: String(refreshToken || ''),
    client_id: clientId,
    client_secret: clientSecret,
    grant_type: 'refresh_token',
  });
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const json = await readJson(res);
  if (!res.ok || !json.access_token) {
    const err = new Error(json.error_description || json.error || 'Search Console token refresh failed');
    err.code = 'GSC_REFRESH';
    throw err;
  }
  return {
    accessToken: String(json.access_token),
    refreshToken: json.refresh_token ? String(json.refresh_token) : '',
    expiresAt: Date.now() + (Number(json.expires_in) || 3600) * 1000,
  };
}

async function listSites(accessToken, fetchImpl) {
  const fetchFn = fetchImpl || fetch;
  const res = await fetchFn(SITES_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const json = await readJson(res);
  if (!res.ok) {
    const err = new Error((json.error && json.error.message) || 'Search Console site list failed');
    err.code = 'GSC_SITES';
    throw err;
  }
  const entries = Array.isArray(json.siteEntry) ? json.siteEntry : [];
  return entries.map((s) => ({
    siteUrl: String(s.siteUrl || ''),
    permissionLevel: String(s.permissionLevel || ''),
  }));
}

function siteMatchesDomain(siteUrl, domain) {
  const host = String(domain || '').toLowerCase().replace(/^www\./, '');
  const raw = String(siteUrl || '').toLowerCase();
  if (!host || !raw) return false;
  if (raw === `sc-domain:${host}`) return true;
  try {
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    const siteHost = u.hostname.replace(/^www\./, '');
    return siteHost === host || siteHost.endsWith(`.${host}`);
  } catch {
    return raw.includes(host);
  }
}

function pickSite(sites, domain) {
  const list = Array.isArray(sites) ? sites : [];
  return list.find((s) => siteMatchesDomain(s.siteUrl, domain)) || list[0] || null;
}

function dateShift(days) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - days);
  return d.toISOString().slice(0, 10);
}

function buildQueryBody(dimension) {
  return {
    startDate: dateShift(28),
    endDate: dateShift(1),
    dimensions: [dimension || 'query'],
    rowLimit: 25,
    dataState: 'final',
  };
}

async function querySearchAnalytics({ accessToken, siteUrl, body, fetchImpl }) {
  const fetchFn = fetchImpl || fetch;
  const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}/searchAnalytics/query`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  const json = await readJson(res);
  if (!res.ok) {
    const err = new Error((json.error && json.error.message) || 'Search Analytics query failed');
    err.code = 'GSC_QUERY';
    throw err;
  }
  return Array.isArray(json.rows) ? json.rows : [];
}

async function fetchReport({ accessToken, siteUrl, fetchImpl }) {
  const queries = await querySearchAnalytics({
    accessToken,
    siteUrl,
    body: buildQueryBody('query'),
    fetchImpl,
  });
  const pages = await querySearchAnalytics({
    accessToken,
    siteUrl,
    body: buildQueryBody('page'),
    fetchImpl,
  });
  return {
    siteUrl,
    startDate: dateShift(28),
    endDate: dateShift(1),
    totals: summarizeGscRows(queries),
    queries: mapGscRows(queries),
    pages: mapGscRows(pages),
    syncedAt: new Date().toISOString(),
  };
}

module.exports = {
  GSC_SCOPE,
  googleConfigured,
  buildAuthUrl,
  exchangeCode,
  refreshAccessToken,
  listSites,
  siteMatchesDomain,
  pickSite,
  buildQueryBody,
  querySearchAnalytics,
  fetchReport,
};
