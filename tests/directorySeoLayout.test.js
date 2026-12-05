const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');
const { registerEjsEngine } = require('../lib/registerEjsEngine');
const { safeJsonForScript } = require('../services/safeJson');

const views = path.join(__dirname, '..', 'views');

function render(app, name, locals) {
  return new Promise((resolve, reject) => {
    app.render(name, locals, (err, html) => (err ? reject(err) : resolve(html)));
  });
}

function app() {
  const server = express();
  server.set('views', views);
  registerEjsEngine(server);
  server.locals.safeJsonForScript = safeJsonForScript;
  return server;
}

const project = {
  id: 'dseo_home',
  domain: 'homeelk.com',
  trackedKeywords: ['local electrician'],
  keywords: [{ keyword: 'local electrician', searchVolume: 880, position: 6, keywordDifficulty: 22 }],
  rankLatest: [{ keyword: 'local electrician', position: 6, url: 'https://homeelk.com/a' }],
  backlinksSummary: { backlinks: 12, referringDomains: 4, rank: 180 },
  referringDomains: [{ domain: 'example.com', backlinks: 2 }],
  competitors: [{ domain: 'rival.com', intersections: 3, platform: false }],
  competitorGaps: [{ keyword: 'best electrician', position: 4, volume: 300 }],
  audit: { score: 72, pages: [{ url: 'https://homeelk.com', score: 72, title: 'Home Elk', issues: [{ label: 'Multiple H1 headings' }] }] },
  gsc: { connected: true, siteUrl: 'sc-domain:homeelk.com', sites: [{ siteUrl: 'sc-domain:homeelk.com' }] },
  gscReport: { totals: { clicks: 40, impressions: 800, ctr: 0.05 }, queries: [{ key: 'home elk', clicks: 10, impressions: 100, position: 4.2 }] },
  aiVisibility: { score: 18, market: 'United States', engines: [{ label: 'ChatGPT', pct: 12, cited: 1, total: 4 }], competitors: [] },
  promptResearch: [{ question: 'who installs elk fencing' }],
  promptResearchKeyword: 'elk fencing',
  promptExplorer: [{ prompt: 'best elk fencing', mentioned: true, cited: false, answer: 'homeelk.com is listed', citations: [] }],
  warnings: [],
};

const base = {
  title: 'Directory SEO',
  activePage: 'directory-seo',
  user: null,
  dfsReady: true,
  googleAuthReady: true,
  projects: [project],
  project,
  directory: { pageUrl: 'https://homeelk.com', pathPrefix: '/directory', listingCount: 2, publishedCount: 1 },
  seoLinks: [{ name: 'Home Elk', title: 'Home Elk', publicUrl: 'https://homeelk.com/directory' }],
  leadHooks: [{ name: 'Acme', reason: 'Unpublished', href: '/directory', kind: 'publish' }],
  report: { sections: [{ id: 'keywords', title: 'Keywords', count: 1, detail: '1 tracked' }] },
  flashError: '',
  flashOk: '',
};

describe('directory SEO layout', () => {
  test('uses the OpenSEO sidebar on every studio page', async () => {
    const server = app();
    const tabs = ['overview', 'keywords', 'competitors', 'backlinks', 'prompts', 'explorer', 'tracking', 'console', 'ranks', 'saved', 'audit', 'report', 'links', 'agent', 'settings', 'visibility'];
    for (const tab of tabs) {
      const html = await render(server, 'directory_seo', { ...base, tab });
      assert.match(html, /aria-label="SEO"/, tab);
      assert.match(html, /Keyword Research/, tab);
      assert.match(html, /Domain Overview/, tab);
      assert.match(html, /Prompt Explorer/, tab);
      assert.match(html, /GSC Insights/, tab);
      assert.match(html, /Saved Keywords/, tab);
      assert.match(html, /Agent setup/, tab);
      assert.match(html, /href="\/local-seo"/, tab);
      if (tab === 'settings') assert.match(html, /dseo-gear active/, tab);
      else if (tab === 'visibility') assert.match(html, /<h1 class="dseo-page-title">Prompt Research<\/h1>/, tab);
      else assert.match(html, new RegExp(`dseo-link active" href="[^"]*tab=${tab}"`), tab);
    }
    const home = await render(server, 'directory_seo', { ...base, tab: 'overview' });
    assert.match(home, /Organic demand/);
    assert.match(home, /880/);
    assert.match(home, /Multiple H1 headings/);
    assert.match(home, /id="dseoRefreshAll"/);
    assert.match(home, /Connect/);
    const keywords = await render(server, 'directory_seo', { ...base, tab: 'keywords' });
    assert.match(keywords, /id="dseoKeywordSearch"/);
    assert.match(keywords, /best \* for dogs/);
    const empty = await render(server, 'directory_seo', { ...base, project: null, projects: [], tab: 'overview' });
    assert.match(empty, /id="dseoCreate"/);
    assert.match(empty, /Add a site/);
  });
});
