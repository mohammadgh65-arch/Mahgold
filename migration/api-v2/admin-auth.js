'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { promisify } = require('node:util');
const scryptAsync = promisify(crypto.scrypt);
const ADMIN_PASSWORD_N = 16384;
const ADMIN_PASSWORD_R = 8;
const ADMIN_PASSWORD_P = 1;
const ADMIN_PASSWORD_BYTES = 64;
const {
  verifyTotp,
  generateTotpSecret,
  encryptTotpSecret,
  decryptTotpSecret,
  provisioningUri
} = require('./mfa');

const COOKIE = 'mahgold_session';
const SESSION_SECONDS = 8 * 60 * 60;
const STEP_UP_SECONDS = 120;
const OTP_SECONDS = 300;
const MAX_ATTEMPTS = 5;
const SCOPES = new Set([
  'product.pricing',
  'market_quotes.write',
  'store_settings.financial',
  'orders.status',
  'admin.membership',
  'orders.archive',
  'inventory.reconcile',
  'product.catalog',
  'category.catalog',
  'store_content.write',
  'media.upload',
  'media.delete',
  'store_settings.public'
]);

function requireSecret(value, name) {
  if (!value || Buffer.byteLength(value, 'utf8') < 32) throw new Error(name + ' must be at least 32 bytes');
}
function mac(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}
function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}
function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function cookieValue(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) {
      try { return decodeURIComponent(part.slice(i + 1).trim()); } catch (_) { return null; }
    }
  }
  return null;
}
function setCookie(res, value, expiresAt) {
  res.cookie(COOKIE, value, {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/',
    maxAge: Math.max(0, expiresAt.getTime() - Date.now())
  });
}
function clearCookie(res) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
}
function generateRecoveryCodes(count = 10) {
  return Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(10).toString('hex').toUpperCase();
    return raw.match(/.{1,5}/g).join('-');
  });
}
function normalizeRecoveryCode(value) {
  return typeof value === 'string' ? value.replace(/-/g, '').trim().toUpperCase() : '';
}

async function hashAdminPassword(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') < 12 ||
      Buffer.byteLength(password, 'utf8') > 256) {
    throw new Error('Admin password must be between 12 and 256 UTF-8 bytes');
  }
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, ADMIN_PASSWORD_BYTES, {
    N: ADMIN_PASSWORD_N, r: ADMIN_PASSWORD_R, p: ADMIN_PASSWORD_P,
    maxmem: 64 * 1024 * 1024
  });
  return '$scrypt$16384$8$1
function createAdminAuthRouter({
  pool,
  otpHmacSecret,
  rateHmacSecret,
  recoveryHmacSecret,
  mfaEncryptionKey,
  sendAdminOtp
}) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('pool is required');
  requireSecret(otpHmacSecret, 'OTP_HMAC_SECRET');
  requireSecret(rateHmacSecret, 'RATE_HMAC_SECRET');
  requireSecret(recoveryHmacSecret, 'RECOVERY_HMAC_SECRET');
  if (!Buffer.isBuffer(mfaEncryptionKey) || mfaEncryptionKey.length !== 32) {
    throw new Error('MFA_ENCRYPTION_KEY must be a 32-byte Buffer');
  }

  const router = express.Router();

  const requireAdmin = createRequireAdmin(pool);

  function requireCsrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied ? mac(rateHmacSecret, 'csrf:' + supplied) : '';
    if (!equalHex(actual, req.admin.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    next();
  }

  async function enforceMfaRateLimit(db, userId, action, max, windowSeconds) {
    const windowMs = windowSeconds * 1000;
    const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const scopeDigest = mac(rateHmacSecret, 'admin-mfa:' + userId + ':' + action);
    const result = await db.query(
      'INSERT INTO mahgold_private.auth_rate_limits ' +
      '(scope_digest, window_started_at, request_count, updated_at) VALUES ($1, $2, 1, now()) ' +
      'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
      'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
      'WHERE mahgold_private.auth_rate_limits.request_count < $3 RETURNING request_count',
      [scopeDigest, windowStart, max]
    );
    return result.rowCount === 1;
  }

  async function enforcePasswordLoginRateLimit(db, username, ip) {
    const windowMs = 15 * 60 * 1000;
    const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const entries = [
      { key: mac(rateHmacSecret, 'admin-password-username:' + username), max: 10 },
      { key: mac(rateHmacSecret, 'admin-password-ip:' + ip), max: 30 }
    ];
    for (const entry of entries) {
      const result = await db.query(
        'INSERT INTO mahgold_private.auth_rate_limits ' +
        '(scope_digest, window_started_at, request_count, updated_at) VALUES ($1, $2, 1, now()) ' +
        'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
        'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
        'WHERE mahgold_private.auth_rate_limits.request_count < $3 RETURNING request_count',
        [entry.key, windowStart, entry.max]
      );
      if (result.rowCount !== 1) return false;
    }
    return true;
  }

  async function verifyAndConsumeTotp(client, userId, suppliedCode) {
    const result = await client.query(
      'SELECT id, secret_ciphertext, last_used_step FROM mahgold_private.admin_mfa_factors ' +
      'WHERE user_id = $1 AND factor_type = \'totp\' AND confirmed_at IS NOT NULL ' +
      'AND revoked_at IS NULL FOR UPDATE',
      [userId]
    );
    if (result.rowCount !== 1) return false;
    const factor = result.rows[0];
    const secret = decryptTotpSecret(factor.secret_ciphertext, mfaEncryptionKey);
    const step = verifyTotp(secret, suppliedCode, Date.now(), 1);
    if (step === null) return false;
    const updated = await client.query(
      'UPDATE mahgold_private.admin_mfa_factors SET last_used_step = $2 ' +
      'WHERE id = $1 AND (last_used_step IS NULL OR last_used_step < $2)',
      [factor.id, step]
    );
    return updated.rowCount === 1;
  }

  router.post('/login/password', async (req, res, next) => {
    const username = typeof (req.body && req.body.username) === 'string'
      ? req.body.username.trim().toLowerCase() : '';
    const password = req.body && req.body.password;
    const totp = req.body && req.body.totp;
    if (!/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) ||
        typeof password !== 'string' || Buffer.byteLength(password, 'utf8') < 12 ||
        Buffer.byteLength(password, 'utf8') > 256 ||
        typeof totp !== 'string' || !/^\\d{6}$/.test(totp)) {
      return res.status(400).json({ ok: false, error: 'invalid_login_request' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      if (!(await enforcePasswordLoginRateLimit(client, username, ip))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-password-login:' + username]);
      const result = await client.query(
        'SELECT c.user_id, c.password_hash, c.failed_attempts, c.locked_until, u.email, u.full_name ' +
        'FROM mahgold_private.admin_login_credentials c ' +
        'JOIN public.app_users u ON u.id = c.user_id ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE c.username = $1 AND u.role = \'admin\' AND u.is_active = true FOR UPDATE OF c, u',
        [username]
      );
      if (result.rowCount !== 1) {
        await client.query('COMMIT');
        return res.status(401).json({ ok: false, error: 'invalid_credentials_or_mfa' });
      }

      const credential = result.rows[0];
      if (credential.locked_until && new Date(credential.locked_until).getTime() > Date.now()) {
        await client.query('COMMIT');
        return res.status(429).json({ ok: false, error: 'admin_login_temporarily_locked' });
      }

      const passwordOk = await verifyAdminPassword(password, credential.password_hash);
      const mfaRateOk = passwordOk
        ? await enforceMfaRateLimit(client, credential.user_id, 'password-login', 10, 300)
        : true;
      const totpOk = passwordOk && mfaRateOk
        ? await verifyAndConsumeTotp(client, credential.user_id, totp)
        : false;

      if (!passwordOk || !mfaRateOk || !totpOk) {
        if (!mfaRateOk) {
          await client.query('ROLLBACK');
          return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
        }
        const attempts = Math.min(Number(credential.failed_attempts || 0) + 1, MAX_ATTEMPTS);
        await client.query(
          'UPDATE mahgold_private.admin_login_credentials SET failed_attempts = $2, ' +
          'locked_until = CASE WHEN $2 >= $3 THEN now() + interval \'15 minutes\' ELSE NULL END, ' +
          'updated_at = now() WHERE user_id = $1',
          [credential.user_id, attempts, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(401).json({ ok: false, error: 'invalid_credentials_or_mfa' });
      }

      await client.query(
        'UPDATE mahgold_private.admin_login_credentials SET failed_attempts = 0, locked_until = NULL, updated_at = now() WHERE user_id = $1',
        [credential.user_id]
      );
      await client.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [credential.user_id]
      );
      const rawSession = randomToken();
      const csrfToken = randomToken();
      const created = await client.query(
        'INSERT INTO mahgold_private.auth_sessions ' +
        '(user_id, token_digest, csrf_digest, expires_at, ip_digest, user_agent) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'), $5, $6) RETURNING expires_at',
        [credential.user_id, digest(rawSession), mac(rateHmacSecret, 'csrf:' + csrfToken),
          SESSION_SECONDS, mac(rateHmacSecret, 'ip:' + ip),
          String(req.get('User-Agent') || '').slice(0, 512)]
      );
      await client.query('COMMIT');
      setCookie(res, rawSession, new Date(created.rows[0].expires_at));
      return res.json({
        ok: true,
        csrfToken,
        user: { id: credential.user_id, email: credential.email, fullName: credential.full_name, role: 'admin' }
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/login/request', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ ok: false, error: 'invalid_request' });
    }
    if (typeof sendAdminOtp !== 'function') {
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_not_configured' });
    }

    let client;
    let challengeId;
    let userId;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-otp:' + email]);

      const admin = await client.query(
        'SELECT u.id FROM public.app_users u JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.email = $1 AND u.role = \'admin\' AND u.is_active = true',
        [email]
      );
      if (admin.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
      }
      userId = admin.rows[0].id;

      const rateKey = mac(rateHmacSecret, 'admin-login:' + email);
      const ipKey = mac(rateHmacSecret, 'admin-login-ip:' + ip);
      const windowStart = new Date(Math.floor(Date.now() / 3600000) * 3600000);
      const rate = await client.query(
        'INSERT INTO mahgold_private.auth_rate_limits (scope_digest, window_started_at, request_count, updated_at) ' +
        'VALUES ($1, $2, 1, now()), ($3, $2, 1, now()) ' +
        'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
        'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
        'WHERE mahgold_private.auth_rate_limits.request_count < CASE ' +
        'WHEN mahgold_private.auth_rate_limits.scope_digest = $1 THEN 3 ELSE 10 END ' +
        'RETURNING scope_digest',
        [rateKey, windowStart, ipKey]
      );
      if (rate.rowCount !== 2) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }

      const recent = await client.query(
        'SELECT 1 FROM mahgold_private.auth_otps WHERE destination = $1 AND purpose = $2 ' +
        'AND created_at > now() - interval \'60 seconds\' LIMIT 1',
        [email, 'admin_login']
      );
      if (recent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'resend_cooldown' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() ' +
        'WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL',
        [email, 'admin_login']
      );
      const inserted = await client.query(
        'INSERT INTO mahgold_private.auth_otps ' +
        '(user_id, destination, channel, purpose, code_digest, expires_at, request_ip_digest) ' +
        'VALUES ($1, $2, \'email\', \'admin_login\', $3, now() + ($4 * interval \'1 second\'), $5) RETURNING id',
        [userId, email, mac(otpHmacSecret, email + ':admin_login:' + code), OTP_SECONDS,
          mac(rateHmacSecret, 'ip:' + ip)]
      );
      challengeId = inserted.rows[0].id;
      await client.query('COMMIT');
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      return next(error);
    } finally { if (client) client.release(); }

    try {
      await sendAdminOtp({ email, code, expiresInSeconds: OTP_SECONDS });
      return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
    } catch (error) {
      try {
        await pool.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
          [challengeId]
        );
      } catch (dbError) { console.error('Could not invalidate failed admin OTP:', dbError.message); }
      console.error('Admin OTP delivery failed:', error.message);
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_failed' });
    }
  });

  router.post('/login/verify', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    const otp = req.body && req.body.code;
    const totp = req.body && req.body.totp;
    const recoveryCode = normalizeRecoveryCode(req.body && req.body.recoveryCode);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof otp !== 'string' ||
        !/^\d{6}$/.test(otp) || ((!totp || typeof totp !== 'string') && !recoveryCode)) {
      return res.status(400).json({ ok: false, error: 'invalid_verification' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const challengeResult = await client.query(
        'SELECT id, user_id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps ' +
        'WHERE destination = $1 AND channel = \'email\' AND purpose = \'admin_login\' ' +
        'AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [email]
      );
      if (challengeResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }
      const challenge = challengeResult.rows[0];
      const challengeExpired = new Date(challenge.expires_at).getTime() <= Date.now();
      const challengeLocked = challenge.attempts >= MAX_ATTEMPTS;
      const otpMatches = equalHex(mac(otpHmacSecret, email + ':admin_login:' + otp), challenge.code_digest);
      if (challengeExpired || challengeLocked || !otpMatches) {
        if (challengeExpired || challengeLocked) {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1',
            [challenge.id]
          );
        } else {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
            'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
            [challenge.id, MAX_ATTEMPTS]
          );
        }
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const adminResult = await client.query(
        'SELECT u.id, u.email, u.full_name FROM public.app_users u ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.id = $1 AND u.email = $2 AND u.role = \'admin\' AND u.is_active = true FOR UPDATE',
        [challenge.user_id, email]
      );
      if (adminResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'admin_access_denied' });
      }

      let secondFactorOk = false;
      if (typeof totp === 'string' && /^\d{6}$/.test(totp)) {
        secondFactorOk = await verifyAndConsumeTotp(client, challenge.user_id, totp);
      }
      if (!secondFactorOk && recoveryCode.length >= 16 && recoveryCode.length <= 40) {
        const activeFactor = await client.query(
          'SELECT id FROM mahgold_private.admin_mfa_factors ' +
          'WHERE user_id = $1 AND confirmed_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE',
          [challenge.user_id]
        );
        const recoveryDigest = mac(recoveryHmacSecret, challenge.user_id + ':' + recoveryCode);
        const used = activeFactor.rowCount === 1 ? await client.query(
          'UPDATE mahgold_private.admin_recovery_codes SET used_at = now() ' +
          'WHERE user_id = $1 AND code_digest = $2 AND used_at IS NULL AND revoked_at IS NULL RETURNING id',
          [challenge.user_id, recoveryDigest]
        ) : { rowCount: 0 };
        secondFactorOk = used.rowCount === 1;
      }
      if (!secondFactorOk) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
          'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
          [challenge.id, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      await client.query('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1', [challenge.id]);
      await client.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [challenge.user_id]
      );
      const rawSession = randomToken();
      const csrfToken = randomToken();
      const created = await client.query(
        'INSERT INTO mahgold_private.auth_sessions ' +
        '(user_id, token_digest, csrf_digest, expires_at, ip_digest, user_agent) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'), $5, $6) RETURNING expires_at',
        [challenge.user_id, digest(rawSession), mac(rateHmacSecret, 'csrf:' + csrfToken),
          SESSION_SECONDS, mac(rateHmacSecret, 'ip:' + (req.ip || 'unknown')),
          String(req.get('User-Agent') || '').slice(0, 512)]
      );
      await client.query('COMMIT');
      setCookie(res, rawSession, new Date(created.rows[0].expires_at));
      return res.json({
        ok: true,
        csrfToken,
        user: { id: adminResult.rows[0].id, email, fullName: adminResult.rows[0].full_name, role: 'admin' }
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.get('/me', requireAdmin, (req, res) => {
    res.json({
      ok: true,
      user: { id: req.admin.user_id, email: req.admin.email, fullName: req.admin.full_name, role: 'admin' }
    });
  });

  router.post('/logout', requireAdmin, requireCsrf, async (req, res, next) => {
    try {
      await pool.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
        [req.admin.session_id]
      );
      clearCookie(res);
      return res.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.post('/mfa/enroll/start', requireAdmin, requireCsrf, async (req, res, next) => {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-mfa-enroll:' + req.admin.user_id]);
      if (!(await enforceMfaRateLimit(pool, req.admin.user_id, 'enroll-start', 3, 3600))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const active = await client.query(
        'SELECT id, confirmed_at FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE',
        [req.admin.user_id]
      );
      if (active.rows.some((row) => row.confirmed_at)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'active_factor_already_exists' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret, mfaEncryptionKey);
      await client.query(
        'INSERT INTO mahgold_private.admin_mfa_factors ' +
        '(user_id, secret_ciphertext, encryption_key_version) VALUES ($1, $2, 1)',
        [req.admin.user_id, encrypted]
      );
      await client.query('COMMIT');
      return res.json({
        ok: true,
        secret,
        otpauthUri: provisioningUri({ secret, account: req.admin.email, issuer: 'Mahgold' }),
        expiresInSeconds: 600,
        note: 'Store this seed securely. It is shown only once; confirm enrollment within ten minutes.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/enroll/confirm', requireAdmin, requireCsrf, async (req, res, next) => {
    const code = req.body && req.body.totp;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_totp' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'enroll-confirm', 5, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const pending = await client.query(
        'SELECT id, secret_ciphertext FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL ' +
        'AND created_at > now() - interval \'10 minutes\' ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [req.admin.user_id]
      );
      if (pending.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'pending_enrollment_not_found' });
      }
      const secret = decryptTotpSecret(pending.rows[0].secret_ciphertext, mfaEncryptionKey);
      const step = verifyTotp(secret, code, Date.now(), 1);
      if (step === null) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_totp' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET confirmed_at = now(), last_used_step = $2 WHERE id = $1',
        [pending.rows[0].id, step]
      );

      const codes = generateRecoveryCodes(10);
      await client.query(
        'UPDATE mahgold_private.admin_recovery_codes SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      for (const codeValue of codes) {
        await client.query(
          'INSERT INTO mahgold_private.admin_recovery_codes (user_id, code_digest) VALUES ($1, $2)',
          [req.admin.user_id, mac(recoveryHmacSecret, req.admin.user_id + ':' + normalizeRecoveryCode(codeValue))]
        );
      }
      await client.query('COMMIT');
      return res.json({
        ok: true,
        recoveryCodes: codes,
        warning: 'These recovery codes are shown once. Save them offline; they cannot be retrieved again.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/step-up', requireAdmin, requireCsrf, async (req, res, next) => {
    const scope = req.body && req.body.scope;
    const code = req.body && req.body.totp;
    if (!SCOPES.has(scope) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_step_up_request' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'step-up', 10, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const ok = await verifyAndConsumeTotp(client, req.admin.user_id, code);
      if (!ok) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'mfa_verification_failed' });
      }
      const proof = randomToken();
      await client.query(
        'INSERT INTO mahgold_private.admin_step_up (user_id, proof_digest, action_scope, expires_at) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'))',
        [req.admin.user_id, digest(proof), scope, STEP_UP_SECONDS]
      );
      await client.query('COMMIT');
      return res.json({ ok: true, proof, scope, expiresInSeconds: STEP_UP_SECONDS });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  return router;
}

function createRequireAdmin(pool) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  return async function requireAdmin(req, res, next) {
    const raw = cookieValue(req);
    if (!raw || raw.length > 256) return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    try {
      const result = await pool.query(
        'SELECT s.id AS session_id, s.user_id, s.csrf_digest, s.expires_at, ' +
        'u.email, u.full_name, u.role ' +
        'FROM mahgold_private.auth_sessions s ' +
        'JOIN public.app_users u ON u.id = s.user_id ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now() ' +
        'AND u.is_active = true AND u.role = \'admin\'',
        [digest(raw)]
      );
      if (result.rowCount !== 1) {
        clearCookie(res);
        return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      }
      req.admin = result.rows[0];
      req.rawSessionToken = raw;
      next();
    } catch (error) { next(error); }
  };
}

function requireStepUp(pool, scope) {
  if (!SCOPES.has(scope)) throw new Error('Unsupported step-up scope');
  return async function stepUpMiddleware(req, res, next) {
    if (!req.admin || !req.admin.user_id) {
      return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    }
    const proof = req.get('X-Admin-Step-Up') || '';
    if (proof.length < 32 || proof.length > 256) {
      return res.status(403).json({ ok: false, error: 'step_up_required' });
    }
    try {
      const result = await pool.query(
        'UPDATE mahgold_private.admin_step_up SET consumed_at = now() ' +
        'WHERE user_id = $1 AND proof_digest = $2 AND action_scope = $3 ' +
        'AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING id',
        [req.admin.user_id, digest(proof), scope]
      );
      if (result.rowCount !== 1) {
        return res.status(403).json({ ok: false, error: 'step_up_invalid_expired_or_consumed' });
      }
      req.adminStepUpScope = scope;
      next();
    } catch (error) { next(error); }
  };
}

module.exports = { createAdminAuthRouter, createRequireAdmin, requireStepUp, SCOPES, generateRecoveryCodes, normalizeRecoveryCode, hashAdminPassword, verifyAdminPassword };
 + salt.toString('base64url') + '
function createAdminAuthRouter({
  pool,
  otpHmacSecret,
  rateHmacSecret,
  recoveryHmacSecret,
  mfaEncryptionKey,
  sendAdminOtp
}) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('pool is required');
  requireSecret(otpHmacSecret, 'OTP_HMAC_SECRET');
  requireSecret(rateHmacSecret, 'RATE_HMAC_SECRET');
  requireSecret(recoveryHmacSecret, 'RECOVERY_HMAC_SECRET');
  if (!Buffer.isBuffer(mfaEncryptionKey) || mfaEncryptionKey.length !== 32) {
    throw new Error('MFA_ENCRYPTION_KEY must be a 32-byte Buffer');
  }

  const router = express.Router();

  const requireAdmin = createRequireAdmin(pool);

  function requireCsrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied ? mac(rateHmacSecret, 'csrf:' + supplied) : '';
    if (!equalHex(actual, req.admin.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    next();
  }

  async function enforceMfaRateLimit(db, userId, action, max, windowSeconds) {
    const windowMs = windowSeconds * 1000;
    const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const scopeDigest = mac(rateHmacSecret, 'admin-mfa:' + userId + ':' + action);
    const result = await db.query(
      'INSERT INTO mahgold_private.auth_rate_limits ' +
      '(scope_digest, window_started_at, request_count, updated_at) VALUES ($1, $2, 1, now()) ' +
      'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
      'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
      'WHERE mahgold_private.auth_rate_limits.request_count < $3 RETURNING request_count',
      [scopeDigest, windowStart, max]
    );
    return result.rowCount === 1;
  }

  async function verifyAndConsumeTotp(client, userId, suppliedCode) {
    const result = await client.query(
      'SELECT id, secret_ciphertext, last_used_step FROM mahgold_private.admin_mfa_factors ' +
      'WHERE user_id = $1 AND factor_type = \'totp\' AND confirmed_at IS NOT NULL ' +
      'AND revoked_at IS NULL FOR UPDATE',
      [userId]
    );
    if (result.rowCount !== 1) return false;
    const factor = result.rows[0];
    const secret = decryptTotpSecret(factor.secret_ciphertext, mfaEncryptionKey);
    const step = verifyTotp(secret, suppliedCode, Date.now(), 1);
    if (step === null) return false;
    const updated = await client.query(
      'UPDATE mahgold_private.admin_mfa_factors SET last_used_step = $2 ' +
      'WHERE id = $1 AND (last_used_step IS NULL OR last_used_step < $2)',
      [factor.id, step]
    );
    return updated.rowCount === 1;
  }

  router.post('/login/request', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ ok: false, error: 'invalid_request' });
    }
    if (typeof sendAdminOtp !== 'function') {
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_not_configured' });
    }

    let client;
    let challengeId;
    let userId;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-otp:' + email]);

      const admin = await client.query(
        'SELECT u.id FROM public.app_users u JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.email = $1 AND u.role = \'admin\' AND u.is_active = true',
        [email]
      );
      if (admin.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
      }
      userId = admin.rows[0].id;

      const rateKey = mac(rateHmacSecret, 'admin-login:' + email);
      const ipKey = mac(rateHmacSecret, 'admin-login-ip:' + ip);
      const windowStart = new Date(Math.floor(Date.now() / 3600000) * 3600000);
      const rate = await client.query(
        'INSERT INTO mahgold_private.auth_rate_limits (scope_digest, window_started_at, request_count, updated_at) ' +
        'VALUES ($1, $2, 1, now()), ($3, $2, 1, now()) ' +
        'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
        'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
        'WHERE mahgold_private.auth_rate_limits.request_count < CASE ' +
        'WHEN mahgold_private.auth_rate_limits.scope_digest = $1 THEN 3 ELSE 10 END ' +
        'RETURNING scope_digest',
        [rateKey, windowStart, ipKey]
      );
      if (rate.rowCount !== 2) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }

      const recent = await client.query(
        'SELECT 1 FROM mahgold_private.auth_otps WHERE destination = $1 AND purpose = $2 ' +
        'AND created_at > now() - interval \'60 seconds\' LIMIT 1',
        [email, 'admin_login']
      );
      if (recent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'resend_cooldown' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() ' +
        'WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL',
        [email, 'admin_login']
      );
      const inserted = await client.query(
        'INSERT INTO mahgold_private.auth_otps ' +
        '(user_id, destination, channel, purpose, code_digest, expires_at, request_ip_digest) ' +
        'VALUES ($1, $2, \'email\', \'admin_login\', $3, now() + ($4 * interval \'1 second\'), $5) RETURNING id',
        [userId, email, mac(otpHmacSecret, email + ':admin_login:' + code), OTP_SECONDS,
          mac(rateHmacSecret, 'ip:' + ip)]
      );
      challengeId = inserted.rows[0].id;
      await client.query('COMMIT');
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      return next(error);
    } finally { if (client) client.release(); }

    try {
      await sendAdminOtp({ email, code, expiresInSeconds: OTP_SECONDS });
      return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
    } catch (error) {
      try {
        await pool.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
          [challengeId]
        );
      } catch (dbError) { console.error('Could not invalidate failed admin OTP:', dbError.message); }
      console.error('Admin OTP delivery failed:', error.message);
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_failed' });
    }
  });

  router.post('/login/verify', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    const otp = req.body && req.body.code;
    const totp = req.body && req.body.totp;
    const recoveryCode = normalizeRecoveryCode(req.body && req.body.recoveryCode);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof otp !== 'string' ||
        !/^\d{6}$/.test(otp) || ((!totp || typeof totp !== 'string') && !recoveryCode)) {
      return res.status(400).json({ ok: false, error: 'invalid_verification' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const challengeResult = await client.query(
        'SELECT id, user_id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps ' +
        'WHERE destination = $1 AND channel = \'email\' AND purpose = \'admin_login\' ' +
        'AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [email]
      );
      if (challengeResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }
      const challenge = challengeResult.rows[0];
      const challengeExpired = new Date(challenge.expires_at).getTime() <= Date.now();
      const challengeLocked = challenge.attempts >= MAX_ATTEMPTS;
      const otpMatches = equalHex(mac(otpHmacSecret, email + ':admin_login:' + otp), challenge.code_digest);
      if (challengeExpired || challengeLocked || !otpMatches) {
        if (challengeExpired || challengeLocked) {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1',
            [challenge.id]
          );
        } else {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
            'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
            [challenge.id, MAX_ATTEMPTS]
          );
        }
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const adminResult = await client.query(
        'SELECT u.id, u.email, u.full_name FROM public.app_users u ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.id = $1 AND u.email = $2 AND u.role = \'admin\' AND u.is_active = true FOR UPDATE',
        [challenge.user_id, email]
      );
      if (adminResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'admin_access_denied' });
      }

      let secondFactorOk = false;
      if (typeof totp === 'string' && /^\d{6}$/.test(totp)) {
        secondFactorOk = await verifyAndConsumeTotp(client, challenge.user_id, totp);
      }
      if (!secondFactorOk && recoveryCode.length >= 16 && recoveryCode.length <= 40) {
        const activeFactor = await client.query(
          'SELECT id FROM mahgold_private.admin_mfa_factors ' +
          'WHERE user_id = $1 AND confirmed_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE',
          [challenge.user_id]
        );
        const recoveryDigest = mac(recoveryHmacSecret, challenge.user_id + ':' + recoveryCode);
        const used = activeFactor.rowCount === 1 ? await client.query(
          'UPDATE mahgold_private.admin_recovery_codes SET used_at = now() ' +
          'WHERE user_id = $1 AND code_digest = $2 AND used_at IS NULL AND revoked_at IS NULL RETURNING id',
          [challenge.user_id, recoveryDigest]
        ) : { rowCount: 0 };
        secondFactorOk = used.rowCount === 1;
      }
      if (!secondFactorOk) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
          'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
          [challenge.id, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      await client.query('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1', [challenge.id]);
      await client.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [challenge.user_id]
      );
      const rawSession = randomToken();
      const csrfToken = randomToken();
      const created = await client.query(
        'INSERT INTO mahgold_private.auth_sessions ' +
        '(user_id, token_digest, csrf_digest, expires_at, ip_digest, user_agent) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'), $5, $6) RETURNING expires_at',
        [challenge.user_id, digest(rawSession), mac(rateHmacSecret, 'csrf:' + csrfToken),
          SESSION_SECONDS, mac(rateHmacSecret, 'ip:' + (req.ip || 'unknown')),
          String(req.get('User-Agent') || '').slice(0, 512)]
      );
      await client.query('COMMIT');
      setCookie(res, rawSession, new Date(created.rows[0].expires_at));
      return res.json({
        ok: true,
        csrfToken,
        user: { id: adminResult.rows[0].id, email, fullName: adminResult.rows[0].full_name, role: 'admin' }
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.get('/me', requireAdmin, (req, res) => {
    res.json({
      ok: true,
      user: { id: req.admin.user_id, email: req.admin.email, fullName: req.admin.full_name, role: 'admin' }
    });
  });

  router.post('/logout', requireAdmin, requireCsrf, async (req, res, next) => {
    try {
      await pool.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
        [req.admin.session_id]
      );
      clearCookie(res);
      return res.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.post('/mfa/enroll/start', requireAdmin, requireCsrf, async (req, res, next) => {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-mfa-enroll:' + req.admin.user_id]);
      if (!(await enforceMfaRateLimit(pool, req.admin.user_id, 'enroll-start', 3, 3600))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const active = await client.query(
        'SELECT id, confirmed_at FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE',
        [req.admin.user_id]
      );
      if (active.rows.some((row) => row.confirmed_at)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'active_factor_already_exists' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret, mfaEncryptionKey);
      await client.query(
        'INSERT INTO mahgold_private.admin_mfa_factors ' +
        '(user_id, secret_ciphertext, encryption_key_version) VALUES ($1, $2, 1)',
        [req.admin.user_id, encrypted]
      );
      await client.query('COMMIT');
      return res.json({
        ok: true,
        secret,
        otpauthUri: provisioningUri({ secret, account: req.admin.email, issuer: 'Mahgold' }),
        expiresInSeconds: 600,
        note: 'Store this seed securely. It is shown only once; confirm enrollment within ten minutes.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/enroll/confirm', requireAdmin, requireCsrf, async (req, res, next) => {
    const code = req.body && req.body.totp;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_totp' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'enroll-confirm', 5, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const pending = await client.query(
        'SELECT id, secret_ciphertext FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL ' +
        'AND created_at > now() - interval \'10 minutes\' ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [req.admin.user_id]
      );
      if (pending.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'pending_enrollment_not_found' });
      }
      const secret = decryptTotpSecret(pending.rows[0].secret_ciphertext, mfaEncryptionKey);
      const step = verifyTotp(secret, code, Date.now(), 1);
      if (step === null) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_totp' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET confirmed_at = now(), last_used_step = $2 WHERE id = $1',
        [pending.rows[0].id, step]
      );

      const codes = generateRecoveryCodes(10);
      await client.query(
        'UPDATE mahgold_private.admin_recovery_codes SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      for (const codeValue of codes) {
        await client.query(
          'INSERT INTO mahgold_private.admin_recovery_codes (user_id, code_digest) VALUES ($1, $2)',
          [req.admin.user_id, mac(recoveryHmacSecret, req.admin.user_id + ':' + normalizeRecoveryCode(codeValue))]
        );
      }
      await client.query('COMMIT');
      return res.json({
        ok: true,
        recoveryCodes: codes,
        warning: 'These recovery codes are shown once. Save them offline; they cannot be retrieved again.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/step-up', requireAdmin, requireCsrf, async (req, res, next) => {
    const scope = req.body && req.body.scope;
    const code = req.body && req.body.totp;
    if (!SCOPES.has(scope) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_step_up_request' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'step-up', 10, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const ok = await verifyAndConsumeTotp(client, req.admin.user_id, code);
      if (!ok) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'mfa_verification_failed' });
      }
      const proof = randomToken();
      await client.query(
        'INSERT INTO mahgold_private.admin_step_up (user_id, proof_digest, action_scope, expires_at) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'))',
        [req.admin.user_id, digest(proof), scope, STEP_UP_SECONDS]
      );
      await client.query('COMMIT');
      return res.json({ ok: true, proof, scope, expiresInSeconds: STEP_UP_SECONDS });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  return router;
}

function createRequireAdmin(pool) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  return async function requireAdmin(req, res, next) {
    const raw = cookieValue(req);
    if (!raw || raw.length > 256) return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    try {
      const result = await pool.query(
        'SELECT s.id AS session_id, s.user_id, s.csrf_digest, s.expires_at, ' +
        'u.email, u.full_name, u.role ' +
        'FROM mahgold_private.auth_sessions s ' +
        'JOIN public.app_users u ON u.id = s.user_id ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now() ' +
        'AND u.is_active = true AND u.role = \'admin\'',
        [digest(raw)]
      );
      if (result.rowCount !== 1) {
        clearCookie(res);
        return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      }
      req.admin = result.rows[0];
      req.rawSessionToken = raw;
      next();
    } catch (error) { next(error); }
  };
}

function requireStepUp(pool, scope) {
  if (!SCOPES.has(scope)) throw new Error('Unsupported step-up scope');
  return async function stepUpMiddleware(req, res, next) {
    if (!req.admin || !req.admin.user_id) {
      return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    }
    const proof = req.get('X-Admin-Step-Up') || '';
    if (proof.length < 32 || proof.length > 256) {
      return res.status(403).json({ ok: false, error: 'step_up_required' });
    }
    try {
      const result = await pool.query(
        'UPDATE mahgold_private.admin_step_up SET consumed_at = now() ' +
        'WHERE user_id = $1 AND proof_digest = $2 AND action_scope = $3 ' +
        'AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING id',
        [req.admin.user_id, digest(proof), scope]
      );
      if (result.rowCount !== 1) {
        return res.status(403).json({ ok: false, error: 'step_up_invalid_expired_or_consumed' });
      }
      req.adminStepUpScope = scope;
      next();
    } catch (error) { next(error); }
  };
}

module.exports = { createAdminAuthRouter, createRequireAdmin, requireStepUp, SCOPES, generateRecoveryCodes, normalizeRecoveryCode };
 + derived.toString('base64url');
}

async function verifyAdminPassword(password, encoded) {
  if (typeof password !== 'string' || typeof encoded !== 'string' ||
      Buffer.byteLength(password, 'utf8') > 256) return false;
  const match = /^\\$scrypt\\$16384\\$8\\$1\\$([A-Za-z0-9_-]{22})\\$([A-Za-z0-9_-]{86})$/.exec(encoded);
  if (!match) return false;
  try {
    const salt = Buffer.from(match[1], 'base64url');
    const expected = Buffer.from(match[2], 'base64url');
    if (salt.length !== 16 || expected.length !== ADMIN_PASSWORD_BYTES) return false;
    const actual = await scryptAsync(password, salt, ADMIN_PASSWORD_BYTES, {
      N: ADMIN_PASSWORD_N, r: ADMIN_PASSWORD_R, p: ADMIN_PASSWORD_P,
      maxmem: 64 * 1024 * 1024
    });
    return crypto.timingSafeEqual(actual, expected);
  } catch (_) { return false; }
}

function createAdminAuthRouter({
  pool,
  otpHmacSecret,
  rateHmacSecret,
  recoveryHmacSecret,
  mfaEncryptionKey,
  sendAdminOtp
}) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('pool is required');
  requireSecret(otpHmacSecret, 'OTP_HMAC_SECRET');
  requireSecret(rateHmacSecret, 'RATE_HMAC_SECRET');
  requireSecret(recoveryHmacSecret, 'RECOVERY_HMAC_SECRET');
  if (!Buffer.isBuffer(mfaEncryptionKey) || mfaEncryptionKey.length !== 32) {
    throw new Error('MFA_ENCRYPTION_KEY must be a 32-byte Buffer');
  }

  const router = express.Router();

  const requireAdmin = createRequireAdmin(pool);

  function requireCsrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied ? mac(rateHmacSecret, 'csrf:' + supplied) : '';
    if (!equalHex(actual, req.admin.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    next();
  }

  async function enforceMfaRateLimit(db, userId, action, max, windowSeconds) {
    const windowMs = windowSeconds * 1000;
    const windowStart = new Date(Math.floor(Date.now() / windowMs) * windowMs);
    const scopeDigest = mac(rateHmacSecret, 'admin-mfa:' + userId + ':' + action);
    const result = await db.query(
      'INSERT INTO mahgold_private.auth_rate_limits ' +
      '(scope_digest, window_started_at, request_count, updated_at) VALUES ($1, $2, 1, now()) ' +
      'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
      'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
      'WHERE mahgold_private.auth_rate_limits.request_count < $3 RETURNING request_count',
      [scopeDigest, windowStart, max]
    );
    return result.rowCount === 1;
  }

  async function verifyAndConsumeTotp(client, userId, suppliedCode) {
    const result = await client.query(
      'SELECT id, secret_ciphertext, last_used_step FROM mahgold_private.admin_mfa_factors ' +
      'WHERE user_id = $1 AND factor_type = \'totp\' AND confirmed_at IS NOT NULL ' +
      'AND revoked_at IS NULL FOR UPDATE',
      [userId]
    );
    if (result.rowCount !== 1) return false;
    const factor = result.rows[0];
    const secret = decryptTotpSecret(factor.secret_ciphertext, mfaEncryptionKey);
    const step = verifyTotp(secret, suppliedCode, Date.now(), 1);
    if (step === null) return false;
    const updated = await client.query(
      'UPDATE mahgold_private.admin_mfa_factors SET last_used_step = $2 ' +
      'WHERE id = $1 AND (last_used_step IS NULL OR last_used_step < $2)',
      [factor.id, step]
    );
    return updated.rowCount === 1;
  }

  router.post('/login/request', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
      return res.status(400).json({ ok: false, error: 'invalid_request' });
    }
    if (typeof sendAdminOtp !== 'function') {
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_not_configured' });
    }

    let client;
    let challengeId;
    let userId;
    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-otp:' + email]);

      const admin = await client.query(
        'SELECT u.id FROM public.app_users u JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.email = $1 AND u.role = \'admin\' AND u.is_active = true',
        [email]
      );
      if (admin.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
      }
      userId = admin.rows[0].id;

      const rateKey = mac(rateHmacSecret, 'admin-login:' + email);
      const ipKey = mac(rateHmacSecret, 'admin-login-ip:' + ip);
      const windowStart = new Date(Math.floor(Date.now() / 3600000) * 3600000);
      const rate = await client.query(
        'INSERT INTO mahgold_private.auth_rate_limits (scope_digest, window_started_at, request_count, updated_at) ' +
        'VALUES ($1, $2, 1, now()), ($3, $2, 1, now()) ' +
        'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
        'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
        'WHERE mahgold_private.auth_rate_limits.request_count < CASE ' +
        'WHEN mahgold_private.auth_rate_limits.scope_digest = $1 THEN 3 ELSE 10 END ' +
        'RETURNING scope_digest',
        [rateKey, windowStart, ipKey]
      );
      if (rate.rowCount !== 2) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }

      const recent = await client.query(
        'SELECT 1 FROM mahgold_private.auth_otps WHERE destination = $1 AND purpose = $2 ' +
        'AND created_at > now() - interval \'60 seconds\' LIMIT 1',
        [email, 'admin_login']
      );
      if (recent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'resend_cooldown' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() ' +
        'WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL',
        [email, 'admin_login']
      );
      const inserted = await client.query(
        'INSERT INTO mahgold_private.auth_otps ' +
        '(user_id, destination, channel, purpose, code_digest, expires_at, request_ip_digest) ' +
        'VALUES ($1, $2, \'email\', \'admin_login\', $3, now() + ($4 * interval \'1 second\'), $5) RETURNING id',
        [userId, email, mac(otpHmacSecret, email + ':admin_login:' + code), OTP_SECONDS,
          mac(rateHmacSecret, 'ip:' + ip)]
      );
      challengeId = inserted.rows[0].id;
      await client.query('COMMIT');
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      return next(error);
    } finally { if (client) client.release(); }

    try {
      await sendAdminOtp({ email, code, expiresInSeconds: OTP_SECONDS });
      return res.status(202).json({ ok: true, message: 'If eligible, an administrator code will be sent.' });
    } catch (error) {
      try {
        await pool.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
          [challengeId]
        );
      } catch (dbError) { console.error('Could not invalidate failed admin OTP:', dbError.message); }
      console.error('Admin OTP delivery failed:', error.message);
      return res.status(503).json({ ok: false, error: 'admin_otp_delivery_failed' });
    }
  });

  router.post('/login/verify', async (req, res, next) => {
    const email = typeof (req.body && req.body.email) === 'string'
      ? req.body.email.trim().toLowerCase() : '';
    const otp = req.body && req.body.code;
    const totp = req.body && req.body.totp;
    const recoveryCode = normalizeRecoveryCode(req.body && req.body.recoveryCode);
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || typeof otp !== 'string' ||
        !/^\d{6}$/.test(otp) || ((!totp || typeof totp !== 'string') && !recoveryCode)) {
      return res.status(400).json({ ok: false, error: 'invalid_verification' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const challengeResult = await client.query(
        'SELECT id, user_id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps ' +
        'WHERE destination = $1 AND channel = \'email\' AND purpose = \'admin_login\' ' +
        'AND consumed_at IS NULL ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [email]
      );
      if (challengeResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }
      const challenge = challengeResult.rows[0];
      const challengeExpired = new Date(challenge.expires_at).getTime() <= Date.now();
      const challengeLocked = challenge.attempts >= MAX_ATTEMPTS;
      const otpMatches = equalHex(mac(otpHmacSecret, email + ':admin_login:' + otp), challenge.code_digest);
      if (challengeExpired || challengeLocked || !otpMatches) {
        if (challengeExpired || challengeLocked) {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1',
            [challenge.id]
          );
        } else {
          await client.query(
            'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
            'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
            [challenge.id, MAX_ATTEMPTS]
          );
        }
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const adminResult = await client.query(
        'SELECT u.id, u.email, u.full_name FROM public.app_users u ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE u.id = $1 AND u.email = $2 AND u.role = \'admin\' AND u.is_active = true FOR UPDATE',
        [challenge.user_id, email]
      );
      if (adminResult.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'admin_access_denied' });
      }

      let secondFactorOk = false;
      if (typeof totp === 'string' && /^\d{6}$/.test(totp)) {
        secondFactorOk = await verifyAndConsumeTotp(client, challenge.user_id, totp);
      }
      if (!secondFactorOk && recoveryCode.length >= 16 && recoveryCode.length <= 40) {
        const activeFactor = await client.query(
          'SELECT id FROM mahgold_private.admin_mfa_factors ' +
          'WHERE user_id = $1 AND confirmed_at IS NOT NULL AND revoked_at IS NULL FOR UPDATE',
          [challenge.user_id]
        );
        const recoveryDigest = mac(recoveryHmacSecret, challenge.user_id + ':' + recoveryCode);
        const used = activeFactor.rowCount === 1 ? await client.query(
          'UPDATE mahgold_private.admin_recovery_codes SET used_at = now() ' +
          'WHERE user_id = $1 AND code_digest = $2 AND used_at IS NULL AND revoked_at IS NULL RETURNING id',
          [challenge.user_id, recoveryDigest]
        ) : { rowCount: 0 };
        secondFactorOk = used.rowCount === 1;
      }
      if (!secondFactorOk) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
          'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
          [challenge.id, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      await client.query('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1', [challenge.id]);
      await client.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [challenge.user_id]
      );
      const rawSession = randomToken();
      const csrfToken = randomToken();
      const created = await client.query(
        'INSERT INTO mahgold_private.auth_sessions ' +
        '(user_id, token_digest, csrf_digest, expires_at, ip_digest, user_agent) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'), $5, $6) RETURNING expires_at',
        [challenge.user_id, digest(rawSession), mac(rateHmacSecret, 'csrf:' + csrfToken),
          SESSION_SECONDS, mac(rateHmacSecret, 'ip:' + (req.ip || 'unknown')),
          String(req.get('User-Agent') || '').slice(0, 512)]
      );
      await client.query('COMMIT');
      setCookie(res, rawSession, new Date(created.rows[0].expires_at));
      return res.json({
        ok: true,
        csrfToken,
        user: { id: adminResult.rows[0].id, email, fullName: adminResult.rows[0].full_name, role: 'admin' }
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.get('/me', requireAdmin, (req, res) => {
    res.json({
      ok: true,
      user: { id: req.admin.user_id, email: req.admin.email, fullName: req.admin.full_name, role: 'admin' }
    });
  });

  router.post('/logout', requireAdmin, requireCsrf, async (req, res, next) => {
    try {
      await pool.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL',
        [req.admin.session_id]
      );
      clearCookie(res);
      return res.json({ ok: true });
    } catch (error) { next(error); }
  });

  router.post('/mfa/enroll/start', requireAdmin, requireCsrf, async (req, res, next) => {
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-admin-mfa-enroll:' + req.admin.user_id]);
      if (!(await enforceMfaRateLimit(pool, req.admin.user_id, 'enroll-start', 3, 3600))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const active = await client.query(
        'SELECT id, confirmed_at FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND revoked_at IS NULL FOR UPDATE',
        [req.admin.user_id]
      );
      if (active.rows.some((row) => row.confirmed_at)) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'active_factor_already_exists' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      const secret = generateTotpSecret();
      const encrypted = encryptTotpSecret(secret, mfaEncryptionKey);
      await client.query(
        'INSERT INTO mahgold_private.admin_mfa_factors ' +
        '(user_id, secret_ciphertext, encryption_key_version) VALUES ($1, $2, 1)',
        [req.admin.user_id, encrypted]
      );
      await client.query('COMMIT');
      return res.json({
        ok: true,
        secret,
        otpauthUri: provisioningUri({ secret, account: req.admin.email, issuer: 'Mahgold' }),
        expiresInSeconds: 600,
        note: 'Store this seed securely. It is shown only once; confirm enrollment within ten minutes.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/enroll/confirm', requireAdmin, requireCsrf, async (req, res, next) => {
    const code = req.body && req.body.totp;
    if (typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_totp' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'enroll-confirm', 5, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const pending = await client.query(
        'SELECT id, secret_ciphertext FROM mahgold_private.admin_mfa_factors ' +
        'WHERE user_id = $1 AND confirmed_at IS NULL AND revoked_at IS NULL ' +
        'AND created_at > now() - interval \'10 minutes\' ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [req.admin.user_id]
      );
      if (pending.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(404).json({ ok: false, error: 'pending_enrollment_not_found' });
      }
      const secret = decryptTotpSecret(pending.rows[0].secret_ciphertext, mfaEncryptionKey);
      const step = verifyTotp(secret, code, Date.now(), 1);
      if (step === null) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_totp' });
      }
      await client.query(
        'UPDATE mahgold_private.admin_mfa_factors SET confirmed_at = now(), last_used_step = $2 WHERE id = $1',
        [pending.rows[0].id, step]
      );

      const codes = generateRecoveryCodes(10);
      await client.query(
        'UPDATE mahgold_private.admin_recovery_codes SET revoked_at = now() ' +
        'WHERE user_id = $1 AND revoked_at IS NULL',
        [req.admin.user_id]
      );
      for (const codeValue of codes) {
        await client.query(
          'INSERT INTO mahgold_private.admin_recovery_codes (user_id, code_digest) VALUES ($1, $2)',
          [req.admin.user_id, mac(recoveryHmacSecret, req.admin.user_id + ':' + normalizeRecoveryCode(codeValue))]
        );
      }
      await client.query('COMMIT');
      return res.json({
        ok: true,
        recoveryCodes: codes,
        warning: 'These recovery codes are shown once. Save them offline; they cannot be retrieved again.'
      });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  router.post('/mfa/step-up', requireAdmin, requireCsrf, async (req, res, next) => {
    const scope = req.body && req.body.scope;
    const code = req.body && req.body.totp;
    if (!SCOPES.has(scope) || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_step_up_request' });
    }
    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      if (!(await enforceMfaRateLimit(client, req.admin.user_id, 'step-up', 10, 300))) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }
      const ok = await verifyAndConsumeTotp(client, req.admin.user_id, code);
      if (!ok) {
        await client.query('ROLLBACK');
        return res.status(403).json({ ok: false, error: 'mfa_verification_failed' });
      }
      const proof = randomToken();
      await client.query(
        'INSERT INTO mahgold_private.admin_step_up (user_id, proof_digest, action_scope, expires_at) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'))',
        [req.admin.user_id, digest(proof), scope, STEP_UP_SECONDS]
      );
      await client.query('COMMIT');
      return res.json({ ok: true, proof, scope, expiresInSeconds: STEP_UP_SECONDS });
    } catch (error) {
      try { if (client) await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  return router;
}

function createRequireAdmin(pool) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  return async function requireAdmin(req, res, next) {
    const raw = cookieValue(req);
    if (!raw || raw.length > 256) return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    try {
      const result = await pool.query(
        'SELECT s.id AS session_id, s.user_id, s.csrf_digest, s.expires_at, ' +
        'u.email, u.full_name, u.role ' +
        'FROM mahgold_private.auth_sessions s ' +
        'JOIN public.app_users u ON u.id = s.user_id ' +
        'JOIN public.store_admins a ON a.user_id = u.id ' +
        'WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now() ' +
        'AND u.is_active = true AND u.role = \'admin\'',
        [digest(raw)]
      );
      if (result.rowCount !== 1) {
        clearCookie(res);
        return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
      }
      req.admin = result.rows[0];
      req.rawSessionToken = raw;
      next();
    } catch (error) { next(error); }
  };
}

function requireStepUp(pool, scope) {
  if (!SCOPES.has(scope)) throw new Error('Unsupported step-up scope');
  return async function stepUpMiddleware(req, res, next) {
    if (!req.admin || !req.admin.user_id) {
      return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    }
    const proof = req.get('X-Admin-Step-Up') || '';
    if (proof.length < 32 || proof.length > 256) {
      return res.status(403).json({ ok: false, error: 'step_up_required' });
    }
    try {
      const result = await pool.query(
        'UPDATE mahgold_private.admin_step_up SET consumed_at = now() ' +
        'WHERE user_id = $1 AND proof_digest = $2 AND action_scope = $3 ' +
        'AND consumed_at IS NULL AND revoked_at IS NULL AND expires_at > now() RETURNING id',
        [req.admin.user_id, digest(proof), scope]
      );
      if (result.rowCount !== 1) {
        return res.status(403).json({ ok: false, error: 'step_up_invalid_expired_or_consumed' });
      }
      req.adminStepUpScope = scope;
      next();
    } catch (error) { next(error); }
  };
}

module.exports = { createAdminAuthRouter, createRequireAdmin, requireStepUp, SCOPES, generateRecoveryCodes, normalizeRecoveryCode };
