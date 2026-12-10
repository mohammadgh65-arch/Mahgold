'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  revokePendingFactor,
  parseSetupMaterial,
  parseRecoveryMaterial
} = require('./bootstrap-admin-mfa');

test('interrupted MFA cleanup revokes only the matching unconfirmed active factor', async () => {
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

test('setup material parser extracts only the factor reference, account, and manual TOTP key', () => {
  const parsed = parseSetupMaterial([
    'MAHGOLD ADMIN MFA SETUP — CONFIDENTIAL',
    'Factor ID: 123e4567-e89b-12d3-a456-426614174000',
    'Account: admin@example.test',
    'Manual setup key: JBSWY3DPEHPK3PXP',
    'Key type: Time based'
  ].join('\n'));
  assert.deepEqual(parsed, {
    factorId: '123e4567-e89b-12d3-a456-426614174000',
    account: 'admin@example.test',
    secret: 'JBSWY3DPEHPK3PXP'
  });
});

test('setup material parser rejects missing or malformed secret material', () => {
  assert.throws(() => parseSetupMaterial('Account: admin@example.test'), /incomplete or invalid/);
});

test('recovery material parser retains the verified TOTP counter for safe resume', () => {
  const codes = [
    'AAAAA-BBBBB-CCCCC-DDDDD',
    '11111-22222-33333-44444',
    'AAAA1-BBBB2-CCCC3-DDDD4',
    '1111A-2222B-3333C-4444D',
    'ABCDE-FGHIJ-KLMNO-PQRST',
    '12345-67890-ABCDE-FGHIJ',
    'ABCDE-12345-FGHIJ-67890',
    'A1A1A-B2B2B-C3C3C-D4D4D',
    'E5E5E-F6F6F-G7G7G-H8H8H',
    'I9I9I-J0J0J-K1K1K-L2L2L'
  ];
  const parsed = parseRecoveryMaterial([
    'MAHGOLD ADMIN MFA RECOVERY CODES — CONFIDENTIAL',
    'Factor ID: 123e4567-e89b-12d3-a456-426614174000',
    'Account: admin@example.test',
    'Verified TOTP step: 59400000',
    '',
    ...codes
  ].join('\n'));
  assert.equal(parsed.factorId, '123e4567-e89b-12d3-a456-426614174000');
  assert.equal(parsed.account, 'admin@example.test');
  assert.equal(parsed.verifiedStep, 59400000);
  assert.deepEqual(parsed.codes, codes);
});
