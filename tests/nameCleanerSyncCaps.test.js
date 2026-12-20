/**
 * Sync destinations store person + company names in normal Title Case
 * (not ALL CAPS), with LLC / INC / SE forced uppercase.
 */
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { toSyncDisplayName } = require('../utils/nameCleaner');
const { leadToGhlContactPayload } = require('../services/ghlClient');
const instantlyExport = require('../services/instantlyExport');
const directoryStore = require('../services/directoryStore');

describe('toSyncDisplayName', () => {
  it('title-cases person names (never leaves ALL CAPS)', () => {
    assert.equal(toSyncDisplayName('YANA ALEX'), 'Yana Alex');
    assert.equal(toSyncDisplayName('yava levent behlul'), 'Yava Levent Behlul');
    assert.equal(toSyncDisplayName('Thaddeous Amenu'), 'Thaddeous Amenu');
  });

  it('keeps company acronyms uppercase (Llc → LLC, Inc → INC, Se → SE)', () => {
    assert.equal(toSyncDisplayName('Yava Inc'), 'Yava INC');
    assert.equal(toSyncDisplayName('Thad Transport Llc'), 'Thad Transport LLC');
    assert.equal(toSyncDisplayName('Acme Llc.'), 'Acme LLC');
    assert.equal(toSyncDisplayName('North Se Roofing'), 'North SE Roofing');
    assert.equal(toSyncDisplayName('YAVA INC'), 'Yava INC');
  });

  it('title-cases company names the same way (Dollar, Swift — not ALL CAPS)', () => {
    assert.equal(toSyncDisplayName('DOLLAR'), 'Dollar');
    assert.equal(toSyncDisplayName('SWIFT'), 'Swift');
    assert.equal(toSyncDisplayName('DOLLAR TRANSPORT LLC'), 'Dollar Transport LLC');
    assert.equal(toSyncDisplayName('swift inc'), 'Swift INC');
    assert.equal(toSyncDisplayName('SCM TRANSPORTATION INC'), 'Scm Transportation INC');
    assert.equal(toSyncDisplayName('SANTOS CARLOS MOLINA'), 'Santos Carlos Molina');
    assert.equal(toSyncDisplayName('JORGE ARDON-LOBOS'), 'Jorge Ardon-Lobos');
  });
});

describe('GHL / Instantly / Directory sync display names', () => {
  it('puts Title Case first/last/company on the GHL payload', () => {
    const payload = leadToGhlContactPayload(
      {
        title: 'YAVA LEVENT BEHLUL',
        companyName: 'Yava Inc',
        email: 'owner@yava.example',
        phone: '5551234567',
      },
      'loc123',
    );
    assert.equal(payload.firstName, 'Yava');
    assert.equal(payload.lastName, 'Levent Behlul');
    assert.equal(payload.companyName, 'Yava INC');
    assert.equal(payload.name, 'Yava Levent Behlul');
  });

  it('puts Title Case names on Instantly lead rows', () => {
    const built = instantlyExport.rowsForLead(
      {
        key: 'lead:caps',
        title: 'SPARK ELECTRIC LLC',
        email: 'ada@spark.example',
        contactName: 'ADA LOVELACE',
      },
      { requireEmail: true },
    );
    const row = built.payloads[0].payload;
    assert.equal(row.first_name, 'Ada');
    assert.equal(row.last_name, 'Lovelace');
    assert.equal(row.company_name, 'Spark Electric LLC');
  });

  it('title-cases ALL CAPS trucking names on Instantly export', () => {
    const built = instantlyExport.rowsForLead(
      {
        key: 'lead:trucking',
        title: 'SCM TRANSPORTATION INC',
        email: 'carlos@example.com',
        contactName: 'SANTOS CARLOS MOLINA',
      },
      { requireEmail: true },
    );
    const row = built.payloads[0].payload;
    assert.equal(row.first_name, 'Santos');
    assert.equal(row.last_name, 'Carlos Molina');
    assert.equal(row.company_name, 'Scm Transportation INC');
  });

  it('stores Directory listing and contact names in Title Case', () => {
    const listing = directoryStore.normalizeListing({
      name: 'GENESIS HOMES NW LLC',
      contacts: [{ name: 'DANA LEE', email: 'dana@example.com' }],
    });
    assert.equal(listing.name, 'Genesis Homes NW LLC');
    assert.equal(listing.contacts[0].name, 'Dana Lee');
  });
});
