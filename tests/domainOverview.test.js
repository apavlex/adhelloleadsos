const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseDomainTarget, parseRankedKeywordRows, parseRelevantPageRows, readOrganicMetrics } = require('../services/domainOverview');
const { lookupDomain } = require('../services/directorySeoSync');

test('domain scope accepts a host, a folder, and one page', () => {
  const wide = parseDomainTarget('homeelk.com', 'subdomains');
  assert.equal(wide.domain, 'homeelk.com');
  assert.equal(wide.includeSubdomains, true);
  assert.equal(wide.rankedTarget, 'homeelk.com');
  const root = parseDomainTarget('https://www.homeelk.com/', 'domain');
  assert.equal(root.includeSubdomains, false);
  const folder = parseDomainTarget('homeelk.com/blog', 'subfolder');
  assert.deepEqual(folder.keywordFilter, ['ranked_serp_element.serp_item.relative_url', 'like', '/blog%']);
  assert.equal(folder.rankedTarget, 'homeelk.com');
  const page = parseDomainTarget('https://homeelk.com/bath', 'exact');
  assert.equal(page.rankedTarget, 'https://homeelk.com/bath');
  const home = parseDomainTarget('https://homeelk.com/', 'exact');
  assert.equal(home.scope, 'exact');
  assert.equal(home.path, '/');
  assert.equal(home.rankedTarget, 'https://homeelk.com/');
  assert.equal(home.pageFilter[2], '^https?://(www\\.)?homeelk\\.com/?$');
  const bareHome = parseDomainTarget('homeelk.com', 'exact');
  assert.equal(bareHome.rankedTarget, 'https://homeelk.com/');
  assert.throws(() => parseDomainTarget('homeelk.com', 'subfolder'), (err) => err.code === 'NO_PATH');
});

test('parsers read traffic, keywords, and pages', () => {
  const metrics = readOrganicMetrics({
    tasks: [{ result: [{ items: [{ metrics: { organic: { etv: 12400.4, count: 860 } } }] }] }],
  });
  assert.equal(metrics.organicTraffic, 12400);
  assert.equal(metrics.keywordCount, 860);
  const keywords = parseRankedKeywordRows({
    tasks: [{ result: [{ items: [{
      keyword_data: { keyword: 'bathroom remodel', keyword_info: { search_volume: 135000 } },
      ranked_serp_element: { serp_item: { rank_group: 3, url: 'https://homeelk.com/bath', etv: 420.2 } },
    }] }] }],
  });
  assert.equal(keywords[0].keyword, 'bathroom remodel');
  assert.equal(keywords[0].position, 3);
  assert.equal(keywords[0].traffic, 420);
  assert.equal(keywords[0].volume, 135000);
  const pages = parseRelevantPageRows({
    tasks: [{ result: [{ items: [{ page_address: 'https://homeelk.com/bath', metrics: { organic: { etv: 900, count: 12 } } }] }] }],
  });
  assert.equal(pages[0].url, 'https://homeelk.com/bath');
  assert.equal(pages[0].keywords, 12);
});

test('a domain lookup stores traffic, keywords, pages, and competitors', async () => {
  const patch = await lookupDomain(
    { domain: 'homeelk.com', languageCode: 'en', domainSearchHistory: [{ target: 'old.com', scope: 'domain' }] },
    'sweetelks.com',
    {
      scope: 'subdomains',
      integrationEnv: {},
      dfs: {
        isConfigured: () => true,
        domainRankOverviewLive: async (opts) => {
          assert.equal(opts.target, 'sweetelks.com');
          assert.equal(opts.includeSubdomains, true);
          return { tasks: [{ result: [{ items: [{ metrics: { organic: { etv: 5400, count: 120 } } }] }] }] };
        },
        rankedKeywordsLive: async () => ({
          tasks: [{ result: [{ items: [{
            keyword_data: { keyword: 'elk fence', keyword_info: { search_volume: 2400 } },
            ranked_serp_element: { serp_item: { rank_group: 2, url: 'https://sweetelks.com/fence', etv: 300 } },
          }] }] }],
        }),
        relevantPagesLive: async () => ({
          tasks: [{ result: [{ items: [{ page_address: 'https://sweetelks.com/fence', metrics: { organic: { etv: 300, count: 4 } } }] }] }],
        }),
        competitorsDomainLive: async () => ({
          tasks: [{ result: [{ items: [{ domain: 'angi.com', intersections: 15 }, { domain: 'sweetelks.com', intersections: 1 }] }] }],
        }),
      },
    }
  );
  assert.equal(patch.domainOverview.organicTraffic, 5400);
  assert.equal(patch.domainOverview.keywordCount, 120);
  assert.equal(patch.domainOverview.keywords[0].keyword, 'elk fence');
  assert.equal(patch.domainOverview.pages[0].url, 'https://sweetelks.com/fence');
  assert.equal(patch.domainOverview.competitors.length, 1);
  assert.equal(patch.domainOverview.competitors[0].domain, 'angi.com');
  assert.equal(patch.domainSearchHistory[0].target, 'sweetelks.com');
  assert.equal(patch.domainSearchHistory[1].target, 'old.com');
});
