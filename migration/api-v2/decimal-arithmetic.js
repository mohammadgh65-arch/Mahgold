'use strict';

// Isolated decimal prototype. Inputs are decimal strings; no IEEE-754 conversion.
function pow10(n) {
  if (!Number.isInteger(n) || n < 0 || n > 1000) throw new RangeError('invalid_decimal_scale');
  return 10n ** BigInt(n);
}

function parseDecimal(value) {
  if (typeof value !== 'string' || !/^[+-]?(?:\d+)(?:\.\d+)?$/.test(value)) {
    throw new TypeError('decimal_must_be_plain_string');
  }
  const negative = value[0] === '-';
  const unsigned = /^[+-]/.test(value) ? value.slice(1) : value;
  const [whole, fraction = ''] = unsigned.split('.');
  const digits = `${whole}${fraction}`.replace(/^0+(?=\d)/, '');
  return normalize({ coefficient: (negative ? -1n : 1n) * BigInt(digits || '0'), scale: fraction.length });
}

function normalize(value) {
  let { coefficient, scale } = value;
  if (typeof coefficient !== 'bigint' || !Number.isInteger(scale) || scale < 0) throw new TypeError('invalid_decimal');
  while (scale > 0 && coefficient % 10n === 0n) { coefficient /= 10n; scale -= 1; }
  return { coefficient, scale };
}

function align(a, b) {
  const scale = Math.max(a.scale, b.scale);
  return { a: a.coefficient * pow10(scale - a.scale), b: b.coefficient * pow10(scale - b.scale), scale };
}
function add(a, b) { const x = align(a, b); return normalize({ coefficient: x.a + x.b, scale: x.scale }); }
function subtract(a, b) { return add(a, { coefficient: -b.coefficient, scale: b.scale }); }
function multiply(a, b) { return normalize({ coefficient: a.coefficient * b.coefficient, scale: a.scale + b.scale }); }

function divide(a, b, targetScale) {
  if (b.coefficient === 0n) throw new RangeError('division_by_zero');
  if (!Number.isInteger(targetScale) || targetScale < 0 || targetScale > 1000) throw new RangeError('invalid_target_scale');
  const exponent = targetScale + b.scale - a.scale;
  let numerator = a.coefficient, denominator = b.coefficient;
  if (exponent >= 0) numerator *= pow10(exponent); else denominator *= pow10(-exponent);
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const quotient = numerator / denominator, remainder = numerator % denominator;
  const rounded = (remainder < 0n ? -remainder : remainder) * 2n >= denominator
    ? quotient + (numerator < 0n ? -1n : 1n) : quotient;
  return normalize({ coefficient: rounded, scale: targetScale });
}

function roundHalfAwayFromZero(value, targetScale = 0) {
  if (!Number.isInteger(targetScale) || targetScale < 0 || targetScale > 1000) throw new RangeError('invalid_target_scale');
  if (value.scale <= targetScale) return normalize({ coefficient: value.coefficient * pow10(targetScale - value.scale), scale: targetScale });
  const divisor = pow10(value.scale - targetScale), quotient = value.coefficient / divisor, remainder = value.coefficient % divisor;
  const rounded = (remainder < 0n ? -remainder : remainder) * 2n >= divisor
    ? quotient + (value.coefficient < 0n ? -1n : 1n) : quotient;
  return normalize({ coefficient: rounded, scale: targetScale });
}

function toString(value) {
  const normalized = normalize(value), negative = normalized.coefficient < 0n;
  let digits = (negative ? -normalized.coefficient : normalized.coefficient).toString();
  if (normalized.scale === 0) return `${negative ? '-' : ''}${digits}`;
  digits = digits.padStart(normalized.scale + 1, '0');
  const split = digits.length - normalized.scale;
  return `${negative ? '-' : ''}${digits.slice(0, split)}.${digits.slice(split)}`;
}

module.exports = { parseDecimal, add, subtract, multiply, divide, roundHalfAwayFromZero, toString };
