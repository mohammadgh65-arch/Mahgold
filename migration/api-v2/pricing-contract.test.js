'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { validatePrivatePricingConfig, PRIVATE_PRICING_FIELDS } = require('./pricing-contract');

const valid = {
  labor_mode: 'percent',
  labor_value: '8.1250',
  seller_profit_percent: '7.2500',
  commission_percent: '1.7500',
  vat_percent: '10.0000'
};

test('private pricing contract has an exact, minimal financial field allow-list', () => {
  assert.deepEqual([...PRIVATE_PRICING_FIELDS].sort(), [
    'commission_percent', 'labor_mode', 'labor_value',
    'seller_profit_percent', 'vat_percent'
  ]);
  assert.deepEqual(validatePrivatePricingConfig(valid), { ok: true, config: valid });
});

test('private pricing contract accepts all three labor modes', () => {
  for (const labor_mode of ['percent', 'per_gram', 'fixed']) {
    assert.equal(validatePrivatePricingConfig({ ...valid, labor_mode }).ok, true);
  }
});

test('private pricing contract rejects missing, extra and legacy markup fields', () => {
  const { vat_percent, ...missing } = valid;
  assert.equal(validatePrivatePricingConfig(missing).ok, false);
  assert.equal(validatePrivatePricingConfig({ ...valid, default_markup_percent: '5' }).ok, false);
  assert.equal(validatePrivatePricingConfig({ ...valid, markup_percent: '5' }).ok, false);
  assert.equal(validatePrivatePricingConfig({ ...valid, admin_id: 'spoofed' }).ok, false);
});

test('private pricing contract requires exact decimal strings and source typmods', () => {
  for (const invalid of [
    { labor_value: 8.125 },
    { labor_value: '8.12345' },
    { seller_profit_percent: '10000.0000' },
    { commission_percent: '-0.1' },
    { vat_percent: '1e1' }
  ]) {
    assert.equal(validatePrivatePricingConfig({ ...valid, ...invalid }).ok, false);
  }
});

test('private pricing contract rejects unsupported VAT changes', () => {
  assert.deepEqual(
    validatePrivatePricingConfig({ ...valid, vat_percent: '9.0000' }),
    { ok: false, reason: 'unsupported_vat_configuration' }
  );
});
