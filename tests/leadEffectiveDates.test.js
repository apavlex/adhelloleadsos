const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lead-effective-dates-'));
process.env.APP_DATA_DIR = tmpDir;

const {
  parseEffectiveDate,
  leadEffectiveDates,
  resolveEffectiveDateWindow,
  dateMatchesWindow,
} = require('../services/leadEffectiveDates');
const dbService = require('../services/database');
const pipelineStagesService = require('../services/pipelineStagesService');
const { executeCrmTool, TOOL_NAMES, getOpenAiFunctionTools } = require('../services/mcp/mcpToolExecutor');
const { getOpenAiToolManifest } = require('../services/mcp/mcpServerFactory');
const { CRM_COMMAND_HINTS } = require('../services/pavlex/pavlexConstants');

describe('lead effective dates', () => {
  it('parses carrier date formats', () => {
    assert.equal(parseEffectiveDate('1/15/2025').iso, '2025-01-15');
    assert.equal(parseEffectiveDate('01-05-26').iso, '2026-01-05');
    assert.equal(parseEffectiveDate('2027-01-31').iso, '2027-01-31');
    assert.equal(parseEffectiveDate('January 9, 2024').iso, '2024-01-09');
    assert.equal(parseEffectiveDate('N/A'), null);
    assert.equal(parseEffectiveDate('2/30/2025'), null);
  });

  it('reads the date from the field, import fields, or an Effective note', () => {
    assert.equal(
      leadEffectiveDates({ insuranceEffectiveDate: '3/2/2024' })[0].iso,
      '2024-03-02',
    );
    assert.equal(
      leadEffectiveDates({ importFields: { EffDate: '4/8/2023' } })[0].iso,
      '2023-04-08',
    );
    assert.equal(
      leadEffectiveDates({
        updates: [{ message: 'MC: 1 · DOT: 2 · Insurer: Acme · Effective: 1/20/2025' }],
      })[0].iso,
      '2025-01-20',
    );
  });

  it('defaults next month to an anniversary match', () => {
    const window = resolveEffectiveDateWindow(
      {},
      { now: new Date('2026-12-22T18:00:00Z'), timeZone: 'America/Los_Angeles' },
    );
    assert.equal(window.match, 'anniversary');
    assert.equal(window.month, 1);
    assert.equal(window.year, null);
    assert.equal(window.label, 'January (any year)');
    assert.equal(dateMatchesWindow(parseEffectiveDate('1/15/2024'), window), true);
    assert.equal(dateMatchesWindow(parseEffectiveDate('2/15/2024'), window), false);
  });

  it('matches a named year when one is given', () => {
    const window = resolveEffectiveDateWindow({ month: 'January', year: 2027 });
    assert.equal(window.match, 'calendar');
    assert.equal(dateMatchesWindow(parseEffectiveDate('1/15/2027'), window), true);
    assert.equal(dateMatchesWindow(parseEffectiveDate('1/15/2025'), window), false);
  });
});

describe('find_leads_by_effective_date', () => {
  const WID = 'ws_effective_dates';
  const OWNER = 'owner@effective-dates.test';
  const ctx = { workspaceId: WID, userEmail: OWNER };

  before(async () => {
    await dbService.saveWorkspace(WID, {
      id: WID,
      name: 'Effective Dates Co',
      timezone: 'America/Los_Angeles',
      members: { [OWNER]: { role: 'owner' } },
    });
    const stages = await pipelineStagesService.ensureWorkspaceStagesSeeded(WID);
    const firstStage = stages[0];
    await dbService.saveLead({
      workspaceId: WID,
      title: 'January Hauling',
      phone: '+15550001001',
      stageId: firstStage.id,
      insuranceEffectiveDate: '1/12/2024',
      insuranceCompany: 'Progressive',
      dotNumber: '111',
    });
    await dbService.saveLead({
      workspaceId: WID,
      title: 'Note Only Freight',
      phone: '+15550001002',
      stageId: stages[1].id,
      updates: [{ type: 'import', message: 'MC: 9 · Effective: 01/28/2025 · Policy: P1' }],
    });
    await dbService.saveLead({
      workspaceId: WID,
      title: 'February Trucking',
      phone: '+15550001003',
      insuranceEffectiveDate: '2/3/2025',
    });
    await dbService.saveLead({
      workspaceId: WID,
      title: 'No Date LLC',
      phone: '+15550001004',
    });
  });

  after(() => {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch (_) {
      /* ignore */
    }
  });

  it('is registered for Alex and MCP clients', () => {
    assert.ok(TOOL_NAMES.includes('find_leads_by_effective_date'));
    assert.ok(getOpenAiFunctionTools().some((t) => t.function.name === 'find_leads_by_effective_date'));
    assert.ok(getOpenAiToolManifest().tools.some((t) => t.name === 'find_leads_by_effective_date'));
    assert.match(CRM_COMMAND_HINTS, /find_leads_by_effective_date/);
  });

  it('finds next-month effective dates, including dates stored only in notes', async () => {
    const res = await executeCrmTool(ctx, 'find_leads_by_effective_date', {
      month: 1,
      limit: 25,
    });
    assert.equal(res.success, true, res.error);
    assert.equal(res.window.match, 'anniversary');
    assert.equal(res.pagination.total, 2);
    assert.equal(res.scanned, 4);
    assert.equal(res.with_effective_date, 3);
    assert.equal(res.missing_effective_date, 1);
    const titles = res.leads.map((l) => l.title).sort();
    assert.deepEqual(titles, ['January Hauling', 'Note Only Freight']);
    const january = res.leads.find((l) => l.title === 'January Hauling');
    assert.equal(january.effectiveDate, '1/12/2024');
    assert.equal(january.insuranceCompany, 'Progressive');
  });

  it('can limit the scan to a stage', async () => {
    const stages = await pipelineStagesService.ensureWorkspaceStagesSeeded(WID);
    const res = await executeCrmTool(ctx, 'find_leads_by_effective_date', {
      month: 'January',
      stage: stages[0].name,
    });
    assert.equal(res.success, true, res.error);
    assert.equal(res.pagination.total, 1);
    assert.equal(res.leads[0].title, 'January Hauling');
    assert.equal(res.leads[0].stage, stages[0].name);
  });
});
