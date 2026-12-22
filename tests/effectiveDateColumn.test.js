const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ejs = require('ejs');
const { leadEffectiveDates } = require('../services/leadEffectiveDates');
const { normalizeLeadForPanel } = require('../services/leadPanelNormalize');
const { visibilityForPreset, PRESET_IDS } = require('../services/pipelineColumnPresets');

const ROOT = path.join(__dirname, '..');
const views = path.join(ROOT, 'views');

describe('pipeline effective date column', () => {
  it('registers Effective date in the column picker, header, and row', () => {
    const core = fs.readFileSync(path.join(views, 'partials/leads_pipeline_core.ejs'), 'utf8');
    const rows = fs.readFileSync(path.join(views, 'partials/pipeline_lead_rows.ejs'), 'utf8');
    const appJs = fs.readFileSync(path.join(ROOT, 'public/js/app.js'), 'utf8');
    const prime = fs.readFileSync(path.join(ROOT, 'public/js/pipeline-prefs-prime.js'), 'utf8');
    assert.match(core, /data-plc="effectiveDate"/);
    assert.match(core, /Effective date/);
    assert.match(rows, /data-plc="effectiveDate"/);
    assert.match(rows, /data-effective-date-iso=/);
    assert.match(appJs, /id:\s*'effectiveDate'/);
    assert.match(appJs, /label:\s*'Effective date'/);
    assert.match(appJs, /case 'effectivedate'/);
    assert.match(prime, /id: 'effectiveDate'/);
  });

  it('backfills insuranceEffectiveDate from an Effective note for the table', () => {
    const out = normalizeLeadForPanel({
      title: 'Note Only Freight',
      updates: [{ message: 'Insurer: Acme · Effective: 12/4/2024' }],
    });
    assert.equal(out.insuranceEffectiveDate, '12/4/2024');
  });

  it('renders the parsed date from the field, import EffDate, or a note', () => {
    const html = ejs.render(
      `<%- include('partials/pipeline_lead_rows') %>`,
      {
        leads: [
          { key: 'lead:field', title: 'Field Carrier', insuranceEffectiveDate: '12/1/2024' },
          { key: 'lead:import', title: 'Import Carrier', importFields: { EffDate: '12/18/2023' } },
          {
            key: 'lead:note',
            title: 'Note Carrier',
            updates: [{ message: 'Effective: 1/9/2025' }],
          },
          { key: 'lead:none', title: 'No Date Co' },
        ],
        pipelineStages: [],
        tags: [],
        folders: [],
        leadEffectiveDates,
      },
      { filename: path.join(views, 'prospecting.ejs'), root: views, views: [views] },
    );
    assert.match(html, /data-effective-date-iso="2024-12-01"/);
    assert.match(html, />Dec 1, 2024</);
    assert.match(html, /data-effective-date-iso="2023-12-18"/);
    assert.match(html, />Dec 18, 2023</);
    assert.match(html, /data-effective-date-iso="2025-01-09"/);
    assert.match(html, />Jan 9, 2025</);
    assert.match(html, /data-title="No Date Co"[\s\S]*?data-effective-date-iso=""/);
    const emptyCells = [...html.matchAll(/<td data-plc="effectiveDate"[\s\S]*?<\/td>/g)].map((m) => m[0]);
    assert.equal(emptyCells.length, 4);
    assert.match(emptyCells[3], /—/);
  });

  it('shows Effective date on the carriers preset and hides it on the agency preset', () => {
    assert.equal(visibilityForPreset(PRESET_IDS.CARRIERS).effectiveDate, true);
    assert.equal(visibilityForPreset(PRESET_IDS.LOCAL_AGENCY).effectiveDate, false);
  });
});
