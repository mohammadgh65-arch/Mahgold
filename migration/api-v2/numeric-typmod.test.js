'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeNumericTypmod } = require('./numeric-typmod');

test('accepts exact upper boundaries for all product and quote typmods', () => {
  assert.equal(normalizeNumericTypmod('999999999.999', 12, 3), '999999999.999');
  assert.equal(normalizeNumericTypmod('999.99', 5, 2), '999.99');
  assert.equal(normalizeNumericTypmod('9999.999', 7, 3), '9999.999');
  assert.equal(normalizeNumericTypmod('9999999999.9999', 14, 4), '9999999999.9999');
  assert.equal(normalizeNumericTypmod('9999.9999', 8, 4), '9999.9999');
  assert.equal(normalizeNumericTypmod('9999999999999999.99', 18, 2), '9999999999999999.99');
});

test('rejects values that round beyond NUMERIC precision capacity', () => {
  assert.throws(() => normalizeNumericTypmod('999999999.9995', 12, 3), /numeric_field_overflow/);
  assert.throws(() => normalizeNumericTypmod('999.995', 5, 2), /numeric_field_overflow/);
  assert.throws(() => normalizeNumericTypmod('10000.000', 7, 3), /numeric_field_overflow/);
  assert.throws(() => normalizeNumericTypmod('10000000000.0000', 14, 4), /numeric_field_overflow/);
  assert.throws(() => normalizeNumericTypmod('10000.0000', 8, 4), /numeric_field_overflow/);
  assert.throws(() => normalizeNumericTypmod('10000000000000000.00', 18, 2), /numeric_field_overflow/);
});

test('matches PostgreSQL half-away-from-zero assignment rounding at declared scale', () => {
  assert.equal(normalizeNumericTypmod('1.2345', 12, 3), '1.235');
  assert.equal(normalizeNumericTypmod('-1.2345', 12, 3), '-1.235');
  assert.equal(normalizeNumericTypmod('1.2344', 12, 3), '1.234');
  assert.equal(normalizeNumericTypmod('999999999.9994', 12, 3), '999999999.999');
  assert.throws(() => normalizeNumericTypmod('999999999.9995', 12, 3), /numeric_field_overflow/);
});

test('rejects malformed values and unsupported typmod definitions', () => {
  assert.throws(() => normalizeNumericTypmod('NaN', 12, 3), /invalid_decimal/);
  assert.throws(() => normalizeNumericTypmod('1.2', 0, 2), /invalid_numeric_typmod/);
  assert.throws(() => normalizeNumericTypmod('1.2', 5, 6), /invalid_numeric_typmod/);
  assert.throws(() => normalizeNumericTypmod('1.2', 5, 21), /invalid_numeric_typmod/);
});

test('validates exact product API decimal scales without assignment rounding', () => {
  const { isExactNumericTypmodInput } = require('./numeric-typmod');
  assert.equal(isExactNumericTypmodInput('1.234', 12, 3), true);
  assert.equal(isExactNumericTypmodInput('1.2345', 12, 3), false);
  assert.equal(isExactNumericTypmodInput('1.2340', 12, 3), false);
  assert.equal(isExactNumericTypmodInput('999999999', 12, 3), true);
  assert.equal(isExactNumericTypmodInput('1000000000', 12, 3), false);
  assert.equal(isExactNumericTypmodInput('24.00', 5, 2), true);
  assert.equal(isExactNumericTypmodInput('24.001', 5, 2), false);
  assert.equal(isExactNumericTypmodInput('1e-3', 12, 3), false);
  assert.equal(isExactNumericTypmodInput('-1.000', 12, 3), false);
});

test('does not silently accept negative values as a business rule', () => {
  // NUMERIC itself permits negatives; the table CHECK constraints reject them.
  assert.equal(normalizeNumericTypmod('-1.250', 12, 3), '-1.25');
});
