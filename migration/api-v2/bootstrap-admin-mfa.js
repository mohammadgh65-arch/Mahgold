'use strict';

// Owner-operated, one-time bootstrap utility. Never expose this as an HTTP route.
const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { Pool } = require('pg');
const {
  generateTotpSecret,
  encryptTotpSecret,
  provisioningUri,
  verifyTotp
} = require('./mfa');

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(name + ' is required');
  return value;
}
function mac(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}
function recoveryCodes(count = 10) {
  return Array.from({ length: count }, () =>
    crypto.randomBytes(10).toString('hex').toUpperCase().match(/.{1,5}/g).join('-'));
}
function normalizeCode(value) {
  return value.replace(/-/g, '').trim().toUpperCase();
}

async function revokePendingFactor(pool, factorId) {
  if (!factorId) return false;
  const result = await pool.query(
    'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() ' +
    'WHERE id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL RETURNING id',
    [factorId]
  );
  return result.rowCount === 1;
}

async function main() {
  const databaseUrl = required('DATABASE_URL');
  const email = required('ADMIN_EMAIL').trim().toLowerCase();
  const recoverySecret = required('RECOVERY_HMAC_SECRET');
  if (Buffer.byteLength(recoverySecret, 'utf8') < 32) throw new Error('RECOVERY_HMAC_SECRET must be at least 32 bytes');
  const key = Buffer.from(required('MFA_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must decode to 32 bytes');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('ADMIN_EMAIL is invalid');

  const pool = new Pool({ connectionString: databaseUrl, max: 1, ssl: false });
  const database = await pool.query('SELECT current_database() AS database_name');
  if (!/_stage$/i.test(database.rows[0].database_name)) {
    await pool.end();
    throw new Error('Refusing to enroll administrator MFA outside a database ending in _stage');
  }
  const rl = readline.createInterface({ input: stdin, output: stdout });
  let factorId;
  let factorConfirmed = false;
  const abortController = new AbortController();
  rl.on('SIGINT', () => abortController.abort());
  try {
    const user = await pool.query(
      'SELECT u.id, u.email FROM public.app_users u ' +
      'JOIN public.store_admins a ON a.user_id = u.id ' +
      'WHERE u.email = $1 AND u.role = \'admin\' AND u.is_active = true',
      [email]
    );
    if (user.rowCount !== 1) throw new Error('No active owner-provisioned administrator matches ADMIN_EMAIL');

    const existing = await pool.query(
      'SELECT id, confirmed_at, created_at FROM mahgold_private.admin_mfa_factors ' +
      'WHERE user_id = $1 AND revoked_at IS NULL',
      [user.rows[0].id]
    );
    for (const factor of existing.rows) {
      if (factor.confirmed_at || new Date(factor.created_at).getTime() > Date.now() - 10 * 60 * 1000) {
        throw new Error('An active or recent pending MFA factor exists; refusing to replace it');
      }
      await pool.query(
        'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() WHERE id = $1 AND confirmed_at IS NULL',
        [factor.id]
      );
    }

    const secret = generateTotpSecret();
    const encrypted = encryptTotpSecret(secret, key);
    const inserted = await pool.query(
      'INSERT INTO mahgold_private.admin_mfa_factors ' +
      '(user_id, secret_ciphertext, encryption_key_version) VALUES ($1, $2, 1) RETURNING id',
      [user.rows[0].id, encrypted]
    );
    factorId = inserted.rows[0].id;

    stdout.write('\n=== GOOGLE AUTHENTICATOR SETUP ===\n');
    stdout.write('Choose: Enter a setup key (NOT scan barcode).\n');
    stdout.write('Account name: ' + email + '\n');
    stdout.write('Your key (copy ONLY this 32-character value):\n');
    stdout.write(secret + '\n');
    stdout.write('Key type: Time based\n');
    stdout.write('Do not enter the otpauth URI or the 6-digit code as the key.\n');
    stdout.write('This seed is displayed once. Keep it private; do not share it.\n\n');
    const code = (await rl.question(
      'Enter the current 6-digit authenticator code to confirm enrollment: ',
      { signal: abortController.signal }
    )).trim();
    const step = verifyTotp(secret, code, Date.now(), 1);
    if (step === null) {
      await pool.query(
        'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() WHERE id = $1 AND confirmed_at IS NULL',
        [factorId]
      );
      throw new Error('TOTP verification failed; pending factor was revoked');
    }

    const codes = recoveryCodes();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const confirmation = await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET confirmed_at = now(), last_used_step = $2 ' +
        'WHERE id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL RETURNING id',
        [factorId, step]
      );
      if (confirmation.rowCount !== 1) throw new Error('Could not confirm the pending MFA factor');
      await client.query(
        'UPDATE mahgold_private.admin_recovery_codes SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [user.rows[0].id]
      );
      for (const recoveryCode of codes) {
        await client.query(
          'INSERT INTO mahgold_private.admin_recovery_codes (user_id, code_digest) VALUES ($1, $2)',
          [user.rows[0].id, mac(recoverySecret, user.rows[0].id + ':' + normalizeCode(recoveryCode))]
        );
      }
      await client.query('COMMIT');
      factorConfirmed = true;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      throw error;
    } finally {
      client.release();
    }

    stdout.write('\nMFA enrollment confirmed. Save these recovery codes offline; they are shown once only:\n');
    for (const codeValue of codes) stdout.write(codeValue + '\n');
    stdout.write('\nRemove the temporary shell environment values from your session when finished.\n');
  } finally {
    try {
      if (factorId && !factorConfirmed) {
        const revoked = await revokePendingFactor(pool, factorId);
        if (revoked) stdout.write('Interrupted enrollment detected; the pending MFA factor was revoked.\\n');
      }
    } catch (cleanupError) {
      console.error('Could not revoke the pending MFA factor automatically:', cleanupError.message);
    } finally {
      rl.close();
      await pool.end();
    }
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Admin MFA bootstrap failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { revokePendingFactor };
