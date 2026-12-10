'use strict';

// Owner-operated, two-phase MFA bootstrap. Never expose this as an HTTP route.
// --prepare writes the TOTP setup material and exits.
// --confirm verifies TOTP in a separate terminal session and persists recovery codes.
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
function privateFilePath(name) {
  const home = fs.realpathSync(os.homedir());
  const file = path.join(home, name);
  const webRootValue = process.env.MAHGOLD_WEB_ROOT;
  if (webRootValue) {
    const webRoot = fs.realpathSync(webRootValue);
    if (isWithin(webRoot, file)) throw new Error('Refusing to place MFA material inside the web root');
  }
  return file;
}
function writePrivateFile(file, content) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, content, { encoding: 'utf8' });
    fs.fchmodSync(fd, 0o600);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  const stat = fs.lstatSync(file);
  if (stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    fs.unlinkSync(file);
    throw new Error('Private MFA file permissions are not sufficiently restrictive');
  }
}
function readPrivateFile(file) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o077) !== 0) {
    throw new Error('MFA file must be a regular file with owner-only permissions');
  }
  if (typeof process.getuid === 'function' && stat.uid !== process.getuid()) {
    throw new Error('MFA file is not owned by the current account');
  }
  return fs.readFileSync(file, 'utf8');
}
function parseSetupMaterial(content) {
  const factorId = content.match(/^Factor ID:\s*([0-9a-f-]{36})\s*$/im);
  const account = content.match(/^Account:\s*([^\r\n]+)\s*$/im);
  const secret = content.match(/^Manual setup key:\s*([A-Z2-7]+)\s*$/im);
  if (!factorId || !account || !secret) throw new Error('Setup file is incomplete or invalid');
  return { factorId: factorId[1], account: account[1].trim().toLowerCase(), secret: secret[1] };
}
function parseRecoveryMaterial(content) {
  const factorId = content.match(/^Factor ID:\s*([0-9a-f-]{36})\s*$/im);
  const account = content.match(/^Account:\s*([^\r\n]+)\s*$/im);
  const step = content.match(/^Verified TOTP step:\s*(\d+)\s*$/im);
  const codes = content.split(/\r?\n/).filter((line) => /^[A-F0-9]{5}(?:-[A-F0-9]{5}){3}$/.test(line.trim()));
  if (!factorId || !account || !step || codes.length !== 10) throw new Error('Recovery file is incomplete or invalid');
  return { factorId: factorId[1], account: account[1].trim().toLowerCase(), verifiedStep: Number(step[1]), codes };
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
function loadConfiguration() {
  const email = required('ADMIN_EMAIL').trim().toLowerCase();
  const recoverySecret = required('RECOVERY_HMAC_SECRET');
  if (Buffer.byteLength(recoverySecret, 'utf8') < 32) throw new Error('RECOVERY_HMAC_SECRET must be at least 32 bytes');
  const key = Buffer.from(required('MFA_ENCRYPTION_KEY'), 'base64');
  if (key.length !== 32) throw new Error('MFA_ENCRYPTION_KEY must decode to 32 bytes');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('ADMIN_EMAIL is invalid');
  return { email, recoverySecret, key };
}
async function openStagePool() {
  const pool = new Pool({ connectionString: required('DATABASE_URL'), max: 1, ssl: false });
  try {
    const database = await pool.query('SELECT current_database() AS database_name');
    if (!/_stage$/i.test(database.rows[0].database_name)) {
      throw new Error('Refusing to enroll administrator MFA outside a database ending in _stage');
    }
    return pool;
  } catch (error) {
    await pool.end();
    throw error;
  }
}
async function findAdmin(pool, email) {
  const user = await pool.query(
    'SELECT u.id, u.email FROM public.app_users u ' +
    'JOIN public.store_admins a ON a.user_id = u.id ' +
    'WHERE u.email = $1 AND u.role = \'admin\' AND u.is_active = true',
    [email]
  );
  if (user.rowCount !== 1) throw new Error('No active owner-provisioned administrator matches ADMIN_EMAIL');
  return user.rows[0];
}
async function prepare(pool, config) {
  const setupFile = privateFilePath('mahgold-mfa-setup.txt');
  const recoveryFile = privateFilePath('mahgold-mfa-recovery.txt');
  if (fs.existsSync(setupFile)) throw new Error('The MFA setup file already exists; complete or securely remove the previous setup first');
  if (fs.existsSync(recoveryFile)) throw new Error('A recovery-code file already exists; save and securely remove it before preparing another factor');

  const user = await findAdmin(pool, config.email);
  const existing = await pool.query(
    'SELECT id, confirmed_at, created_at FROM mahgold_private.admin_mfa_factors ' +
    'WHERE user_id = $1 AND revoked_at IS NULL',
    [user.id]
  );
  for (const factor of existing.rows) {
    if (factor.confirmed_at) throw new Error('An active MFA factor already exists; refusing to create another');
    if (new Date(factor.created_at).getTime() > Date.now() - 24 * 60 * 60 * 1000) {
      throw new Error('A recent pending MFA factor exists. Use --confirm with its private setup file; do not prepare another.');
    }
    await revokePendingFactor(pool, factor.id);
  }

  const secret = generateTotpSecret();
  const encrypted = encryptTotpSecret(secret, config.key);
  const inserted = await pool.query(
    'INSERT INTO mahgold_private.admin_mfa_factors ' +
    '(user_id, secret_ciphertext, encryption_key_version) VALUES ($1, $2, 1) RETURNING id',
    [user.id, encrypted]
  );
  const factorId = inserted.rows[0].id;
  try {
    writePrivateFile(setupFile,
      'MAHGOLD ADMIN MFA SETUP — CONFIDENTIAL\n' +
      'Factor ID: ' + factorId + '\n' +
      'Account: ' + config.email + '\n' +
      'Manual setup key: ' + secret + '\n' +
      'Key type: Time based\n' +
      'Issuer: Mahgold\n' +
      'Digits: 6\n' +
      'Period: 30 seconds\n' +
      'Do not share this file or its contents.\n'
    );
  } catch (error) {
    await revokePendingFactor(pool, factorId);
    throw error;
  }
  stdout.write('MFA setup material saved to a private file outside the website.\n');
  stdout.write('Open in cPanel File Manager: ' + setupFile + '\n');
  stdout.write('Add the manual setup key to Google Authenticator using Time based / 6 digits.\n');
  stdout.write('Preparation is complete. You may close this terminal now.\n');
  stdout.write('When ready, open a NEW terminal and run the --confirm command.\n');
}
async function confirm(pool, config) {
  const setupFile = privateFilePath('mahgold-mfa-setup.txt');
  const recoveryFile = privateFilePath('mahgold-mfa-recovery.txt');
  if (!fs.existsSync(setupFile)) throw new Error('MFA setup file is missing; run --prepare first');
  const setup = parseSetupMaterial(readPrivateFile(setupFile));
  if (setup.account !== config.email) throw new Error('Setup file account does not match ADMIN_EMAIL');

  const user = await findAdmin(pool, config.email);
  const factorResult = await pool.query(
    'SELECT id, confirmed_at, revoked_at FROM mahgold_private.admin_mfa_factors WHERE id = $1 AND user_id = $2',
    [setup.factorId, user.id]
  );
  if (factorResult.rowCount !== 1 || factorResult.rows[0].revoked_at) {
    throw new Error('The pending MFA factor is missing or revoked; run --prepare again');
  }
  if (factorResult.rows[0].confirmed_at) {
    if (!fs.existsSync(recoveryFile)) throw new Error('MFA is already confirmed, but the recovery file is missing; do not reset the factor');
    const saved = parseRecoveryMaterial(readPrivateFile(recoveryFile));
    if (saved.factorId !== setup.factorId || saved.account !== config.email) throw new Error('Recovery file does not match the confirmed factor');
    fs.unlinkSync(setupFile);
    stdout.write('MFA was already confirmed. Recovery codes remain in the private recovery file.\n');
    stdout.write('Open and save: ' + recoveryFile + '\n');
    return;
  }

  let codes;
  let verifiedStep;
  if (fs.existsSync(recoveryFile)) {
    const saved = parseRecoveryMaterial(readPrivateFile(recoveryFile));
    if (saved.factorId !== setup.factorId || saved.account !== config.email) {
      throw new Error('An unrelated recovery file exists; refusing to overwrite it');
    }
    codes = saved.codes;
    verifiedStep = saved.verifiedStep;
    stdout.write('A previous confirmation attempt was interrupted; resuming with its protected recovery-code file.\n');
  } else {
    const rl = readline.createInterface({ input: stdin, output: stdout });
    const abortController = new AbortController();
    const abort = () => abortController.abort();
    rl.on('SIGINT', abort);
    process.once('SIGHUP', abort);
    process.once('SIGTERM', abort);
    let code;
    try {
      code = (await rl.question(
        'Enter the current 6-digit authenticator code to confirm enrollment: ',
        { signal: abortController.signal }
      )).trim();
    } finally {
      rl.close();
    }
    verifiedStep = verifyTotp(setup.secret, code, Date.now(), 1);
    if (verifiedStep === null) {
      throw new Error('TOTP verification failed. The pending factor and setup file are retained; retry --confirm with a fresh code.');
    }
    codes = recoveryCodes();
    writePrivateFile(recoveryFile,
      'MAHGOLD ADMIN MFA RECOVERY CODES — CONFIDENTIAL\n' +
      'Factor ID: ' + setup.factorId + '\n' +
      'Account: ' + config.email + '\n' +
      'Verified TOTP step: ' + verifiedStep + '\n' +
      'Each code can be used once. Store offline, then delete this file.\n\n' +
      codes.join('\n') + '\n'
    );
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const locked = await client.query(
      'SELECT id, confirmed_at, revoked_at FROM mahgold_private.admin_mfa_factors ' +
      'WHERE id = $1 AND user_id = $2 FOR UPDATE',
      [setup.factorId, user.id]
    );
    if (locked.rowCount !== 1 || locked.rows[0].revoked_at || locked.rows[0].confirmed_at) {
      throw new Error('Pending MFA factor changed before confirmation');
    }
    const confirmation = await client.query(
      'UPDATE mahgold_private.admin_mfa_factors SET confirmed_at = now(), last_used_step = $2 ' +
      'WHERE id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL RETURNING id',
      [setup.factorId, verifiedStep]
    );
    if (confirmation.rowCount !== 1) throw new Error('Could not confirm the pending MFA factor');
    await client.query(
      'UPDATE mahgold_private.admin_recovery_codes SET revoked_at = now() ' +
      'WHERE user_id = $1 AND revoked_at IS NULL',
      [user.id]
    );
    for (const recoveryCode of codes) {
      await client.query(
        'INSERT INTO mahgold_private.admin_recovery_codes (user_id, code_digest) VALUES ($1, $2)',
        [user.id, mac(config.recoverySecret, user.id + ':' + normalizeCode(recoveryCode))]
      );
    }
    await client.query('COMMIT');
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    throw error;
  } finally {
    client.release();
  }

  fs.unlinkSync(setupFile);
  stdout.write('MFA enrollment confirmed successfully.\n');
  stdout.write('Recovery codes saved privately at: ' + recoveryFile + '\n');
  stdout.write('Save the codes offline, then delete that file. Never share them.\n');
}
async function main() {
  const mode = process.argv[2];
  if (mode !== '--prepare' && mode !== '--confirm') {
    throw new Error('Usage: node bootstrap-admin-mfa.js --prepare OR --confirm');
  }
  const config = loadConfiguration();
  const pool = await openStagePool();
  try {
    if (mode === '--prepare') await prepare(pool, config);
    else await confirm(pool, config);
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error('Admin MFA bootstrap failed:', error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  revokePendingFactor,
  isWithin,
  parseSetupMaterial,
  parseRecoveryMaterial
};
