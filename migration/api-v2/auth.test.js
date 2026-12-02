'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeDestination } = require('./auth');

test('normalizes and validates email destinations', () => {
  assert.equal(normalizeDestination('email', '  User@Example.COM '), 'user@example.com');
  assert.equal(normalizeDestination('email', 'not-an-email'), null);
  assert.equal(normalizeDestination('email', 'a@b'), null);
  assert.equal(normalizeDestination('email', 'x'.repeat(250) + '@example.com'), null);
});

test('normalizes supported Iranian mobile formats', () => {
  assert.equal(normalizeDestination('sms', '09123456789'), '+989123456789');
  assert.equal(normalizeDestination('sms', '+989123456789'), '+989123456789');
  assert.equal(normalizeDestination('sms', '00989123456789'), '+989123456789');
  assert.equal(normalizeDestination('sms', '989123456789'), '+989123456789');
});

test('rejects unsupported or malformed phone destinations', () => {
  assert.equal(normalizeDestination('sms', '02112345678'), null);
  assert.equal(normalizeDestination('sms', '+12025550123'), null);
  assert.equal(normalizeDestination('sms', '0912345'), null);
  assert.equal(normalizeDestination('unknown', '09123456789'), null);
  assert.equal(normalizeDestination('sms', null), null);
});
