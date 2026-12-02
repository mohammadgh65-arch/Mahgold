'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  requireStepUp,
  createRequireAdmin,
  SCOPES,
  generateRecoveryCodes,
  normalizeRecoveryCode
} = require('./admin-auth');

test('only the explicit sensitive-action scopes are accepted', () => {
  assert.equal(SCOPES.has('product.pricing'), true);
  assert.equal(SCOPES.has('orders.status'), true);
  assert.equal(SCOPES.has('unrestricted'), false);
  assert.throws(() => requireStepUp({}, 'unrestricted'), /Unsupported step-up scope/);
  for (const scope of SCOPES) assert.doesNotThrow(() => requireStepUp({}, scope));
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
