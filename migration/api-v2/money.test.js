'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { multiplyToman, addToman, toSafeIntegerNumber } = require('./money');

test('multiplies unit price by positive quantity using exact BigInt arithmetic', () => {
  assert.equal(multiplyToman('1234567890123', 99), '122222221122177');
  assert.equal(multiplyToman('0', 1), '0');
});

test('rejects multiplication that exceeds PostgreSQL BIGINT', () => {
  assert.throws(() => multiplyToman('9223372036854775807', 2), /postgres_bigint_overflow/);
  assert.throws(() => multiplyToman('9223372036854775808', 1), /postgres_bigint_overflow/);
});

test('sums order components exactly and rejects BIGINT overflow', () => {
  assert.equal(addToman('100000000000', '25000000000', '5000'), '125000005000');
  assert.equal(addToman('9223372036854775806', '1'), '9223372036854775807');
  assert.throws(() => addToman('9223372036854775807', '1'), /postgres_bigint_overflow/);
});

test('requires integer-string nonnegative toman amounts and positive safe integer quantity', () => {
  for (const invalid of [100, -1, '01', '1.0', '1e3', '-1', '']) {
    assert.throws(() => multiplyToman(invalid, 1));
  }
  for (const invalid of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, '2']) {
    assert.throws(() => multiplyToman('100', invalid), /invalid_quantity/);
  }
  assert.throws(() => addToman(), /amounts_required/);
});

test('converts only values inside JavaScript safe integer range to Number', () => {
  assert.equal(toSafeIntegerNumber('9007199254740991'), Number.MAX_SAFE_INTEGER);
  assert.throws(() => toSafeIntegerNumber('9007199254740992'), /javascript_safe_integer_overflow/);
});
