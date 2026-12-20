/**
 * GHL / Instantly sync fill-missing helpers — never overwrite existing platform data.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');

const { payloadFillMissingOnly } = require('../services/ghlClient');
const { fillMissingLeadPatch } = require('../services/instantlyExport');

describe('sync fill-missing', () => {
  it('GHL payload drops keys already set on the remote contact', () => {
    const remote = {
      email: 'keep@ghl.example',
      phone: '',
      website: 'https://ghl.example',
      city: 'Portland',
      companyName: 'GHL Co',
    };
    const payload = {
      email: 'new@dir.example',
      phone: '503-555-0100',
      website: 'https://dir.example',
      city: 'Vancouver',
      state: 'WA',
      companyName: 'Directory Co',
    };
    const out = payloadFillMissingOnly(remote, payload);
    assert.equal(out.email, undefined);
    assert.equal(out.website, undefined);
    assert.equal(out.city, undefined);
    assert.equal(out.companyName, undefined);
    assert.equal(out.phone, '503-555-0100');
    assert.equal(out.state, 'WA');
  });

  it('Instantly patch only includes blank remote fields', () => {
    const remote = {
      email: 'a@b.com',
      first_name: 'Sam',
      phone: '',
      website: '',
      company_name: 'Acme',
    };
    const desired = {
      email: 'a@b.com',
      first_name: 'Other',
      phone: '+15035550100',
      website: 'https://acme.example',
      company_name: 'Acme LLC',
      job_title: 'Owner',
    };
    const patch = fillMissingLeadPatch(remote, desired);
    assert.equal(patch.first_name, undefined);
    assert.equal(patch.company_name, undefined);
    assert.equal(patch.phone, '+15035550100');
    assert.equal(patch.website, 'https://acme.example');
    assert.equal(patch.job_title, 'Owner');
  });

  it('Instantly recases ALL CAPS names without overwriting mixed-case values', () => {
    const patch = fillMissingLeadPatch(
      {
        first_name: 'SANTOS',
        last_name: 'Carlos',
        company_name: 'SCM TRANSPORTATION INC',
        phone: '+1919',
      },
      {
        first_name: 'Santos',
        last_name: 'Carlos',
        company_name: 'Scm Transportation INC',
        phone: '+19192114882',
      },
    );
    assert.equal(patch.first_name, 'Santos');
    assert.equal(patch.last_name, undefined);
    assert.equal(patch.company_name, 'Scm Transportation INC');
    assert.equal(patch.phone, undefined);
  });
});
