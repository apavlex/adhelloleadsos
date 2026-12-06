const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const {
  normalizeCriteria,
  enabledCriteriaIds,
  fillWebsiteLive,
  reviewsCellFromLead,
  cellFromStoredLead,
  CRITERIA,
} = require('../services/signalQualifier');
const { presentBoard, emptyBoard } = require('../services/signalQualifierStore');

describe('signal qualifier', () => {
  test('criteria default on and can be toggled', () => {
    const all = normalizeCriteria({});
    assert.equal(enabledCriteriaIds(all).length, 4);
    const off = normalizeCriteria({ reviews: true, paidAds: false, builtWith: true, websiteLive: false });
    assert.deepEqual(enabledCriteriaIds(off).sort(), ['builtWith', 'reviews']);
  });

  test('reviews cell uses rating and count', () => {
    const cell = reviewsCellFromLead({ reviewsCount: 42, totalScore: 4.6 });
    assert.equal(cell.status, 'pass');
    assert.match(cell.label, /4\.6/);
    assert.match(cell.label, /42/);
  });

  test('website live probe marks a 200 as live', async () => {
    const lead = { website: 'https://example.com' };
    const { cell, patch } = await fillWebsiteLive(lead, {
      fetchImpl: async () => ({ status: 200, body: { cancel: async () => {} } }),
    });
    assert.equal(cell.status, 'pass');
    assert.equal(cell.label, 'Live');
    assert.equal(patch.websiteLive, true);
  });

  test('website live probe marks a down site', async () => {
    const { cell, patch } = await fillWebsiteLive(
      { website: 'https://down.example' },
      {
        fetchImpl: async () => {
          throw new Error('fetch failed');
        },
      },
    );
    assert.equal(cell.status, 'fail');
    assert.equal(patch.websiteLive, false);
  });

  test('board presents only enabled columns', () => {
    const board = emptyBoard('ws1');
    board.criteria = normalizeCriteria({ reviews: true, paidAds: true, builtWith: false, websiteLive: false });
    board.leadKeys = ['lead:a'];
    board.cells = {
      'lead:a': {
        reviews: { status: 'pass', label: '4.5 ★ · 12 reviews', detail: '', at: null },
        paidAds: { status: 'fail', label: 'No paid ads', detail: '', at: null },
      },
    };
    const leads = new Map([['lead:a', { key: 'lead:a', title: 'Acme', city: 'Camas', state: 'WA' }]]);
    const view = presentBoard(board, leads);
    assert.equal(view.columns.length, 2);
    assert.equal(view.rows[0].title, 'Acme');
    assert.equal(view.rows[0].passCount, 1);
    assert.equal(view.rows[0].total, 2);
  });

  test('stored ads and BuiltWith cells hydrate from the lead', () => {
    const ads = cellFromStoredLead({ adsRunning: true, adsCheckedAt: '2026-01-01T00:00:00.000Z' }, 'paidAds');
    assert.equal(ads.status, 'pass');
    const stack = cellFromStoredLead({ cmsPlatform: 'WordPress', techStackTags: ['PHP', 'jQuery'] }, 'builtWith');
    assert.equal(stack.status, 'pass');
    assert.match(stack.label, /WordPress/);
  });

  test('page and route wire Qualify', () => {
    assert.equal(CRITERIA.map((c) => c.id).join(','), 'reviews,paidAds,builtWith,websiteLive');
    const view = fs.readFileSync(path.join(__dirname, '../views/signal_qualifier.ejs'), 'utf8');
    assert.match(view, /Fill signals/);
    assert.match(view, /id="sqCriteria"/);
    assert.match(view, /\/qualify\/fill/);
    const route = fs.readFileSync(path.join(__dirname, '../routes/signalQualifier.js'), 'utf8');
    assert.match(route, /runFill/);
    assert.match(route, /setFolder/);
    const nav = fs.readFileSync(path.join(__dirname, '../views/partials/app_nav_items.ejs'), 'utf8');
    assert.match(nav, /href="\/qualify"/);
    const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    assert.match(server, /app\.use\('\/qualify'/);
  });
});
