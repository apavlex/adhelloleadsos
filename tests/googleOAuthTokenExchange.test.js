/**
 * Guards the Google OAuth token-exchange patch: must use timed fetch against
 * oauth2.googleapis.com so Render sign-in cannot hang forever on the legacy
 * `oauth` HTTP client.
 */
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');

test('Google strategies patch token exchange onto oauth2.googleapis.com', async () => {
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.BASE_URL = 'https://leads.adhello.io';
  process.env.GOOGLE_OAUTH_TOKEN_TIMEOUT_MS = '250';

  // Fresh require so strategies register with our env.
  delete require.cache[require.resolve('../services/auth')];
  const { passport } = require('../services/auth');

  const strategy = passport._strategy('google');
  assert.ok(strategy, 'google strategy registered');
  assert.ok(strategy._oauth2, 'oauth2 client present');
  assert.equal(strategy._oauth2.__adhelloFetchToken, true);
  assert.match(String(strategy._oauth2._accessTokenUrl || ''), /oauth2\.googleapis\.com\/token/);

  const originalFetch = global.fetch;
  let sawUrl = '';
  let sawMethod = '';
  global.fetch = mock.fn(async (url, init) => {
    sawUrl = String(url);
    sawMethod = init && init.method;
    return {
      ok: false,
      status: 400,
      async text() {
        return JSON.stringify({ error: 'invalid_grant', error_description: 'Bad code' });
      },
    };
  });

  try {
    const err = await new Promise((resolve) => {
      strategy._oauth2.getOAuthAccessToken('fake-code', { grant_type: 'authorization_code' }, (e) =>
        resolve(e || null)
      );
    });
    assert.ok(err, 'invalid grant should fail');
    assert.equal(sawMethod, 'POST');
    assert.equal(sawUrl, 'https://oauth2.googleapis.com/token');
    assert.match(String(err.message), /Bad code|invalid_grant/i);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Google token exchange aborts on timeout', async () => {
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.BASE_URL = 'https://leads.adhello.io';
  process.env.GOOGLE_OAUTH_TOKEN_TIMEOUT_MS = '50';

  delete require.cache[require.resolve('../services/auth')];
  const { passport } = require('../services/auth');
  const strategy = passport._strategy('google');

  const originalFetch = global.fetch;
  global.fetch = mock.fn(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init && init.signal;
        if (!signal) return;
        signal.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })
  );

  try {
    const started = Date.now();
    const err = await new Promise((resolve) => {
      strategy._oauth2.getOAuthAccessToken('fake-code', { grant_type: 'authorization_code' }, (e) =>
        resolve(e || null)
      );
    });
    const elapsed = Date.now() - started;
    assert.ok(err, 'timeout should fail');
    assert.equal(err.code, 'OAUTH_TOKEN_TIMEOUT');
    assert.ok(elapsed < 2000, `should fail quickly, took ${elapsed}ms`);
  } finally {
    global.fetch = originalFetch;
  }
});

test('Google profile/userinfo GET is patched with timed fetch', async () => {
  process.env.GOOGLE_CLIENT_ID = 'test-client-id';
  process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret';
  process.env.BASE_URL = 'https://leads.adhello.io';
  process.env.GOOGLE_OAUTH_TOKEN_TIMEOUT_MS = '50';

  delete require.cache[require.resolve('../services/auth')];
  const { passport } = require('../services/auth');
  const strategy = passport._strategy('google');
  assert.equal(strategy._oauth2.__adhelloFetchGet, true);

  const originalFetch = global.fetch;
  let sawUrl = '';
  global.fetch = mock.fn(async (url) => {
    sawUrl = String(url);
    return {
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ sub: '1', email: 'a@b.com' });
      },
    };
  });

  try {
    const text = await new Promise((resolve, reject) => {
      strategy._oauth2.get('https://www.googleapis.com/oauth2/v3/userinfo', 'tok', (err, body) => {
        if (err) reject(err);
        else resolve(body);
      });
    });
    assert.match(sawUrl, /userinfo/);
    assert.match(String(text), /a@b\.com/);
  } finally {
    global.fetch = originalFetch;
  }
});

test('login page clears Sign-in loading on every pageshow', () => {
  const fs = require('fs');
  const path = require('path');
  const html = fs.readFileSync(path.join(__dirname, '../views/login.ejs'), 'utf8');
  assert.match(html, /pageshow/);
  assert.match(html, /setLoading\(false\)/);
  assert.doesNotMatch(html, /if \(e\.persisted\) setLoading\(false\)/);
  // Chrome drops <a> navigation if the click handler sets pointer-events:none.
  // Follow the link ourselves, and unlock if this page is still here.
  assert.match(html, /window\.location\.assign\(href\)/);
  assert.match(html, /STALL_MS = 12000/);
  assert.match(html, /Google didn't open/);
});

test('oauth callback does not scan leads before the redirect', () => {
  const fs = require('fs');
  const path = require('path');
  const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
  const start = server.indexOf('async function (req, res) {');
  assert.ok(start > 0);
  const slice = server.slice(start, server.indexOf('res.redirect(safe);', start));
  assert.match(slice, /activeWorkspaceId/);
  assert.doesNotMatch(slice, /getAllLeads\(/);
});

test('withWorkspace light path covers post-login /today', () => {
  const fs = require('fs');
  const path = require('path');
  const mw = fs.readFileSync(path.join(__dirname, '../middleware/withWorkspace.js'), 'utf8');
  assert.match(mw, /\/today/);
  assert.match(mw, /seoLightFastPath/);
});
