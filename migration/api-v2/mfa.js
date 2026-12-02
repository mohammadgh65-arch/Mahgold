'use strict';

const crypto = require('node:crypto');

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function encodeBase32(buffer) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32[(value << (5 - bits)) & 31];
  return output;
}

function decodeBase32(input) {
  if (typeof input !== 'string' || !/^[A-Z2-7]+=*$/i.test(input)) {
    throw new Error('Invalid Base32 value');
  }
  const normalized = input.toUpperCase().replace(/=+$/, '');
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of normalized) {
    const index = BASE32.indexOf(char);
    if (index < 0) throw new Error('Invalid Base32 value');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

function generateTotpSecret() {
  return encodeBase32(crypto.randomBytes(20));
}

function totpAtCounter(secret, counter, digits = 6) {
  const key = Buffer.isBuffer(secret) ? secret : decodeBase32(secret);
  const message = Buffer.alloc(8);
  message.writeBigUInt64BE(BigInt(counter));
  const digest = crypto.createHmac('sha1', key).update(message).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary = ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % (10 ** digits)).padStart(digits, '0');
}

function verifyTotp(secret, supplied, nowMs = Date.now(), window = 1) {
  if (typeof supplied !== 'string' || !/^\d{6}$/.test(supplied)) return null;
  const current = Math.floor(nowMs / 30000);
  for (let drift = -window; drift <= window; drift += 1) {
    const counter = current + drift;
    if (counter < 0) continue;
    const expected = totpAtCounter(secret, counter, 6);
    const a = Buffer.from(expected);
    const b = Buffer.from(supplied);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return counter;
  }
  return null;
}

function encryptionKeyFromBase64(value) {
  if (typeof value !== 'string') throw new Error('MFA_ENCRYPTION_KEY is required');
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must decode to exactly 32 bytes');
  return key;
}

function encryptTotpSecret(secret, key) {
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('AES-256 key required');
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Stored binary format: version byte (1) || 12-byte IV || 16-byte GCM tag || ciphertext.
  return Buffer.concat([Buffer.from([1]), iv, tag, ciphertext]);
}

function decryptTotpSecret(payload, key) {
  if (!Buffer.isBuffer(payload) || payload.length < 30 || payload[0] !== 1) {
    throw new Error('Unsupported or invalid encrypted TOTP secret');
  }
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('AES-256 key required');
  const iv = payload.subarray(1, 13);
  const tag = payload.subarray(13, 29);
  const ciphertext = payload.subarray(29);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

function provisioningUri({ secret, account, issuer = 'Mahgold' }) {
  const label = encodeURIComponent(issuer + ':' + account);
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: '6',
    period: '30'
  });
  return 'otpauth://totp/' + label + '?' + query.toString();
}

module.exports = {
  encodeBase32,
  decodeBase32,
  generateTotpSecret,
  totpAtCounter,
  verifyTotp,
  encryptionKeyFromBase64,
  encryptTotpSecret,
  decryptTotpSecret,
  provisioningUri
};
