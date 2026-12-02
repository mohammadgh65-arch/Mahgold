'use strict';

// Fixed-scale base-10 arithmetic for financial calculations.
// Values are represented as integer units of 10^-20; no IEEE-754 arithmetic
// participates in parsing, addition, multiplication, division or rounding.
const SCALE_DIGITS = 20;
const SCALE = 10n ** BigInt(SCALE_DIGITS);

function roundDiv(numerator, denominator) {
  if (denominator === 0n) throw new RangeError('division_by_zero');
  const negative = (numerator < 0n) !== (denominator < 0n);
  const n = numerator < 0n ? -numerator : numerator;
  const d = denominator < 0n ? -denominator : denominator;
  let quotient = n / d;
  const remainder = n % d;
  if (remainder * 2n >= d) quotient += 1n;
  return negative ? -quotient : quotient;
}

function parseUnits(value) {
  // PostgreSQL NUMERIC values arrive from node-postgres as strings. Reject
  // JavaScript Number inputs because their original decimal text may already
  // have been rounded by IEEE-754 before this function receives them.
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new TypeError('decimal_number_must_be_safe_integer');
    }
    value = String(value);
  }
  if (typeof value !== 'string') {
    throw new TypeError('decimal_must_be_string');
  }
  const input = value.trim();
  const match = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(input);
  if (!match) throw new TypeError('invalid_decimal');

  const sign = match[1] === '-' ? -1n : 1n;
  const fraction = match[3] || '';
  const exponent = Number(match[4] || 0);
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 100) {
    throw new RangeError('decimal_exponent_out_of_range');
  }

  const digits = BigInt((match[2] + fraction).replace(/^0+(?=\d)/, ''));
  const sourceScale = fraction.length - exponent;
  let units;
  if (sourceScale <= SCALE_DIGITS) {
    units = digits * (10n ** BigInt(SCALE_DIGITS - sourceScale));
  } else {
    units = roundDiv(digits, 10n ** BigInt(sourceScale - SCALE_DIGITS));
  }
  return sign * units;
}

class Decimal {
  constructor(units) {
    this.units = units;
  }

  static from(value) {
    return value instanceof Decimal ? value : new Decimal(parseUnits(value));
  }

  add(value) {
    return new Decimal(this.units + Decimal.from(value).units);
  }

  sub(value) {
    return new Decimal(this.units - Decimal.from(value).units);
  }

  mul(value) {
    return new Decimal(roundDiv(this.units * Decimal.from(value).units, SCALE));
  }

  div(value) {
    return new Decimal(roundDiv(this.units * SCALE, Decimal.from(value).units));
  }

  compare(value) {
    const other = Decimal.from(value).units;
    return this.units < other ? -1 : this.units > other ? 1 : 0;
  }

  roundToInteger() {
    return roundDiv(this.units, SCALE);
  }

  toString() {
    const negative = this.units < 0n;
    const absolute = negative ? -this.units : this.units;
    const whole = absolute / SCALE;
    const fraction = (absolute % SCALE).toString().padStart(SCALE_DIGITS, '0').replace(/0+$/, '');
    return (negative ? '-' : '') + whole.toString() + (fraction ? '.' + fraction : '');
  }

  toSafeIntegerNumber() {
    const rounded = this.roundToInteger();
    if (rounded > BigInt(Number.MAX_SAFE_INTEGER) || rounded < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw new RangeError('decimal_integer_out_of_safe_range');
    }
    return Number(rounded);
  }
}

module.exports = { Decimal, roundDiv, SCALE_DIGITS };
