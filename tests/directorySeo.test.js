const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'directory-seo-'));
process.env.APP_DATA_DIR = tmpDir;

const {
  buildSeoLinks,
  buildLeadHooks,
  parseOnPageResponse,
  parseOrganicPosition,
  averageScore,
  buildReport,
  summarizeGscRows,
  parsePeopleAlsoAsk,
  promptKeywordBoard,
  questionsForPromptKeyword,
  applyPromptTrack,
  parseLlmAnswer,
  brandInAnswer,
  joinPublicUrl,
  parseKeywordOverview,
  parseKeywordIdeas,
  parseOrganicResults,
} = require('../services/directorySeoParse');
const { mergeKeywords, auditUrls, refreshSection, searchKeyword } = require('../services/directorySeoSync');
const { toPublic, publicGsc } = require('../services/directorySeoStore');
const { pickSite, siteMatchesDomain, buildAuthUrl } = require('../services/directorySeoGsc');
const { safeTab, projectForWorkspace } = require('../routes/directorySeo');
const directoryStore = require('../services/directoryStore');
const directorySeoStore = require('../services/directorySeoStore');

describe('directory SEO parse', () => {
  test('builds index and listing links from directory settings', () => {
    const links = buildSeoLinks({
      settings: { pageUrl: 'https://flooringquote.com/directory', pathPrefix: '/directory', pageTitle: 'Flooring pros' },
      listings: [
        { id: 'a', published: true, slug: 'acme-floors', name: 'Acme Floors', city: 'Portland', category: 'Flooring', leadKey: 'lead_1' },
        { id: 'b', published: false, slug: 'hidden', name: 'Hidden' },
      ],
    });
    assert.equal(links[0].publicUrl, 'https://flooringquote.com/directory');
    assert.equal(links[1].publicUrl, 'https://flooringquote.com/directory/acme-floors');
    assert.equal(links.length, 2);
    assert.equal(joinPublicUrl('https://flooringquote.com', '/directory', 'a b'), 'https://flooringquote.com/directory/a%20b');
  });

  test('lead hooks point at directory, find, and outreach', () => {
    const hooks = buildLeadHooks({
      listings: [
        { id: '1', name: 'Draft Co', published: false, leadKey: 'lk' },
        { id: '2', name: 'Live Co', published: true, website: '', leadKey: 'lk2' },
      ],
      keywords: [{ keyword: 'flooring portland' }],
    });
    assert.ok(hooks.some((h) => h.kind === 'publish' && h.href === '/directory'));
    assert.ok(hooks.some((h) => h.kind === 'update'));
    assert.ok(hooks.some((h) => h.kind === 'find' && h.href.includes('flooring%20portland')));
    assert.ok(hooks.some((h) => h.kind === 'outreach' && h.href === '/outreach'));
  });

  test('parses on-page issues and organic rank', () => {
    const page = parseOnPageResponse({
      tasks: [
        {
          result: [
            {
              items: [
                {
                  url: 'https://example.com/',
                  status_code: 200,
                  onpage_score: 82.4,
                  meta: { title: 'Directory', description: 'Local pros' },
                  checks: { no_h1_tag: true, is_https: true, canonical: false },
                },
              ],
            },
          ],
        },
      ],
    });
    assert.equal(page.score, 82);
    assert.ok(page.issues.some((i) => i.code === 'no_h1_tag'));
    assert.ok(page.issues.some((i) => i.code === 'canonical'));
    assert.equal(averageScore([page, { score: 60 }]), 71);

    const rank = parseOrganicPosition(
      {
        tasks: [
          {
            result: [
              {
                items: [
                  { type: 'paid', domain: 'ads.example' },
                  { type: 'organic', domain: 'other.com', rank_group: 1, url: 'https://other.com' },
                  { type: 'organic', domain: 'www.example.com', rank_group: 4, url: 'https://example.com/dir', title: 'Dir' },
                ],
              },
            ],
          },
        ],
      },
      'example.com'
    );
    assert.equal(rank.position, 4);
    assert.equal(rank.found, true);
  });

  test('report and gsc totals stay free of tokens', () => {
    const report = buildReport(
      {
        domain: 'example.com',
        keywords: [{ keyword: 'a' }],
        gsc: { connected: true },
        gscReport: { totals: { clicks: 3, impressions: 10 } },
      },
      { seoLinks: [{}], leadHooks: [] }
    );
    assert.equal(report.sections.find((s) => s.id === 'console').detail, '3 clicks · 10 impressions');
    const sums = summarizeGscRows([{ clicks: 1.2, impressions: 4 }, { clicks: 2, impressions: 6 }]);
    assert.equal(sums.clicks, 3);
    assert.equal(sums.impressions, 10);
    const pub = toPublic({
      id: 'dseo_1',
      domain: 'example.com',
      gsc: { refreshToken: 'secret-refresh', accessToken: 'secret-access', siteUrl: 'sc-domain:example.com', email: 'a@b.c' },
    });
    assert.equal(pub.gsc.connected, true);
    assert.equal(pub.gsc.refreshToken, undefined);
    const cleaned = toPublic({
      id: 'dseo_2',
      domain: 'example.com',
      warnings: ['explorer: the model returned an empty answer.', 'audit: homepage is slow'],
    });
    assert.deepEqual(cleaned.warnings, ['audit: homepage is slow']);
    assert.equal(JSON.stringify(pub).includes('secret-refresh'), false);
    assert.equal(publicGsc(null).connected, false);
  });

  test('picks a Search Console property for the directory domain', () => {
    assert.equal(siteMatchesDomain('sc-domain:example.com', 'example.com'), true);
    assert.equal(siteMatchesDomain('https://www.example.com/', 'example.com'), true);
    const site = pickSite(
      [{ siteUrl: 'https://other.com/' }, { siteUrl: 'sc-domain:example.com' }],
      'example.com'
    );
    assert.equal(site.siteUrl, 'sc-domain:example.com');
    const url = buildAuthUrl({ clientId: 'cid', redirectUri: 'https://app.example/cb', state: 'abc' });
    assert.match(url, /webmasters\.readonly/);
    assert.match(url, /state=abc/);
  });
});

describe('directory SEO research and sync', () => {
  test('parses People Also Ask questions and a ChatGPT explorer answer', () => {
      const questions = parsePeopleAlsoAsk({
        tasks: [{
          result: [{
            items: [{
              type: 'people_also_ask',
              items: [
                { title: 'Who has the best flooring in Portland?' },
                { title: 'Who has the best flooring in Portland?' },
                { title: 'How much does hardwood cost?' },
              ],
            }],
          }],
        }],
      });
      assert.equal(questions.length, 2);
      const board = promptKeywordBoard({
        trackedKeywords: ['remodel planning', 'kitchen remodel'],
        promptTopics: ['bathroom remodel'],
        promptKeywords: ['remodel planning', 'kitchen remodel', 'bathroom remodel'],
      });
      assert.deepEqual(board.keywords, ['remodel planning', 'kitchen remodel']);
      const fallback = promptKeywordBoard({
        trackedKeywords: [],
        keywords: [{ keyword: 'handyman services' }],
      });
      assert.deepEqual(fallback.keywords, ['handyman services']);
      assert.deepEqual(board.topics, ['bathroom remodel']);
      const stored = {
        promptResearchKeyword: 'bathroom remodel',
        promptResearch: [{ question: 'What is the average price for a bathtub remodel?' }],
      };
      assert.equal(questionsForPromptKeyword(stored, 'bathroom remodel').length, 1);
      assert.equal(questionsForPromptKeyword(stored, 'kitchen remodel').length, 0);
      const tracked = applyPromptTrack(stored, {
        topic: 'bathroom remodel',
        keyword: 'bathroom remodel',
        prompts: ['What is the average price for a bathtub remodel?'],
      });
      assert.deepEqual(tracked.promptTopics, ['bathroom remodel']);
      assert.equal(tracked.promptTracked.length, 1);
      const parsed = parseLlmAnswer({
        tasks: [{
          result: [{
            model_name: 'gpt-4.1-mini',
            items: [{
              sections: [
                { text: 'Flooring Quote is a directory at https://flooringquote.com/directory.' },
                { title: 'Flooring Quote', url: 'https://flooringquote.com/directory' },
              ],
            }],
          }],
        }],
      });
      assert.match(parsed.answer, /Flooring Quote/);
      assert.equal(parsed.citations.length, 1);
      const hit = brandInAnswer(parsed, 'flooringquote.com');
      assert.equal(hit.mentioned, true);
      assert.equal(hit.cited, true);
    });
  test('merges keyword rows and builds audit urls', () => {
    const rows = mergeKeywords(
      [{ keyword: 'Flooring Portland', searchVolume: 10, source: 'site' }],
      [{ keyword: 'flooring portland', searchVolume: 90, source: 'related' }]
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0].searchVolume, 90);
    const urls = auditUrls({ domain: 'example.com', pageUrl: 'https://example.com/directory', auditUrls: ['https://example.com/directory/acme'] });
    assert.deepEqual(urls, ['https://example.com/directory', 'https://example.com/directory/acme']);
  });

  test('keyword refresh uses the injected DataForSEO client', async () => {
    const dfs = {
      isConfigured: () => true,
      keywordsForSiteLive: async () => ({
        tasks: [
          {
            result: [
              {
                items: [
                  {
                    keyword_data: {
                      keyword: 'hardwood portland',
                      keyword_info: { search_volume: 400 },
                      keyword_properties: { keyword_difficulty: 22 },
                    },
                    ranked_serp_element: { serp_item: { rank_group: 6, url: 'https://example.com/a' } },
                  },
                ],
              },
            ],
          },
        ],
      }),
      relatedKeywordsLive: async () => ({ tasks: [{ result: [{ items: [] }] }] }),
      parseRelatedKeywordRows: () => [],
    };
    const next = await refreshSection(
      { domain: 'example.com', workspaceId: 'ws', keywords: [], warnings: [] },
      'keywords',
      { dfs, integrationEnv: { DATAFORSEO_LOGIN: 'a', DATAFORSEO_API_PASSWORD: 'b' }, persist: false }
    );
    assert.equal(next.keywords[0].keyword, 'hardwood portland');
    assert.equal(next.keywords[0].searchVolume, 400);
    assert.equal(next.syncStatus, 'ready');
  });

  test('rank refresh records a miss without a second client', async () => {
    const dfs = {
      isConfigured: () => true,
      googleOrganicLive: async () => ({
        tasks: [{ result: [{ items: [{ type: 'organic', domain: 'rival.com', rank_group: 1, url: 'https://rival.com' }] }] }],
      }),
    };
    const next = await refreshSection(
      { domain: 'example.com', trackedKeywords: ['flooring'], rankHistory: [], warnings: [] },
      'ranks',
      { dfs, integrationEnv: {}, persist: false }
    );
    assert.equal(next.rankLatest[0].found, false);
    assert.equal(next.rankLatest[0].position, null);
  });

  test('prompt explorer stores one ChatGPT answer from the injected client', async () => {
    const { explorePrompt } = require('../services/directorySeoSync');
    const dfs = {
      isConfigured: () => true,
      llmResponseLive: async ({ prompt }) => ({
        tasks: [{
          result: [{
            model_name: 'gpt-4.1-mini',
            items: [{ text: `See ${prompt} on example.com`, url: 'https://example.com/directory' }],
          }],
        }],
      }),
    };
    const patch = await explorePrompt(
      { domain: 'example.com', promptExplorer: [] },
      'best flooring directory',
      { dfs, integrationEnv: {}, persist: false }
    );
    assert.equal(patch.promptExplorer.length, 1);
    assert.equal(patch.promptExplorer[0].mentioned, true);
    assert.equal(patch.promptExplorer[0].cited, true);
  });

  test('prompt explorer reports the ChatGPT task error instead of saving a blank answer', async () => {
    const { explorePrompt } = require('../services/directorySeoSync');
    const dfs = {
      isConfigured: () => true,
      llmResponseLive: async () => ({
        tasks: [{ status_code: 40501, status_message: 'Invalid Field: model_name', result: null }],
      }),
    };
    await assert.rejects(
      () => explorePrompt(
        { domain: 'example.com', promptExplorer: [{ prompt: 'old', answer: 'kept' }] },
        'What is a realistic budget for a bathroom remodel?',
        { dfs, integrationEnv: {}, persist: false }
      ),
      (err) => err.code === 'LLM_EMPTY' && /model_name/.test(err.message)
    );
  });

  test('explorer answer ignores annotation snippets and keeps search citations', () => {
    const parsed = parseLlmAnswer({
      tasks: [{
        result: [{
          model_name: 'gpt-4.1-mini',
          items: [{
            type: 'message',
            sections: [{
              type: 'text',
              text: 'A bathroom remodel often lands between $8,000 and $25,000.',
              annotations: [{ title: 'Cost guide', url: 'https://example.com/cost', text: 'https://example.com/cost' }],
            }],
          }],
          search_results: [{ title: 'Remodel costs', url: 'https://example.com/remodel' }],
        }],
      }],
    });
    assert.equal(parsed.answer, 'A bathroom remodel often lands between $8,000 and $25,000.');
    assert.equal(parsed.citations.length, 2);
  });

  test('unknown section is rejected', async () => {
    await assert.rejects(
      () => refreshSection({ domain: 'example.com' }, 'billing', { dfs: { isConfigured: () => true }, persist: false }),
      (err) => err.code === 'BAD_SECTION'
    );
  });
});

describe('keyword search results', () => {
  const overview = {
    tasks: [{
      result: [{
        items: [{
          keyword: 'remodel planning',
          keyword_info: {
            search_volume: 140,
            cpc: 4.58,
            competition: 0.05,
            competition_level: 'LOW',
            monthly_searches: [
              { year: 2026, month: 10, search_volume: 110 },
              { year: 2025, month: 11, search_volume: 90 },
            ],
          },
          keyword_properties: { keyword_difficulty: 18 },
          search_intent_info: { main_intent: 'informational' },
        }],
      }],
    }],
  };
  const ideas = {
    tasks: [{
      result: [{
        total_count: 109,
        items: [
          {
            keyword: 'apartment basic plan',
            keyword_info: { search_volume: 5400, cpc: 4.25, competition: 0.2 },
            keyword_properties: { keyword_difficulty: 25 },
            search_intent_info: { main_intent: 'informational' },
          },
          {
            keyword_data: {
              keyword: 'planning pod',
              keyword_info: { search_volume: 4400, cpc: 3.51, competition: 0.32 },
              keyword_properties: { keyword_difficulty: 32 },
              search_intent_info: { main_intent: 'commercial' },
            },
          },
        ],
      }],
    }],
  };

  test('parses overview, ideas, and organic results', () => {
    const seed = parseKeywordOverview(overview);
    assert.equal(seed.keyword, 'remodel planning');
    assert.equal(seed.searchVolume, 140);
    assert.equal(seed.keywordDifficulty, 18);
    assert.equal(seed.cpc, 4.58);
    assert.equal(seed.competition, 0.05);
    assert.equal(seed.competitionLevel, 'Low');
    assert.equal(seed.intent, 'Informational');
    assert.deepEqual(seed.monthlySearches.map((m) => m.month), [11, 10]);
    const parsed = parseKeywordIdeas(ideas, 50);
    assert.equal(parsed.total, 109);
    assert.equal(parsed.ideas[1].keyword, 'planning pod');
    assert.equal(parsed.ideas[1].intent, 'Commercial');
    const organic = parseOrganicResults({
      tasks: [{
        result: [{
          items: [
            { type: 'people_also_ask', title: 'skip' },
            { type: 'organic', title: 'Plan a renovation', url: 'https://www.example.com/plan', domain: 'www.example.com' },
          ],
        }],
      }],
    }, 10);
    assert.equal(organic.length, 1);
    assert.equal(organic[0].position, 1);
    assert.equal(organic[0].domain, 'example.com');
  });

  test('search stores the seed, ideas, organic results, and the keyword', async () => {
    const patch = await searchKeyword(
      { domain: 'homeelk.com', trackedKeywords: ['local electrician'], keywordSearchHistory: [{ query: 'old phrase' }] },
      'remodel planning',
      {
        integrationEnv: {},
        dfs: {
          isConfigured: () => true,
          keywordOverviewLive: async () => overview,
          keywordIdeasLive: async () => ideas,
          googleOrganicLive: async () => ({
            tasks: [{ result: [{ items: [{ type: 'organic', title: 'Plan a renovation', url: 'https://example.com/plan', domain: 'example.com' }] }] }],
          }),
        },
      }
    );
    assert.equal(patch.keywordLookup.query, 'remodel planning');
    assert.equal(patch.keywordLookup.seed.searchVolume, 140);
    assert.equal(patch.keywordLookup.ideaCount, 109);
    assert.equal(patch.keywordLookup.ideas.length, 2);
    assert.equal(patch.keywordLookup.organic[0].title, 'Plan a renovation');
    assert.equal(patch.trackedKeywords[0], 'remodel planning');
    assert.equal(patch.trackedKeywords[1], 'local electrician');
    assert.equal(patch.keywordSearchHistory[0].query, 'remodel planning');
    assert.equal(patch.keywordSearchHistory[1].query, 'old phrase');
  });

  test('falls back to related keywords when ideas fail', async () => {
    const patch = await searchKeyword(
      { domain: 'homeelk.com', trackedKeywords: [] },
      'remodel planning',
      {
        integrationEnv: {},
        dfs: {
          isConfigured: () => true,
          keywordOverviewLive: async () => { throw new Error('overview down'); },
          keywordIdeasLive: async () => { throw new Error('ideas down'); },
          relatedKeywordsLive: async () => ideas,
          googleOrganicLive: async () => ({ tasks: [{ result: [{ items: [] }] }] }),
        },
      }
    );
    assert.equal(patch.keywordLookup.ideas[0].keyword, 'apartment basic plan');
    assert.equal(patch.keywordLookup.seed.keyword, 'remodel planning');
    assert.ok(patch.warnings.some((w) => w.startsWith('ideas:')));
  });
});

describe('directory SEO tabs', () => {
  test('keeps older tab names and the OpenSEO aliases', () => {
    assert.equal(safeTab('overview'), 'overview');
    assert.equal(safeTab('dashboard'), 'overview');
    assert.equal(safeTab('domain'), 'competitors');
    assert.equal(safeTab('gsc'), 'console');
    assert.equal(safeTab('context'), 'links');
    assert.equal(safeTab('explorer'), 'explorer');
    assert.equal(safeTab('local'), 'local');
    assert.equal(safeTab('saved'), 'saved');
    assert.equal(safeTab('nope'), 'overview');
    assert.equal(safeTab(''), 'overview');
  });
});

describe('directory SEO site', () => {
  test('opens the directory domain instead of leaving a blank project', async () => {
    const wid = 'ws_dseo_auto';
    assert.equal(await projectForWorkspace(wid), null);
    await directoryStore.save(wid, { settings: { pageUrl: 'https://homeelk.com/directory' } });
    const created = await projectForWorkspace(wid);
    assert.equal(created.domain, 'homeelk.com');
    const again = await projectForWorkspace(wid);
    assert.equal(again.id, created.id);
    assert.equal((await directorySeoStore.listProjects(wid)).length, 1);
  });
});
