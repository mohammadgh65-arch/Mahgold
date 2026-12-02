'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  encodeBase32,
  decodeBase32,
  totpAtCounter,
  verifyTotp,
  encryptTotpSecret,
  decryptTotpSecret,
  provisioningUri
} = require('./mfa');

test('Base32 round-trip', () => {
  const source = Buffer.from('Mahgold MFA secret');
  assert.deepEqual(decodeBase32(encodeBase32(source)), source);
});

test('RFC 4226 HOTP vectors through the TOTP counter primitive', () => {
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(totpAtCounter(secret, 0), '755224');
  assert.equal(totpAtCounter(secret, 1), '287082');
  assert.equal(verifyTotp(secret, '755224', 0, 0), 0);
  assert.equal(verifyTotp(secret, '287082', 30000, 0), 1);
  assert.equal(verifyTotp(secret, '000000', 30000, 0), null);
});

test('AES-256-GCM protects TOTP seeds and rejects tampering', () => {
  const key = Buffer.alloc(32, 7);
  const encrypted = encryptTotpSecret('JBSWY3DPEHPK3PXP', key);
  assert.equal(decryptTotpSecret(encrypted, key), 'JBSWY3DPEHPK3PXP');
  const tampered = Buffer.from(encrypted);
  tampered[tampered.length - 1] ^= 1;
  assert.throws(() => decryptTotpSecret(tampered, key));
});

test('provisioning URI includes issuer, secret and standard TOTP parameters', () => {
  const uri = provisioningUri({ secret: 'JBSWY3DPEHPK3PXP', account: 'admin@example.test' });
  assert.match(uri, /^otpauth:\/\/totp\//);
  assert.match(uri, /issuer=Mahgold/);
  assert.match(uri, /digits=6/);
  assert.match(uri, /period=30/);
});
