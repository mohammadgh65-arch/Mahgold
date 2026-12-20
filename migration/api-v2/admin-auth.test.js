'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const auth = require('./admin-auth');
const { createRequireAdmin, generateRecoveryCodes, normalizeRecoveryCode, isSixDigitTotp } = auth;

test('step-up accepts exactly six decimal TOTP digits', () => {
  for (const code of ['000000', '123456', '999999']) assert.equal(isSixDigitTotp(code), true);
  for (const code of ['', '12345', '1234567', '12a456', '１２３４５６', null, 123456]) {
    assert.equal(isSixDigitTotp(code), false);
  }
});

test('recovery codes are random, unique, formatted and normalized', () => {
  const codes = generateRecoveryCodes(10);
  assert.equal(codes.length, 10);
  assert.equal(new Set(codes).size, 10);
  for (const code of codes) {
    assert.match(code, /^[A-F0-9]{5}(?:-[A-F0-9]{5}){3}$/);
    assert.equal(normalizeRecoveryCode(code).length, 20);
  }
  assert.equal(normalizeRecoveryCode('ABCDE-12345'), 'ABCDE12345');
  assert.equal(normalizeRecoveryCode(null), '');
});

test('admin session middleware requires a database pool', () => {
  assert.throws(() => createRequireAdmin(null), /pool is required/);
  assert.throws(() => createRequireAdmin({}), /pool is required/);
});
