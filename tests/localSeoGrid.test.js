const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  filterLocations,
  buildGridPoints,
  summarizeGrid,
  formatLocationLabel,
  GRID_PRESETS,
} = require('../services/localSeoGrid');
const { findLocalBusiness, runLocalGrid } = require('../services/localSeoGridSync');

test('city search returns a full place name and the place type', () => {
  const rows = filterLocations([
    { location_name: 'Camas,Washington,United States', location_type: 'City', location_code: 11 },
    { location_name: 'Camas Valley,Oregon,United States', location_type: 'City', location_code: 12 },
    { location_name: 'Camas County,Idaho,United States', location_type: 'County', location_code: 13 },
    { location_name: 'United States', location_type: 'Country', location_code: 2840 },
  ], 'cama');
  assert.equal(rows[0].label, 'Camas, Washington, United States');
  assert.equal(rows[0].locationName, 'Camas,Washington,United States');
  assert.equal(rows[0].locationType, 'City');
  assert.equal(rows[0].city, 'Camas');
  assert.equal(rows[0].state, 'Washington');
  assert.equal(rows[2].locationType, 'County');
  assert.equal(formatLocationLabel('Camas,Washington,United States'), 'Camas, Washington, United States');
});

test('grid presets match the area sizes', () => {
  const town = buildGridPoints({ lat: 45.6, lng: -122.4 }, GRID_PRESETS.town);
  const city = buildGridPoints({ lat: 45.6, lng: -122.4 }, 'city');
  assert.equal(town.length, 9);
  assert.equal(city.length, 25);
  assert.ok(Math.abs(town[0].lat - 45.6) > 0);
  assert.equal(town[4].lat, 45.6);
});

test('keyword summary reports average rank and top-3 share', () => {
  const summary = summarizeGrid(['flooring store'], [
    { ranks: { 'flooring store': 1 } },
    { ranks: { 'flooring store': 2 } },
    { ranks: { 'flooring store': null } },
    { ranks: { 'flooring store': 8 } },
  ]);
  assert.equal(summary[0].avgRank, 3.7);
  assert.equal(summary[0].best, 1);
  assert.equal(summary[0].found, 3);
  assert.equal(summary[0].top3, 2);
  assert.equal(summary[0].top3Share, 50);
});

test('finding a business keeps the map pin', async () => {
  const business = await findLocalBusiness({
    businessName: 'TPR Flooring',
    locationName: 'Camas,Washington,United States',
    mapsLive: async () => ({
      tasks: [{
        status_code: 20000,
        result: [{
          items: [{
            type: 'maps_search',
            title: 'TPR Flooring & Design',
            rank_group: 1,
            address: '6929 NW Friberg-Strunk St #210, Camas, WA 98607',
            latitude: 45.587,
            longitude: -122.399,
            place_id: 'place-1',
          }],
        }],
      }],
    }),
  });
  assert.equal(business.address, '6929 NW Friberg-Strunk St #210, Camas, WA 98607');
  assert.equal(business.lat, 45.587);
  assert.equal(business.city, 'Camas');
  assert.equal(business.state, 'Washington');
});

test('a grid check stores a rank and the businesses at each point', async () => {
  let coordinates = [];
  const { grid } = await runLocalGrid('', {
    businessName: 'TPR Flooring & Design',
    locationName: 'Camas,Washington,United States',
    lat: 45.587,
    lng: -122.399,
    address: '6929 NW Friberg-Strunk St #210, Camas, WA 98607',
    keywords: ['flooring store'],
    preset: 'neighborhood',
  }, {
    persist: false,
    mapsLive: async ({ locationCoordinate }) => {
      coordinates.push(locationCoordinate);
      return {
        tasks: [{
          status_code: 20000,
          result: [{
            items: [
              { type: 'maps_search', title: 'TPR Flooring & Design', rank_group: 2 },
              { type: 'maps_search', title: 'Great Floors', rank_group: 1 },
            ],
          }],
        }],
      };
    },
  });
  assert.equal(grid.points.length, 9);
  assert.equal(coordinates.length, 9);
  assert.match(coordinates[0], /45\.\d+,-122\.\d+,500/);
  assert.equal(grid.keywordSummary[0].avgRank, 2);
  assert.equal(grid.keywordSummary[0].top3Share, 100);
  assert.equal(grid.points[0].places['flooring store'][0].title, 'Great Floors');
  assert.equal(grid.points[0].places['flooring store'][1].you, true);
});
