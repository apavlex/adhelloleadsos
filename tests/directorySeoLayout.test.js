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
  test('dashboard controls use the workspace brand color', async () => {
    const server = app();
    const html = await render(server, 'directory_seo', { ...base, tab: 'overview' });
    assert.match(html, /\.dseo-btn \{ background: var\(--brand-yellow\)/);
    assert.match(html, /\.dseo-card \{ background: var\(--brand-card-bg\)/);
    assert.doesNotMatch(html, /#2563eb/);
    assert.match(html, /Research keywords/);
  });

  test('uses the native app sidebar on every studio page', async () => {
    const server = app();
    const tabs = ['overview', 'keywords', 'competitors', 'backlinks', 'prompts', 'explorer', 'tracking', 'console', 'ranks', 'saved', 'audit', 'report', 'links', 'agent', 'settings', 'visibility', 'local'];
    for (const tab of tabs) {
      const html = await render(server, 'directory_seo', { ...base, tab });
      assert.match(html, /id="appContextSidebar"/, tab);
      assert.match(html, /data-has-page-context="1"/, tab);
      assert.match(html, /aria-label="Directory SEO"/, tab);
      assert.match(html, /Keyword Research/, tab);
      assert.match(html, /Domain Overview/, tab);
      assert.match(html, /Prompt Explorer/, tab);
      assert.match(html, /GSC Insights/, tab);
      assert.match(html, /Saved Keywords/, tab);
      assert.match(html, /Agent setup/, tab);
      assert.match(html, /tab=local/, tab);
      assert.match(html, /Local SEO/, tab);
      assert.doesNotMatch(html, /class="dseo-side"/, tab);
      if (tab === 'visibility') assert.match(html, /<h1 class="dseo-page-title">Prompt Research<\/h1>/, tab);
      else if (tab !== 'prompts') assert.match(html, new RegExp(`href="[^"]*tab=${tab}" class="app-context-link is-active"`), tab);
      if (tab === 'prompts') {
        assert.match(html, /id="dseoPromptSearch"/, tab);
        assert.match(html, /Your keywords/, tab);
        assert.match(html, /Tracked topic/, tab);
        assert.match(html, /id="dseoEditKeywords"/, tab);
        assert.match(html, /local electrician/, tab);
        assert.match(html, /Enter a keyword, like payroll software/, tab);
        assert.match(html, /href="[^"]*tab=prompts" class="app-context-link is-active"/, tab);
      }
      const bare = await render(server, 'directory_seo', { ...base, project: null, projects: [], tab, directory: {} });
      assert.match(bare, /id="appContextSidebar"/, tab);
      if (tab === 'local') assert.match(bare, /Track where you rank on Google Maps/, tab);
      else {
        assert.match(bare, /id="dseoCreate"/, tab);
        assert.match(bare, /<h1 class="dseo-page-title">/, tab);
        assert.match(bare, /class="dseo-card dseo-setup"/, tab);
        assert.match(bare, /Save site/, tab);
        assert.doesNotMatch(bare, /<h2 class="dseo-page-title"/, tab);
      }
      if (tab === 'console') assert.match(bare, /<h1 class="dseo-page-title">GSC Insights<\/h1>/, tab);
    }
    const home = await render(server, 'directory_seo', { ...base, tab: 'overview' });
    assert.match(home, /Organic demand/);
    assert.match(home, /880/);
    assert.match(home, /Multiple H1 headings/);
    assert.match(home, /id="dseoRefreshAll"/);
    assert.match(home, /Connect/);
    assert.match(home, /id="dseoAddSite"/);
    assert.match(home, /id="dseoSiteMenu"/);
    assert.match(home, /Add another site/);
    assert.match(home, /dseo-site-add/);
    assert.match(home, /aria-haspopup="listbox"/);
    const keywords = await render(server, 'directory_seo', { ...base, tab: 'keywords' });
    assert.match(keywords, /id="dseoKeywordSearch"/);
    assert.match(keywords, /best \* for dogs/);
    assert.match(keywords, /City, state, or ZIP/);
    assert.match(keywords, /id="dseoKwOpts"/);
    assert.match(keywords, /Include clickstream data/);
    const competitors = await render(server, 'directory_seo', { ...base, tab: 'competitors' });
    assert.match(competitors, /id="dseoDomainSearch"/);
    assert.match(competitors, /data-place-root/);
    assert.match(competitors, /City, state, or ZIP/);
    const local = await render(server, 'directory_seo', {
      ...base,
      tab: 'local',
      localSeo: {
        businessName: 'Home Elk',
        city: 'Portland',
        state: 'Oregon',
        keywords: ['elk fencing'],
        hasBusiness: true,
        ranks: [{ keyword: 'elk fencing', mapsRank: 3, localPackRank: 2 }],
      },
    });
    assert.match(local, /Track where you rank on Google Maps/);
    assert.match(local, /id="dseoAddBusiness"/);
    assert.match(local, /id="dseoLocalCitySearch"/);
    assert.match(local, /Neighborhood/);
    assert.match(local, /Metro area/);
    assert.match(local, /Find the listing/);
    assert.match(local, /Choose keywords and an area/);
    assert.match(local, /Check rankings/);
    assert.match(local, /id="dseoLocalSaveProgress"/);
    assert.match(local, /id="dseoLocalSave"/);
    assert.match(local, /elk fencing/);
    assert.match(local, /href="[^"]*tab=local" class="app-context-link is-active"/);
    assert.match(local, /function readJson/);
    assert.doesNotMatch(local, /return res\.json\(\)/);
    const warned = await render(server, 'directory_seo', {
      ...base,
      tab: 'local',
      project: { ...project, warnings: ['explorer: the model returned an empty answer.', 'audit: homepage is slow'] },
    });
    assert.doesNotMatch(warned, /the model returned an empty answer/);
    assert.match(warned, /audit: homepage is slow/);
    const empty = await render(server, 'directory_seo', { ...base, project: null, projects: [], tab: 'overview' });
    assert.match(empty, /id="dseoCreate"/);
    assert.match(empty, /Add a site/);
    const localEmpty = await render(server, 'directory_seo', { ...base, project: null, projects: [], tab: 'local' });
    assert.match(localEmpty, /Track where you rank on Google Maps/);
    assert.match(localEmpty, /id="dseoAddBusiness"/);
    assert.match(localEmpty, /Find the listing/);
    assert.doesNotMatch(localEmpty, /id="dseoCreate"/);
  });

  test('keyword search renders volume, ideas, and organic results', async () => {
    const server = app();
    const researched = {
      ...project,
      keywordLookup: {
        query: 'remodel planning',
        ideaCount: 109,
        seed: {
          keyword: 'remodel planning',
          searchVolume: 140,
          keywordDifficulty: 18,
          cpc: 4.58,
          competition: 0.05,
          competitionLevel: 'Low',
          intent: 'Informational',
          monthlySearches: [
            { year: 2025, month: 11, searchVolume: 90 },
            { year: 2026, month: 10, searchVolume: 110 },
          ],
        },
        ideas: [{
          keyword: 'apartment basic plan',
          searchVolume: 5400,
          keywordDifficulty: 25,
          cpc: 4.25,
          competition: 0.2,
          intent: 'Informational',
        }],
        organic: [{ position: 1, title: 'Plan a renovation', url: 'https://example.com/plan', domain: 'example.com' }],
      },
      keywordSearchHistory: [{ query: 'remodel planning' }],
    };
    const html = await render(server, 'directory_seo', { ...base, project: researched, projects: [researched], tab: 'keywords' });
    assert.match(html, /remodel planning/);
    assert.match(html, /Informational/);
    assert.match(html, /Monthly searches/);
    assert.match(html, /Keyword difficulty/);
    assert.match(html, /\$4\.58/);
    assert.match(html, /Keyword ideas 109/);
    assert.match(html, /apartment basic plan/);
    assert.match(html, /Top results/);
    assert.match(html, /Plan a renovation/);
    assert.match(html, /id="dseoKeywordFilter"/);
    assert.match(html, /id="dseoKeywordExport"/);
    assert.match(html, /Recent searches/);
    assert.match(html, /keyword-search/);
    assert.match(html, /Searching/);
    const domain = await render(server, 'directory_seo', {
      ...base,
      project: {
        ...researched,
        domainOverview: {
          target: 'sweetelks.com',
          domain: 'sweetelks.com',
          scope: 'subdomains',
          organicTraffic: 5400,
          keywordCount: 120,
          keywords: [{ keyword: 'elk fence', position: 2, traffic: 300, volume: 2400, url: 'https://sweetelks.com/fence' }],
          pages: [{ url: 'https://sweetelks.com/fence', traffic: 300, keywords: 4 }],
          competitors: [{ domain: 'angi.com', intersections: 15 }],
        },
      },
      projects: [researched],
      tab: 'competitors',
    });
    assert.match(domain, /Organic traffic/);
    assert.match(domain, /5,400/);
    assert.match(domain, /Ranking keywords/);
    assert.match(domain, /Top keywords/);
    assert.match(domain, /elk fence/);
    assert.match(domain, /Top pages/);
    assert.match(domain, /Exact URL/);
    assert.match(domain, /Subfolder/);
    assert.match(domain, /Subdomains/);
    assert.match(domain, /angi.com/);
    assert.match(domain, /domain-overview/);
    assert.doesNotMatch(domain, /#2563eb/);
  });
});
