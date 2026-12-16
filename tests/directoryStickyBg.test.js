/**
 * Directory sticky check/business columns must stay opaque on mobile scroll.
 * Row stripe rules use transparent !important; sticky cells need solid overrides after them.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const view = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));

function styleBlock() {
  const m = view.match(/#dirListTable th\.dir-sticky-check,[\s\S]*?#dirListTable\.dir-shift-selecting \{/);
  assert.ok(m, 'directory sticky style block should exist');
  return m[0];
}

describe('Directory sticky column solid backgrounds', () => {
  it('ships as 1.0.944+', () => {
    const parts = String(pkg.version || '')
      .split('.')
      .map((n) => Number(n));
    assert.ok(
      parts[0] > 1 ||
        (parts[0] === 1 && parts[1] > 0) ||
        (parts[0] === 1 && parts[1] === 0 && parts[2] >= 944),
    );
  });

  it('forces opaque sticky fills with !important so stripe transparency cannot show through', () => {
    const css = styleBlock();
    assert.match(
      css,
      /#dirListTable th\.dir-sticky-check,[\s\S]*?background-color:\s*var\(--brand-card-bg,\s*#fff\)\s*!important/,
    );
    assert.match(
      css,
      /tbody tr:nth-child\(even\) > td\.dir-sticky-check,[\s\S]*?background-color:\s*var\(--brand-card-bg,\s*#fff\)\s*!important/,
    );
    assert.match(
      css,
      /tbody tr:nth-child\(odd\) > td\.dir-sticky-check,[\s\S]*?background-color:\s*#faf7ed\s*!important/,
    );
  });

  it('keeps sticky solid overrides after the even-row transparent stripe rule', () => {
    const evenTransparent = view.indexOf(
      '#dirListTable tbody tr:nth-child(even) > td {\n        background-color: transparent !important;',
    );
    const stickyEvenSolid = view.indexOf(
      '#dirListTable tbody tr:nth-child(even) > td.dir-sticky-check',
    );
    assert.ok(evenTransparent > 0, 'even-row transparent stripe should exist');
    assert.ok(stickyEvenSolid > evenTransparent, 'sticky solid override must follow transparent stripe');
  });
});
