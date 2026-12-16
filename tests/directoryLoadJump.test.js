/**
 * Directory listings table must not jump half→full width on load.
 * Boot density + colgroup widths lock layout before chunked hydrate paints rows.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const view = fs.readFileSync(path.join(__dirname, '../views/directory.ejs'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));

describe('Directory load layout jump', () => {
  it('ships as 1.0.940+', () => {
    const parts = String(pkg.version || '')
      .split('.')
      .map((n) => Number(n));
    assert.ok(parts[0] > 1 || (parts[0] === 1 && parts[1] > 0) || (parts[0] === 1 && parts[1] === 0 && parts[2] >= 940));
  });

  it('locks Compact/Detail density before first paint from localStorage', () => {
    assert.match(view, /data-dir-boot-density/);
    assert.match(view, /adhello\.directory\.density\.v1/);
    assert.match(view, /html\[data-dir-boot-density="compact"\] #dirListTable \[data-dir-col="email"\]/);
    assert.match(view, /html\[data-dir-boot-density="comfortable"\] #dirListTable \[data-dir-col="contactGroup"\]/);
  });

  it('uses a colgroup for stable column widths instead of rewriting every cell on paint', () => {
    assert.match(view, /id="dirListColgroup"/);
    assert.match(view, /Prefer <col>/);
    assert.match(view, /thead th\[data-dir-col=/);
    const finish = view.match(/function finishDirectoryPaint\([^)]*\) \{[\s\S]*?\n    \}/);
    assert.ok(finish, 'finishDirectoryPaint should exist');
    assert.doesNotMatch(finish[0], /applyDirWidths\(/);
    assert.match(finish[0], /applyDirColumns\(/);
  });

  it('starts the listings table at full page width (not max-content)', () => {
    assert.match(view, /id="dirListTable"[^>]*width:\s*100%/);
    assert.doesNotMatch(view, /id="dirListTable"[^>]*width:\s*max-content/);
  });

  it('does not cap flex cells with Tailwind max-w utilities that fight full-bleed', () => {
    assert.doesNotMatch(view, /data-dir-col="email"[^>]*max-w-\[12rem\]/);
    assert.doesNotMatch(view, /data-dir-col="domain"[^>]*max-w-\[12rem\]/);
    assert.doesNotMatch(view, /js-dir-open[^"]*max-w-\[14rem\]/);
    assert.doesNotMatch(view, /flex flex-wrap gap-1\.5 max-w-\[18rem\]/);
  });
});
