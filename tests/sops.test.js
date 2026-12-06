const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const {
  normalizeSop,
  normalizeSteps,
  getBuiltinSopById,
  listBuiltinSops,
} = require('../config/sops');

describe('sops normalize', () => {
  it('parses numbered steps from textarea', () => {
    const steps = normalizeSteps('1. Call the lead\n2. Send email\n\n3. Log CRM');
    assert.deepEqual(steps, ['Call the lead', 'Send email', 'Log CRM']);
  });

  it('requires title and either steps or a full article', () => {
    assert.throws(() => normalizeSop({ title: '', steps: ['x'] }), /Title/);
    assert.throws(() => normalizeSop({ title: 'Test', steps: '' }), /step|article/i);
    const articleOnly = normalizeSop({
      title: 'Cold calling course',
      article: 'Full lesson body with scripts and examples.',
    });
    assert.equal(articleOnly.steps.length, 0);
    assert.match(articleOnly.article, /Full lesson/);
    assert.equal(articleOnly.notes, '');
  });

  it('keeps a stable id when provided', () => {
    const sop = normalizeSop({
      id: 'inbound-new-leads',
      title: 'Responding to New Inbound Leads',
      steps: ['Call within 15 minutes'],
    });
    assert.equal(sop.id, 'inbound-new-leads');
    assert.equal(sop.steps.length, 1);
  });

  it('persists full article and notes with steps', () => {
    const sop = normalizeSop({
      title: 'How To Master Cold Calling',
      steps: ['The 30 day launch plan', 'Why cold calling works'],
      article: 'Chapter 1\n\nDial with intent…',
      notes: 'Coach new SDRs on openers first.',
    });
    assert.equal(sop.steps.length, 2);
    assert.equal(sop.article, 'Chapter 1\n\nDial with intent…');
    assert.equal(sop.notes, 'Coach new SDRs on openers first.');
  });
});

describe('builtin SEO Treg playbook', () => {
  it('ships rea-seo-treg with Treg setup and REA SEO skill steps', () => {
    const ids = listBuiltinSops().map((s) => s.id);
    assert.ok(ids.includes('rea-seo-treg'));
    const sop = getBuiltinSopById('rea-seo-treg');
    assert.ok(sop);
    assert.match(sop.title, /SEO/i);
    assert.ok(sop.steps.some((s) => /treg\.to\/llms\.txt/i.test(s)));
    assert.ok(sop.steps.some((s) => /rea-seo\/SKILL\.md/i.test(s)));
    assert.ok(sop.relatedPaths.some((p) => p.href === '/local-seo'));
    assert.ok(sop.relatedPaths.some((p) => /treg\.to\/skills\/rea-seo/i.test(p.href)));
  });
});
