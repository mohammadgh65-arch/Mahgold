'use strict';

const { normalizeNumericTypmod, isExactNumericTypmodInput } = require('./numeric-typmod');

const PRIVATE_PRICING_FIELDS = Object.freeze([
  'labor_mode', 'labor_value', 'seller_profit_percent',
  'commission_percent', 'vat_percent'
]);

/**
 * Validates the admin-only per-product financial configuration shared by the
 * API boundary and database write contract. All decimal inputs remain strings
 * to avoid IEEE-754 conversion; this validator does not calculate or persist prices.
 */
function validatePrivatePricingConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.getPrototypeOf(value) !== Object.prototype) {
    return { ok: false, reason: 'invalid_pricing_configuration' };
  }

  const keys = Object.keys(value).sort();
  const expected = [...PRIVATE_PRICING_FIELDS].sort();
  if (keys.length !== expected.length || keys.some((key, index) => key !== expected[index])) {
    return { ok: false, reason: 'invalid_pricing_configuration' };
  }

  if (!['percent', 'per_gram', 'fixed'].includes(value.labor_mode) ||
      !isExactNumericTypmodInput(value.labor_value, 14, 4) ||
      !isExactNumericTypmodInput(value.seller_profit_percent, 8, 4) ||
      !isExactNumericTypmodInput(value.commission_percent, 8, 4) ||
      !isExactNumericTypmodInput(value.vat_percent, 8, 4)) {
    return { ok: false, reason: 'invalid_pricing_configuration' };
  }

  if (normalizeNumericTypmod(value.vat_percent, 8, 4) !== '10') {
    return { ok: false, reason: 'unsupported_vat_configuration' };
  }

  return {
    ok: true,
    config: Object.freeze({
      labor_mode: value.labor_mode,
      labor_value: value.labor_value,
      seller_profit_percent: value.seller_profit_percent,
      commission_percent: value.commission_percent,
      vat_percent: value.vat_percent
    })
  };
}

module.exports = { PRIVATE_PRICING_FIELDS, validatePrivatePricingConfig };
