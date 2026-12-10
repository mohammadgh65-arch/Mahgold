'use strict';

// Owner-operated, one-time bootstrap utility. Never expose this as an HTTP route.
// TOTP seed and recovery codes are written to a mode-0600 file outside the web root;
// neither secret is printed to stdout/stderr.
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { Pool } = require('pg');
const {
  generateTotpSecret,
  encryptTotpSecret,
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
function isWithin(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative));
}
function privateSecretFilePath() {
  const home = fs.realpathSync(os.homedir());
  const file = path.join(home, 'mahgold-mfa-setup.txt');
  const webRootValue = process.env.MAHGOLD_WEB_ROOT;
  if (webRootValue) {
    const webRoot = fs.realpathSync(webRootValue);
    if (isWithin(webRoot, file)) throw new Error('Refusing to place MFA material inside the web root');
  }
  if (fs.existsSync(file)) throw new Error('The private MFA setup file already exists; remove it only after checking its contents are no longer needed');
  return file;
}
function writePrivateFile(file, content, exclusive = false) {
  const flags = exclusive ? 'wx' : 'w';
  const fd = fs.openSync(file, flags, 0o600);
  try {
    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    fs.fchmodSync(fd, 0o600);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const stat = fs.statSync(file);
  if ((stat.mode & 0o077) !== 0) {
    fs.unlinkSync(file);
    throw new Error('Private MFA file permissions are not sufficiently restrictive');
  }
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
  let secretFile;
  const abortController = new AbortController();
  const abortEnrollment = () => abortController.abort();
  rl.on('SIGINT', abortEnrollment);
  process.once('SIGTERM', abortEnrollment);
  process.once('SIGHUP', abortEnrollment);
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

    secretFile = privateSecretFilePath();
    writePrivateFile(secretFile,
      'MAHGOLD ADMIN MFA SETUP — CONFIDENTIAL\n' +
      'Account: ' + email + '\n' +
      'Manual setup key (Google Authenticator → Enter a setup key):\n' +
      secret + '\n' +
      'Key type: Time based\n' +
      'Issuer: Mahgold\n' +
      'Digits: 6\n' +
      'Period: 30 seconds\n' +
      'Do not share this file or its contents.\n',
      true
    );

    stdout.write('\nMFA setup material was saved to a private file outside the website.\n');
    stdout.write('Open cPanel File Manager in another tab and open: ' + secretFile + '\n');
    stdout.write('Enter only the manual setup key in Google Authenticator. Do not copy the file contents into this chat.\n');
    stdout.write('After adding the account, return here and enter its current 6-digit code.\n\n');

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
    // Persist recovery codes before the database commit. If the file cannot be
    // written, no factor or recovery-code change is committed; if the process
    // is interrupted after commit, the user still has the codes in this file.
    writePrivateFile(secretFile,
      'MAHGOLD ADMIN MFA RECOVERY CODES — CONFIDENTIAL\\n' +
      'Account: ' + email + '\\n' +
      'Each code can be used once. Store offline, then delete this file.\\n\\n' +
      codes.join('\\n') + '\\n'
    );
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

    stdout.write('\nMFA enrollment confirmed. The private file now contains your one-time recovery codes.\n');
    stdout.write('Open it in cPanel File Manager, save the codes offline, then permanently delete the file.\n');
    stdout.write('Do not paste the codes or file contents into this chat.\n');
  } finally {
    try {
      if (factorId && !factorConfirmed) {
        const revoked = await revokePendingFactor(pool, factorId);
        if (revoked) stdout.write('Interrupted enrollment detected; the pending MFA factor was revoked.\n');
      }
    } catch (cleanupError) {
      console.error('Could not revoke the pending MFA factor automatically:', cleanupError.message);
    } finally {
      if (secretFile && !factorConfirmed) {
        try { if (fs.existsSync(secretFile)) fs.unlinkSync(secretFile); } catch (_) {}
      }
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

module.exports = { revokePendingFactor, isWithin };
