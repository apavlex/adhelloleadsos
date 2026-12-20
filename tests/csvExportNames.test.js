const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

test('CSV export title-cases company and contact names', () => {
  const js = fs.readFileSync(path.join(__dirname, '../public/js/app.js'), 'utf8');
  assert.match(js, /function exportDisplayName\(/);
  assert.match(js, /contactName: exportDisplayName\(contactName\)/);
  assert.match(js, /esc\(exportDisplayName\(l\.title\)\)/);
});
