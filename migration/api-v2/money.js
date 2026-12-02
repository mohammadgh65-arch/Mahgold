'use strict';

const BIGINT_MAX = 9223372036854775807n;
const BIGINT_MIN = -9223372036854775808n;
const JS_SAFE_MAX = BigInt(Number.MAX_SAFE_INTEGER);
const JS_SAFE_MIN = BigInt(Number.MIN_SAFE_INTEGER);

function parseNonNegativeToman(value, field = 'amount') {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d*)$/.test(value)) {
    throw new TypeError(`invalid_${field}`);
  }
  const amount = BigInt(value);
  if (amount > BIGINT_MAX) throw new RangeError('postgres_bigint_overflow');
  return amount;
}

function parsePositiveQuantity(value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError('invalid_quantity');
  }
  return BigInt(value);
}

function assertBigintRange(value) {
  if (value < BIGINT_MIN || value > BIGINT_MAX) {
    throw new RangeError('postgres_bigint_overflow');
  }
  return value;
}

function multiplyToman(unitPriceToman, quantity) {
  const unitPrice = parseNonNegativeToman(unitPriceToman, 'unit_price_toman');
  const count = parsePositiveQuantity(quantity);
  return assertBigintRange(unitPrice * count).toString();
}

function addToman(...amounts) {
  if (amounts.length === 0) throw new TypeError('amounts_required');
  const total = amounts.reduce((sum, amount) => sum + parseNonNegativeToman(amount), 0n);
  return assertBigintRange(total).toString();
}

function toSafeIntegerNumber(tomanString) {
  const amount = parseNonNegativeToman(tomanString);
  if (amount > JS_SAFE_MAX || amount < JS_SAFE_MIN) {
    throw new RangeError('javascript_safe_integer_overflow');
  }
  return Number(amount);
}

module.exports = { multiplyToman, addToman, toSafeIntegerNumber };
