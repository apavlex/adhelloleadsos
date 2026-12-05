const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeKeywordSearch } = require('../services/keywordResearchOptions');
const { filterLocations } = require('../services/localSeoGrid');
const fs = require('fs');
const path = require('path');

test('keyword place defaults to the United States', () => {
  const out = normalizeKeywordSearch({});
  assert.equal(out.locationCode, 2840);
  assert.equal(out.locationLabel, 'United States');
  assert.equal(out.locationName, '');
  assert.equal(out.country, true);
  assert.equal(out.limit, 50);
  assert.equal(out.match, 'ideas');
  assert.equal(out.clickstream, false);
});

test('keyword place keeps a city and options', () => {
  const out = normalizeKeywordSearch({
    locationName: 'Vancouver,Washington,United States',
    locationLabel: 'Vancouver, Washington, United States',
    locationCode: 1026434,
    limit: 200,
    match: 'close',
    clickstream: '1',
  });
  assert.equal(out.country, false);
  assert.equal(out.locationCode, 1026434);
  assert.equal(out.locationName, 'Vancouver,Washington,United States');
  assert.equal(out.locationLabel, 'Vancouver, Washington, United States');
  assert.equal(out.limit, 200);
  assert.equal(out.match, 'close');
  assert.equal(out.clickstream, true);
});

test('postal codes are included when requested', () => {
  const rows = filterLocations([
    { location_name: '98607,Washington,United States', location_type: 'Postal Code', location_code: 9043091 },
    { location_name: 'Camas,Washington,United States', location_type: 'City', location_code: 11 },
  ], '98607', 8, { includePostal: true });
  assert.equal(rows[0].locationType, 'Postal Code');
  assert.equal(rows[0].locationCode, 9043091);
  const citiesOnly = filterLocations([
    { location_name: '98607,Washington,United States', location_type: 'Postal Code', location_code: 9043091 },
  ], '98607', 8);
  assert.equal(citiesOnly.length, 0);
});

test('keyword and domain forms send a place and options', () => {
  const view = fs.readFileSync(path.join(__dirname, '../views/directory_seo.ejs'), 'utf8');
  assert.match(view, /data-place-root/);
  assert.match(view, /City, state, or ZIP/);
  assert.match(view, /id="dseoKwOpts"/);
  assert.match(view, /Include clickstream data/);
  assert.match(view, /local-seo\/locations\?postal=1/);
  assert.match(view, /keywordSearchBody/);
  assert.match(view, /locationLabel: place\.locationLabel/);
  const route = fs.readFileSync(path.join(__dirname, '../routes/directorySeo.js'), 'utf8');
  assert.match(route, /locationName: body\.locationName/);
  assert.match(route, /clickstream: body\.clickstream/);
  const localRoute = fs.readFileSync(path.join(__dirname, '../routes/localSeo.js'), 'utf8');
  assert.match(localRoute, /includePostal: String\(req\.query\.postal/);
});
