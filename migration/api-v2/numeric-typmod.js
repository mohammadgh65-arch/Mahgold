'use strict';

const { Decimal } = require('./decimal');

/**
 * Emulates PostgreSQL NUMERIC(precision, scale) assignment rounding and
 * precision overflow for the bounded typmods used by the migration schema.
 * Inputs must be decimal strings (or safe integer constants).
 */
function normalizeNumericTypmod(value, precision, scale) {
  if (!Number.isInteger(precision) || precision < 1 || precision > 1000 ||
      !Number.isInteger(scale) || scale < 0 || scale > 20 || scale > precision) {
    throw new RangeError('invalid_numeric_typmod');
  }

  const decimal = Decimal.from(value);
  const factor = 10n ** BigInt(20 - scale);
  const roundedUnits = (() => {
    const units = decimal.units;
    const negative = units < 0n;
    const absolute = negative ? -units : units;
    let quotient = absolute / factor;
    const remainder = absolute % factor;
    if (remainder * 2n >= factor) quotient += 1n;
    return (negative ? -quotient : quotient) * factor;
  })();

  const integerDigits = precision - scale;
  const exclusiveLimit = (10n ** BigInt(integerDigits)) * (10n ** 20n);
  if (roundedUnits >= exclusiveLimit || roundedUnits <= -exclusiveLimit) {
    throw new RangeError('numeric_field_overflow');
  }

  return new Decimal(roundedUnits).toString();
}


/**
 * Checks the exact decimal input contract used by the product-write SQL
 * function. Unlike PostgreSQL assignment, API input must not be rounded:
 * excess fractional digits are rejected before reaching the database.
 */
function isExactNumericTypmodInput(value, precision, scale) {
  if (typeof value !== 'string' ||
      !Number.isInteger(precision) || precision < 1 ||
      !Number.isInteger(scale) || scale < 0 || scale > precision) return false;

  // Match the database write function's plain-decimal JSON-number contract.
  const match = /^(0|[1-9][0-9]*)(?:\.([0-9]+))?$/.exec(value);
  if (!match || (match[2] && match[2].length > scale)) return false;

  try {
    normalizeNumericTypmod(value, precision, scale);
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = { normalizeNumericTypmod, isExactNumericTypmodInput };
