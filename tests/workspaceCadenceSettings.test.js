const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  settingsFromWorkspace,
  normalizeSettings,
  isAutoAttachEnabled,
  areSequencesPaused,
  HOMEELK_WORKSPACE_ID,
} = require('../services/workspaceCadenceSettings');
const { autoAttachCadenceIfNeeded } = require('../services/leadCadence');

test('Homeelk workspace id constant matches incident workspace', () => {
  assert.equal(HOMEELK_WORKSPACE_ID, 'ff20268c');
});

test('auto-attach stays off unless cadenceSettings.autoAttachOnLeadCreate is true', () => {
  assert.equal(isAutoAttachEnabled({ name: 'Homeelk' }), false);
  assert.equal(isAutoAttachEnabled({ cadenceSettings: { autoAttachOnLeadCreate: false } }), false);
  assert.equal(isAutoAttachEnabled({ cadenceSettings: { autoAttachOnLeadCreate: true } }), true);
});

test('normalizeSettings preserves prior pause when only auto-attach is patched', () => {
  const next = normalizeSettings(
    { autoAttachOnLeadCreate: true },
    { autoAttachOnLeadCreate: false, sequencesPaused: true },
  );
  assert.equal(next.autoAttachOnLeadCreate, true);
  assert.equal(next.sequencesPaused, true);
});

test('autoAttachCadenceIfNeeded no-ops when setting is off', async () => {
  const dbService = require('../services/database');
  const origGetLead = dbService.getLead;
  const origGetWorkspace = dbService.getWorkspace;
  dbService.getLead = async () => ({
    key: 'lead:test-cadence-off',
    workspaceId: 'ws-test',
    title: 'Test Co',
  });
  dbService.getWorkspace = async () => ({
    id: 'ws-test',
    cadenceSettings: { autoAttachOnLeadCreate: false },
  });
  try {
    const result = await autoAttachCadenceIfNeeded({
      leadKey: 'lead:test-cadence-off',
      workspaceId: 'ws-test',
    });
    assert.equal(result.attached, false);
    assert.equal(result.reason, 'auto_attach_disabled');
  } finally {
    dbService.getLead = origGetLead;
    dbService.getWorkspace = origGetWorkspace;
  }
});

test('settingsFromWorkspace reads sequencesPaused', () => {
  assert.equal(areSequencesPaused({ cadenceSettings: { sequencesPaused: true } }), true);
  assert.deepEqual(settingsFromWorkspace({ cadenceSettings: { sequencesPaused: 'on' } }), {
    autoAttachOnLeadCreate: false,
    sequencesPaused: true,
  });
});
