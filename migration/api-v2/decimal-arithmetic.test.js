'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const d = require('./decimal-arithmetic');
const p = d.parseDecimal, s = d.toString;

test('exact multiplication preserves decimal digits', () => {
  assert.equal(s(d.multiply(p('1.005'), p('100'))), '100.5');
  assert.equal(s(d.multiply(p('12345678901234567890.123'), p('100'))), '1234567890123456789012.3');
});
test('rounds half away from zero at integer boundary', () => {
  assert.equal(s(d.roundHalfAwayFromZero(d.multiply(p('1.005'), p('100')))), '101');
  assert.equal(s(d.roundHalfAwayFromZero(d.multiply(p('1.004'), p('100')))), '100');
  assert.equal(s(d.roundHalfAwayFromZero(p('0.5'))), '1');
  assert.equal(s(d.roundHalfAwayFromZero(p('0.4999'))), '0');
  assert.equal(s(d.roundHalfAwayFromZero(p('1.5'))), '2');
  assert.equal(s(d.roundHalfAwayFromZero(p('-1.5'))), '-2');
});
test('addition and subtraction align scales exactly', () => {
  assert.equal(s(d.add(p('0.1'), p('0.02'))), '0.12');
  assert.equal(s(d.subtract(p('10.00'), p('0.125'))), '9.875');
});
test('division uses explicit target scale and half-away rounding', () => {
  assert.equal(s(d.divide(p('1'), p('18'), 6)), '0.055556');
  assert.equal(s(d.divide(p('-1'), p('8'), 2)), '-0.13');
  assert.throws(() => d.divide(p('1'), p('0'), 4), /division_by_zero/);
});
test('rejects exponent notation, numeric inputs, and malformed strings', () => {
  for (const value of ['1e3', '.5', '1.', ' 1.2', '1.2 ', 'abc', 1.2, 100]) {
    assert.throws(() => p(value), /decimal_must_be_plain_string/);
  }
});
