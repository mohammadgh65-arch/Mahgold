'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { calculateAutoPrice, validateGoldQuote } = require('./pricing');

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const quote = {
  symbol: 'gold_18k',
  price_toman: 5000000,
  source: 'talasanj',
  is_live: true,
  observed_at: new Date(NOW - 30_000).toISOString()
};
const product = {
  category: 'انگشتر',
  pricing_mode: 'auto',
  markup_percent: 0,
  vat_percent: 10,
  weight_grams: 2,
  karat: 18,
  labor_mode: 'percent',
  labor_value: 10,
  seller_profit_percent: 7,
  commission_percent: 0
};

test('calculates source formula and rounds final total to whole toman', () => {
  const result = calculateAutoPrice(product, quote, { now: NOW });
  assert.equal(result.ok, true);
  assert.equal(result.breakdown.gold_value_toman, 10_000_000);
  assert.equal(result.breakdown.labor_toman, 1_000_000);
  assert.equal(result.breakdown.seller_profit_toman, 770_000);
  assert.equal(result.breakdown.vat_toman, 177_000);
  assert.equal(result.price_toman, 11_947_000);
});

test('supports per-gram and fixed labor modes', () => {
  const perGram = calculateAutoPrice({ ...product, labor_mode: 'per_gram', labor_value: 250000 }, quote, { now: NOW });
  const fixed = calculateAutoPrice({ ...product, labor_mode: 'fixed', labor_value: 300000 }, quote, { now: NOW });
  assert.equal(perGram.breakdown.labor_toman, 500000);
  assert.equal(fixed.breakdown.labor_toman, 300000);
});

test('rejects bullion categories from automatic jewelry pricing', () => {
  const result = calculateAutoPrice({ ...product, category: 'سکه' }, quote, { now: NOW });
  assert.deepEqual(result, { ok: false, reason: 'auto_pricing_jewelry_only' });
});

test('rejects stale and too-far-future quotes', () => {
  assert.equal(validateGoldQuote({ ...quote, observed_at: new Date(NOW - 5 * 60_000 - 1).toISOString() }, NOW).reason, 'gold_quote_stale');
  assert.equal(validateGoldQuote({ ...quote, observed_at: new Date(NOW + 60_001).toISOString() }, NOW).reason, 'gold_quote_stale');
});

test('accepts a manual quote only when it is explicitly non-live', () => {
  const manual = { ...quote, source: 'manual', is_live: false };
  assert.equal(validateGoldQuote(manual, NOW).ok, true);
  assert.equal(validateGoldQuote({ ...manual, is_live: true }, NOW).reason, 'gold_quote_source_live_mismatch');
});

test('rejects quote symbols other than gold_18k', () => {
  assert.equal(validateGoldQuote({ ...quote, symbol: 'gold_24k' }, NOW).reason, 'gold_quote_missing');
});

test('rejects invalid weight, karat and negative pricing inputs', () => {
  assert.equal(calculateAutoPrice({ ...product, weight_grams: 0 }, quote, { now: NOW }).reason, 'invalid_weight_or_karat');
  assert.equal(calculateAutoPrice({ ...product, karat: 25 }, quote, { now: NOW }).reason, 'invalid_weight_or_karat');
  assert.equal(calculateAutoPrice({ ...product, commission_percent: -1 }, quote, { now: NOW }).reason, 'invalid_pricing_inputs');
});

test('rejects products not explicitly configured for automatic pricing', () => {
  const result = calculateAutoPrice({ ...product, pricing_mode: 'manual' }, quote, { now: NOW });
  assert.deepEqual(result, { ok: false, reason: 'product_not_auto_priced' });
});

test('fails closed when markup or VAT settings differ from the unreconciled defaults', () => {
  assert.equal(calculateAutoPrice({ ...product, markup_percent: 2 }, quote, { now: NOW }).reason, 'unreconciled_pricing_configuration');
  assert.equal(calculateAutoPrice({ ...product, vat_percent: 9 }, quote, { now: NOW }).reason, 'unreconciled_pricing_configuration');
});


// Known precision blocker: PostgreSQL NUMERIC evaluates 1.005 * 100 as
// exactly 100.500 and round(numeric) yields 101. JavaScript Number evaluates
// the same decimal inputs as 100.49999999999999, so Math.round yields 100.
// Keep this as TODO until the source numeric scale/casts and a decimal
// implementation are agreed; do not silently bless the current result.
test.todo('matches PostgreSQL NUMERIC half-toman rounding for decimal inputs (1.005 × 100 = 100.5 → 101)', () => {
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
  assert.equal(result.price_toman, 101);
});
