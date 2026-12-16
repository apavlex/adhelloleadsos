'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  listingWebsite,
  prepareListingForWebsiteEnrich,
  queueListingsForWebsiteEnrich,
} = require('../services/directoryWebsiteEnrich');
const websiteEnrichQueue = require('../services/websiteEnrichQueue');

test('listingWebsite normalizes company URLs and rejects maps', () => {
  assert.match(listingWebsite({ website: '360counters.com' }), /^https:\/\/360counters\.com\/?$/);
  assert.equal(listingWebsite({ website: 'https://www.google.com/maps/place/x' }), '');
  assert.equal(listingWebsite({ website: '' }), '');
});

test('prepareListingForWebsiteEnrich skips without lead or website', async () => {
  const noLead = await prepareListingForWebsiteEnrich('ws1', {
    id: 'L1',
    website: 'https://acme.com',
  });
  assert.equal(noLead.skipped, true);
  assert.match(noLead.error, /pipeline lead/i);

  const noSite = await prepareListingForWebsiteEnrich('ws1', {
    id: 'L2',
    leadKey: 'lead:abc',
    website: '',
  });
  assert.equal(noSite.skipped, true);
  assert.match(noSite.error, /no website/i);
});

test('buildWebsiteEnrichQueueItem force includes email even when filled', () => {
  const lead = {
    key: 'lead:force',
    website: 'https://acme.com',
    email: 'info@acme.com',
    phone: '555-111-2222',
    address: '1 Main',
    city: 'Portland',
    state: 'OR',
    zip: '97201',
    facebook: 'https://facebook.com/acme',
    instagram: 'https://instagram.com/acme',
    twitter: 'https://x.com/acme',
    linkedin: 'https://linkedin.com/company/acme',
    tiktok: 'https://tiktok.com/@acme',
  };
  assert.equal(websiteEnrichQueue.leadNeedsWebsiteEnrich(lead), false);
  const forced = websiteEnrichQueue.buildWebsiteEnrichQueueItem(lead, { force: true });
  assert.ok(forced);
  assert.ok(forced.missing.includes('email'));
  assert.ok(forced.missing.includes('phone'));
});

test('queueListingsForWebsiteEnrich enforces max and empty selection', async () => {
  await assert.rejects(
    () => queueListingsForWebsiteEnrich('ws1', []),
    (err) => err.code === 'BAD_REQUEST' && /at least one/i.test(err.message),
  );
  const tooMany = Array.from({ length: websiteEnrichQueue.MAX_QUEUE_KEYS + 1 }, (_, i) => `id${i}`);
  await assert.rejects(
    () => queueListingsForWebsiteEnrich('ws1', tooMany),
    (err) => err.code === 'BAD_REQUEST' && err.max === websiteEnrichQueue.MAX_QUEUE_KEYS,
  );
});
