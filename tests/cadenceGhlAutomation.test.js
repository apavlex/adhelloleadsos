const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  isAutoChannel,
  subjectFromStepTitle,
  bodyFromStep,
  hasRealSendBody,
} = require('../services/sequenceStepExecutor');
const { isWarmInboundSource, isBookingSource } = require('../services/leadRoutingRules');
const { isWarmReplyBody } = require('../services/inboundReplyRules');
const {
  settingsFromWorkspace,
  isAutoAttachEnabled,
  areSequencesPaused,
  normalizeSettings,
} = require('../services/workspaceCadenceSettings');
const { cadenceStepAlreadySent } = require('../services/sequenceEngine');

describe('sequenceStepExecutor', () => {
  it('isAutoChannel only email and sms', () => {
    assert.equal(isAutoChannel('email'), true);
    assert.equal(isAutoChannel('sms'), true);
    assert.equal(isAutoChannel('call'), false);
    assert.equal(isAutoChannel('linkedin'), false);
  });

  it('subjectFromStepTitle strips day prefix', () => {
    assert.equal(subjectFromStepTitle('Day 2 — Deliver the PDF'), 'Deliver the PDF');
  });

  it('bodyFromStep ignores title/hint-only steps', () => {
    const lead = { title: 'Acme HVAC', website: 'https://acme.com' };
    const body = bodyFromStep(
      { title: 'Day 14 — Breakup', hint: 'Polite close-the-loop; door open.' },
      lead,
      { baseUrl: 'https://app.test' },
    );
    assert.equal(body, '');
    assert.equal(hasRealSendBody({ title: 'Day 14 — Breakup', hint: 'Polite close-the-loop; door open.' }, lead, {}), false);
  });

  it('bodyFromStep expands tokens in real body field', () => {
    const lead = { title: 'Acme HVAC', website: 'https://acme.com' };
    const body = bodyFromStep(
      { title: 'Hi', hint: 'coach note', body: 'Check {{business_name}} at {{domain}}' },
      lead,
      { baseUrl: 'https://app.test' },
    );
    assert.match(body, /Acme HVAC/);
    assert.match(body, /acme\.com/);
    assert.equal(hasRealSendBody({ body: 'Hello' }, lead, {}), true);
  });
});

describe('workspaceCadenceSettings', () => {
  it('defaults auto-attach off and sequences not paused', () => {
    assert.deepEqual(settingsFromWorkspace({}), {
      autoAttachOnLeadCreate: false,
      sequencesPaused: false,
    });
    assert.equal(isAutoAttachEnabled({}), false);
    assert.equal(areSequencesPaused({}), false);
  });

  it('normalizeSettings opts into auto-attach and pause', () => {
    const next = normalizeSettings({ autoAttachOnLeadCreate: true, sequencesPaused: true });
    assert.equal(next.autoAttachOnLeadCreate, true);
    assert.equal(next.sequencesPaused, true);
    assert.equal(isAutoAttachEnabled({ cadenceSettings: next }), true);
    assert.equal(areSequencesPaused({ cadenceSettings: next }), true);
  });
});

describe('cadenceStepAlreadySent', () => {
  it('detects prior outbound for same template step', () => {
    const lead = {
      updates: [
        {
          type: 'email_outbound',
          templateId: 'clay_standard',
          cadenceStep: 4,
          value: 'Cadence email: Day 14',
        },
      ],
    };
    assert.equal(cadenceStepAlreadySent(lead, 'clay_standard', 4, 'email'), true);
    assert.equal(cadenceStepAlreadySent(lead, 'clay_standard', 3, 'email'), false);
    assert.equal(cadenceStepAlreadySent(lead, 'paul_standard', 4, 'email'), false);
  });
});

describe('leadRoutingRules', () => {
  it('detects warm adhello sources', () => {
    assert.equal(isWarmInboundSource('adhello_audit'), true);
    assert.equal(isWarmInboundSource('maps_scrape'), false);
  });

  it('detects booking sources', () => {
    assert.equal(isBookingSource('booking'), true);
    assert.equal(isBookingSource('calendly_invitee'), true);
  });
});

describe('inboundReplyRules', () => {
  it('isWarmReplyBody rejects stop', () => {
    assert.equal(isWarmReplyBody('STOP'), false);
    assert.equal(isWarmReplyBody('Thanks, call me tomorrow'), true);
  });
});
