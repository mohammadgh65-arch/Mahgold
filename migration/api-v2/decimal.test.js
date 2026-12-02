'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Decimal } = require('./decimal');

test('parses decimal strings exactly without binary floating-point conversion', () => {
  assert.equal(Decimal.from('1.005').mul('100').toString(), '100.5');
  assert.equal(Decimal.from('0.1').add('0.2').toString(), '0.3');
});

test('rounds positive and negative midpoint values away from zero like PostgreSQL NUMERIC', () => {
  assert.equal(Decimal.from('100.5').roundToInteger(), 101n);
  assert.equal(Decimal.from('-100.5').roundToInteger(), -101n);
  assert.equal(Decimal.from('100.499999').roundToInteger(), 100n);
  assert.equal(Decimal.from('-100.499999').roundToInteger(), -100n);
});

test('supports explicit decimal exponents', () => {
  assert.equal(Decimal.from('1.005e2').toString(), '100.5');
  assert.equal(Decimal.from('5e-3').toString(), '0.005');
});

test('division uses a deterministic 20-place base-10 scale', () => {
  assert.equal(Decimal.from('1').div('18').toString(), '0.05555555555555555556');
});

test('rejects invalid decimals and division by zero', () => {
  assert.throws(() => Decimal.from('not-a-number'), /invalid_decimal/);
  assert.throws(() => Decimal.from('Infinity'), /invalid_decimal/);
  assert.throws(() => Decimal.from('1').div('0'), /division_by_zero/);
});

test('detects integer overflow before converting a final price to JavaScript Number', () => {
  assert.throws(() => Decimal.from('9007199254740992').toSafeIntegerNumber(), /decimal_integer_out_of_safe_range/);
});


test('rejects JavaScript Number inputs to prevent pre-rounded financial values', () => {
  assert.throws(() => Decimal.from(1.005), /decimal_number_must_be_safe_integer/);
  assert.throws(() => Decimal.from(9007199254740993), /decimal_number_must_be_safe_integer/);
});
