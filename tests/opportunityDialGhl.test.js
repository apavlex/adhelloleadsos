const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('opportunity call buttons sync to GHL then offer Dial in GHL', () => {
  const actions = fs.readFileSync(path.join(__dirname, '../public/js/opportunity-card-actions.js'), 'utf8');
  assert.match(actions, /syncStageForDial/);
  assert.match(actions, /Dial in GHL/);
  assert.match(actions, /\/ghl\/push/);
  assert.doesNotMatch(actions, /callStageInSoftphone/);
  assert.doesNotMatch(actions, /The dialer is still loading/);
  assert.doesNotMatch(actions, /in the softphone/);

  const board = fs.readFileSync(path.join(__dirname, '../views/partials/opportunity_board.ejs'), 'utf8');
  assert.match(board, /Sync this stage to GHL, then dial in GoHighLevel/);
  assert.match(board, /Dial in GHL/);
  assert.doesNotMatch(board, /in the softphone/);

  const route = fs.readFileSync(path.join(__dirname, '../routes/ghl.js'), 'utf8');
  assert.match(route, /openHref/);
  assert.match(route, /ghlContactAppUrl/);
});
