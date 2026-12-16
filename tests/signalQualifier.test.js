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
const { healStaleJob, cancelFill, isRunning } = require('../services/signalQualifierJob');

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
    assert.match(stack.detail, /PHP/);
    assert.doesNotMatch(stack.label, /Stack found/i);
  });

  test('board rows expose contact, website, Google, and BuiltWith stack detail', () => {
    const board = emptyBoard('ws1');
    board.criteria = normalizeCriteria({ reviews: false, paidAds: false, builtWith: true, websiteLive: false });
    board.leadKeys = ['lead:a'];
    board.cells = {
      'lead:a': {
        builtWith: { status: 'pass', label: 'Stack found', detail: '', at: null },
      },
    };
    const leads = new Map([['lead:a', {
      key: 'lead:a',
      title: '7 Pines Plumbing',
      city: 'Sherwood',
      state: 'Oregon',
      phone: '(503) 555-0100',
      email: 'hello@7pines.example',
      website: 'https://7pines.example',
      url: 'https://maps.google.com/?cid=123',
      cmsPlatform: 'WordPress',
      techStackTags: ['PHP', 'Cloudflare', 'Google Analytics'],
      builtWithUrl: 'https://builtwith.com/7pines.example',
    }]]);
    const view = presentBoard(board, leads);
    const row = view.rows[0];
    assert.equal(row.phone, '(503) 555-0100');
    assert.equal(row.email, 'hello@7pines.example');
    assert.match(row.website, /7pines\.example/);
    assert.match(row.googleHref, /maps\.google\.com/);
    assert.match(row.builtWithUrl, /builtwith\.com/);
    assert.match(row.cells.builtWith.label, /WordPress/);
    assert.match(row.cells.builtWith.detail, /Cloudflare/);
  });

  test('heals a stuck Stopping… board when no worker is running', () => {
    const board = emptyBoard('ws-stop');
    board.job = {
      active: true,
      index: 4,
      total: 67,
      label: 'Stopping…',
      error: '',
      startedAt: '2026-12-06T00:00:00.000Z',
      finishedAt: null,
    };
    assert.equal(isRunning('ws-stop'), false);
    const healed = healStaleJob(board, 'ws-stop');
    assert.equal(healed.job.active, false);
    assert.equal(healed.job.label, 'Stopped');
    assert.ok(healed.job.finishedAt);
    assert.equal(cancelFill('ws-stop'), false);
  });

  test('page and route wire Qualify', () => {
    assert.equal(CRITERIA.map((c) => c.id).join(','), 'reviews,paidAds,builtWith,websiteLive');
    const view = fs.readFileSync(path.join(__dirname, '../views/signal_qualifier.ejs'), 'utf8');
    assert.match(view, /Fill signals/);
    assert.match(view, /id="sqCriteria"/);
    assert.match(view, /\/qualify\/fill/);
    assert.match(view, /sq-contact/);
    assert.match(view, /Website/);
    assert.match(view, /sq-stack/);
    assert.match(view, /Stopped/);
    const route = fs.readFileSync(path.join(__dirname, '../routes/signalQualifier.js'), 'utf8');
    assert.match(route, /runFill/);
    assert.match(route, /stopFill/);
    assert.match(route, /healStaleJob/);
    assert.match(route, /setFolder/);
    assert.match(route, /setLeadKeys/);
    assert.match(route, /\/leads/);
    const dirRoute = fs.readFileSync(path.join(__dirname, '../routes/directory.js'), 'utf8');
    assert.match(dirRoute, /\/listings\/qualify/);
    assert.match(dirRoute, /setQualifyLeadKeys/);
    const dirView = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
    assert.match(dirView, /id="dirQualifyBtn"/);
    assert.match(dirView, /runQualifySelected/);
    const nav = fs.readFileSync(path.join(__dirname, '../views/partials/app_nav_items.ejs'), 'utf8');
    assert.match(nav, /href="\/qualify"/);
    const server = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    assert.match(server, /app\.use\('\/qualify'/);
  });
});
