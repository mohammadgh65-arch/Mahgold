'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { hashAdminPassword, verifyAdminPassword } = require('./admin-auth');

test('administrator passwords use versioned scrypt verifiers and verify in constant-time path', async () => {
  const password = 'Mahgold-Stage-Strong-2026!';
  const encoded = await hashAdminPassword(password);
  assert.match(encoded, /^\$scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{86}$/);
  assert.equal(await verifyAdminPassword(password, encoded), true);
  assert.equal(await verifyAdminPassword('not-the-password', encoded), false);
  assert.equal(await verifyAdminPassword(password, 'plaintext-password'), false);
});

test('administrator password hashing rejects weak or oversized inputs', async () => {
  await assert.rejects(() => hashAdminPassword('short'), /12 and 256/);
  await assert.rejects(() => hashAdminPassword('x'.repeat(257)), /12 and 256/);
  assert.equal(await verifyAdminPassword('x'.repeat(257), 'invalid'), false);
});
