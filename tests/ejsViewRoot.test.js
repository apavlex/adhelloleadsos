const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');
const ejs = require('ejs');
const { registerEjsEngine } = require('../lib/registerEjsEngine');

const views = path.join(__dirname, '..', 'views');

function render(app, name, locals) {
  return new Promise((resolve, reject) => {
    app.render(name, locals, (err, html) => (err ? reject(err) : resolve(html)));
  });
}

describe('ejs view root', () => {
  it('keeps /partials includes working when a page passes its own settings', async () => {
    ejs.clearCache();
    const app = express();
    app.set('views', views);
    app.set('view cache', true);
    registerEjsEngine(app);

    const reviews = await render(app, 'partials/footer', {
      settings: { query: 'Acme Plumbing', businessName: 'Acme', autoSync: true },
      activePage: 'business-reviews',
    });
    assert.match(reviews, /navbar-shell\.js/);
    assert.match(reviews, /AdHello\.ai/);

    const prospecting = await render(app, 'partials/footer', {
      settings: { query: 'Acme Plumbing' },
      activePage: 'prospecting',
      tab: 'folders',
      foldersManagerPage: true,
    });
    assert.match(prospecting, /navbar-shell\.js/);
    assert.doesNotMatch(prospecting, /\/partials\/app_shell_close/);
  });

  it('shows GoHighLevel AI Studio steps on the AI Connector page', async () => {
    const app = express();
    app.set('views', views);
    registerEjsEngine(app);
    const html = await render(app, 'workspace/sections/ai-apps', {
      mcpEndpoint: 'https://leads.adhello.io/ceo/mcp',
      publicAppBaseUrl: 'https://leads.adhello.io',
      mcpConnectedApps: [],
      mcpAgentTokens: [],
      mcpOAuthClients: [],
      canManageWorkspace: true,
    });
    assert.match(html, /data-ai-tab="ghl"/);
    assert.match(html, /id="aiPanel-ghl"/);
    assert.match(html, /AI Studio → Connectors/);
    assert.match(html, /Add MCP server/);
    assert.match(html, /Add &amp; sign in|Add & sign in/);
    assert.match(html, /Bearer token or API key/);
    assert.match(html, /agent token/);
    assert.match(html, /Ask each time/);
    assert.match(html, /https:\/\/leads\.adhello\.io\/ceo\/mcp/);
  });
});
