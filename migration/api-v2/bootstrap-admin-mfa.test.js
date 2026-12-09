'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { revokePendingFactor } = require('./bootstrap-admin-mfa');

test('interrupted MFA enrollment revokes only the matching unconfirmed active factor', async () => {
  let captured;
  const pool = {
    async query(sql, values) {
      captured = { sql, values };
      return { rowCount: 1, rows: [{ id: values[0] }] };
    }
  };

  assert.equal(await revokePendingFactor(pool, 'pending-factor-id'), true);
  assert.deepEqual(captured.values, ['pending-factor-id']);
  assert.match(captured.sql, /WHERE id = \$1/);
  assert.match(captured.sql, /confirmed_at IS NULL/);
  assert.match(captured.sql, /revoked_at IS NULL/);
  assert.match(captured.sql, /RETURNING id/);
});

test('MFA cleanup is a no-op when no factor was created', async () => {
  let queried = false;
  const pool = { async query() { queried = true; return { rowCount: 0, rows: [] }; } };

  assert.equal(await revokePendingFactor(pool, null), false);
  assert.equal(queried, false);
});

test('MFA cleanup reports when the factor was already confirmed or revoked', async () => {
  const pool = { async query() { return { rowCount: 0, rows: [] }; } };

  assert.equal(await revokePendingFactor(pool, 'already-final-factor'), false);
});
