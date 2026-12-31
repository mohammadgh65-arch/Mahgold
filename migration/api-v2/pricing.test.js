'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateAutoPrice, validateGoldQuote } = require('./pricing');

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const quote = {
  symbol: 'gold_18k',
  price_toman: '5000000.00',
  source: 'talasanj',
  is_live: true,
  observed_at: new Date(NOW - 30_000).toISOString()
};
const product = {
  category: 'انگشتر',
  pricing_mode: 'auto',
  markup_percent: '0',
  vat_percent: '10',
  weight_grams: '2.000',
  karat: '18.00',
  labor_mode: 'percent',
  labor_value: '10.0000',
  seller_profit_percent: '7.0000',
  commission_percent: '0.0000'
};

test('calculates source formula and rounds final total to whole toman', () => {
  const result = calculateAutoPrice(product, quote, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.breakdown.gold_value_toman, '10000000');
  assert.equal(result.breakdown.labor_toman, '1000000');
  assert.equal(result.breakdown.seller_profit_toman, '770000');
  assert.equal(result.breakdown.vat_toman, '177000');
  assert.equal(result.price_toman, 11_947_000);
});

test('supports per-gram and fixed labor modes with exact decimal inputs', () => {
  const perGram = calculateAutoPrice({ ...product, labor_mode: 'per_gram', labor_value: '250000' }, quote, { now: NOW });
  const fixed = calculateAutoPrice({ ...product, labor_mode: 'fixed', labor_value: '300000' }, quote, { now: NOW });
  assert.equal(perGram.breakdown.labor_toman, '500000');
  assert.equal(fixed.breakdown.labor_toman, '300000');
});

test('accepts dynamically created jewelry categories for automatic pricing', () => {
  for (const category of ['انگشتر','گردنبند','دستبند','النگو','ست','نیم‌ست','پابند','گوشواره','مدل اختصاصی مدیر']) {
    const result = calculateAutoPrice({ ...product, category }, quote, { now: NOW });
    assert.equal(result.ok, true, category);
    assert.equal(result.price_toman, 11_947_000, category);
  }
});

test('rejects missing or malformed category names', () => {
  for (const category of [null, '', ' ', 'x'.repeat(81)]) {
    const result = calculateAutoPrice({ ...product, category }, quote, { now: NOW });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'auto_pricing_jewelry_only');
  }
});

test('accepts manager-created storefront categories as jewelry for automatic pricing', () => {
  const result = calculateAutoPrice({ ...product, category: 'سکه' }, quote, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.price_toman, 11_947_000);
});

test('rejects stale and too-far-future quotes', () => {
  assert.equal(validateGoldQuote({ ...quote, observed_at: new Date(NOW - 5 * 60_000 - 1).toISOString() }, NOW).reason, 'gold_quote_stale');
  assert.equal(validateGoldQuote({ ...quote, observed_at: new Date(NOW + 60_001).toISOString() }, NOW).reason, 'gold_quote_stale');
});

test('matches PostgreSQL exact source comparison without trim or lowercase normalization', () => {
  const paddedManual = { ...quote, source: ' MANUAL ', is_live: true };
  const uppercaseManual = { ...quote, source: 'MANUAL', is_live: false };
  assert.equal(validateGoldQuote(paddedManual, NOW).ok, true);
  assert.equal(validateGoldQuote(uppercaseManual, NOW).reason, 'gold_quote_source_live_mismatch');
});

test('accepts a manual quote only when it is explicitly non-live', () => {
  const manual = { ...quote, source: 'manual', is_live: false };
  assert.equal(validateGoldQuote(manual, NOW).ok, true);
  assert.equal(validateGoldQuote({ ...manual, is_live: true }, NOW).reason, 'gold_quote_source_live_mismatch');
});

test('accepts quote age exactly at the five-minute freshness boundary', () => {
  const boundary = { ...quote, observed_at: new Date(NOW - 5 * 60_000).toISOString() };
  assert.equal(validateGoldQuote(boundary, NOW).ok, true);
  assert.equal(validateGoldQuote({ ...boundary, observed_at: new Date(NOW - 5 * 60_000 - 1).toISOString() }, NOW).reason, 'gold_quote_stale');
});

test('accepts quote timestamp exactly one minute in the future, but rejects one millisecond beyond', () => {
  const boundary = { ...quote, observed_at: new Date(NOW + 60_000).toISOString() };
  assert.equal(validateGoldQuote(boundary, NOW).ok, true);
  assert.equal(validateGoldQuote({ ...boundary, observed_at: new Date(NOW + 60_001).toISOString() }, NOW).reason, 'gold_quote_stale');
});

test('rejects zero quote values, invalid timestamps, and non-live provider quotes', () => {
  assert.equal(validateGoldQuote({ ...quote, price_toman: '0' }, NOW).reason, 'gold_quote_invalid_price');
  assert.equal(validateGoldQuote({ ...quote, observed_at: 'not-a-timestamp' }, NOW).reason, 'gold_quote_invalid_timestamp');
  assert.equal(validateGoldQuote({ ...quote, source: 'talasanj', is_live: false }, NOW).reason, 'gold_quote_source_live_mismatch');
});

test('rejects quote symbols other than gold_18k', () => {
  assert.equal(validateGoldQuote({ ...quote, symbol: 'gold_24k' }, NOW).reason, 'gold_quote_missing');
});

test('rejects invalid weight, karat and negative pricing inputs', () => {
  assert.equal(calculateAutoPrice({ ...product, weight_grams: '0' }, quote, { now: NOW }).reason, 'invalid_weight_or_karat');
  assert.equal(calculateAutoPrice({ ...product, karat: '25' }, quote, { now: NOW }).reason, 'invalid_weight_or_karat');
  assert.equal(calculateAutoPrice({ ...product, commission_percent: '-1' }, quote, { now: NOW }).reason, 'invalid_pricing_inputs');
});

test('rejects products not explicitly configured for automatic pricing', () => {
  const result = calculateAutoPrice({ ...product, pricing_mode: 'manual' }, quote, { now: NOW });
  assert.deepEqual(result, { ok: false, reason: 'product_not_auto_priced' });
});

test('fails closed when markup or VAT settings differ from the unreconciled defaults', () => {
  assert.equal(calculateAutoPrice({ ...product, markup_percent: '2' }, quote, { now: NOW }).reason, 'unreconciled_pricing_configuration');
  assert.equal(calculateAutoPrice({ ...product, vat_percent: '9' }, quote, { now: NOW }).reason, 'unreconciled_pricing_configuration');
});

test('uses exact base-10 inputs for the PostgreSQL NUMERIC half-toman boundary', () => {
  const decimalTieProduct = {
    ...product,
    weight_grams: '1.005',
    karat: '18',
    labor_mode: 'fixed',
    labor_value: '0',
    seller_profit_percent: '0',
    commission_percent: '0'
  };
  const decimalTieQuote = { ...quote, price_toman: '100' };
  const result = calculateAutoPrice(decimalTieProduct, decimalTieQuote, { now: NOW });
  assert.equal(result.breakdown.gold_value_toman, '100.5');
  assert.equal(result.price_toman, 101);
});

test('does not round values below the half-toman boundary upward', () => {
  const result = calculateAutoPrice({
    ...product, weight_grams: '1.004999', karat: '18',
    labor_mode: 'fixed', labor_value: '0',
    seller_profit_percent: '0', commission_percent: '0'
  }, { ...quote, price_toman: '100' }, { now: NOW });
  assert.equal(result.price_toman, 100);
});

test('preserves fractional values as strings for exact PostgreSQL NUMERIC binding', () => {
  const result = calculateAutoPrice({
    ...product, weight_grams: '1.005', karat: '18',
    labor_mode: 'fixed', labor_value: '0',
    seller_profit_percent: '0', commission_percent: '0'
  }, { ...quote, price_toman: '100' }, { now: NOW });
  assert.equal(typeof result.breakdown.gold_value_toman, 'string');
  assert.equal(result.breakdown.gold_value_toman, '100.5');
});


test('matches PostgreSQL 13 fractional-karat percentage-labor golden vector', () => {
  const result = calculateAutoPrice({
    ...product,
    weight_grams: '2.375',
    karat: '21.60',
    labor_mode: 'percent',
    labor_value: '8.1250',
    seller_profit_percent: '7.2500',
    commission_percent: '1.7500'
  }, { ...quote, price_toman: '5123456.78' }, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.price_toman, 17_491_964);
});

test('matches PostgreSQL 13 minimum-weight per-gram labor golden vector', () => {
  const result = calculateAutoPrice({
    ...product,
    weight_grams: '0.001',
    karat: '14.50',
    labor_mode: 'per_gram',
    labor_value: '12345.6789',
    seller_profit_percent: '3.3333',
    commission_percent: '0.1250'
  }, { ...quote, price_toman: '9999999.99' }, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.price_toman, 8_376);
});

test('matches PostgreSQL 13 fixed-labor high-karat golden vector', () => {
  const result = calculateAutoPrice({
    ...product,
    weight_grams: '3.125',
    karat: '22.50',
    labor_mode: 'fixed',
    labor_value: '98765.4321',
    seller_profit_percent: '6.7890',
    commission_percent: '2.3456'
  }, { ...quote, price_toman: '4567890.12' }, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.price_toman, 19_786_223);
});

test('keeps tiny positive product calculations nonnegative and rounds below one toman to zero', () => {
  const result = calculateAutoPrice({
    ...product,
    weight_grams: '0.001',
    karat: '24.00',
    labor_mode: 'percent',
    labor_value: '0.0001',
    seller_profit_percent: '0',
    commission_percent: '0'
  }, { ...quote, price_toman: '0.01' }, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.price_toman, 0);
  assert.ok(Number(result.breakdown.gold_value_toman) > 0);
});
