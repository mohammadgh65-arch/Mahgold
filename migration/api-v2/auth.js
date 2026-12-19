'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { getClientIp } = require('./client-ip');

const COOKIE = 'mahgold_session';
const SESSION_SECONDS = 604800;
const OTP_SECONDS = 300;
const RESEND_SECONDS = 60;
const MAX_ATTEMPTS = 5;

function requireSecret(value, name) {
  if (!value || Buffer.byteLength(value, 'utf8') < 32) throw new Error(name + ' must be at least 32 bytes');
}
function mac(secret, value) {
  return crypto.createHmac('sha256', secret).update(value).digest('hex');
}
function token() {
  return crypto.randomBytes(32).toString('base64url');
}
function normalize(channel, value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (channel === 'email') {
    const email = raw.toLowerCase();
    return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
  }
  if (channel === 'sms') {
    let phone = raw.replace(/[\s()-]/g, '');
    if (/^09\d{9}$/.test(phone)) phone = '+98' + phone.slice(1);
    else if (/^00989\d{9}$/.test(phone)) phone = '+98' + phone.slice(4);
    else if (/^989\d{9}$/.test(phone)) phone = '+' + phone;
    return /^\+989\d{9}$/.test(phone) ? phone : null;
  }
  return null;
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
  const age = Math.max(0, expiresAt.getTime() - Date.now());
  res.cookie(COOKIE, value, {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/', maxAge: age
  });
}
function clearCookie(res) {
  res.clearCookie(COOKIE, { httpOnly: true, secure: true, sameSite: 'lax', path: '/' });
}
function equalHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/.test(a) || !/^[a-f0-9]{64}$/.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function createAuthRouter({ pool, otpHmacSecret, rateHmacSecret, sendOtp, sendCheckoutSmsOtp }) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('pool is required');
  requireSecret(otpHmacSecret, 'OTP_HMAC_SECRET');
  requireSecret(rateHmacSecret, 'RATE_HMAC_SECRET');
  const router = express.Router();

  async function limit(client, key, max, seconds) {
    const ms = seconds * 1000;
    const start = new Date(Math.floor(Date.now() / ms) * ms);
    const digest = mac(rateHmacSecret, key);
    const result = await client.query(
      'INSERT INTO mahgold_private.auth_rate_limits (scope_digest, window_started_at, request_count, updated_at) ' +
      'VALUES ($1, $2, 1, now()) ' +
      'ON CONFLICT (scope_digest, window_started_at) DO UPDATE ' +
      'SET request_count = mahgold_private.auth_rate_limits.request_count + 1, updated_at = now() ' +
      'WHERE mahgold_private.auth_rate_limits.request_count < $3 RETURNING request_count',
      [digest, start, max]
    );
    return result.rowCount === 1;
  }

  const session = createCustomerSessionMiddleware(pool);

  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied ? mac(rateHmacSecret, 'csrf:' + supplied) : '';
    if (!equalHex(actual, req.auth.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    next();
  }

  router.post('/otp/request', async (req, res, next) => {
    const channel = req.body && req.body.channel;
    const destination = normalize(channel, req.body && req.body.destination);
    if (!destination) return res.status(400).json({ ok: false, error: 'invalid_destination' });
    if (typeof sendOtp !== 'function') {
      return res.status(503).json({ ok: false, error: 'otp_delivery_not_configured' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const ip = getClientIp(req);
    let client;
    let challengeId;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      // Serialize requests for the same destination to avoid racing the partial unique OTP index.
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['mahgold-otp:' + destination]);
      const byDestination = await limit(client, 'otp-destination:' + destination, 3, 3600);
      const byIp = await limit(client, 'otp-ip:' + ip, 10, 3600);
      if (!byDestination || !byIp) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }

      const recent = await client.query(
        'SELECT 1 FROM mahgold_private.auth_otps WHERE destination = $1 AND purpose = $2 ' +
        'AND created_at > now() - ($3 * interval \'1 second\') LIMIT 1',
        [destination, 'login', RESEND_SECONDS]
      );
      if (recent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'resend_cooldown' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() ' +
        'WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL',
        [destination, 'login']
      );
      const digest = mac(otpHmacSecret, destination + ':login:' + code);
      const inserted = await client.query(
        'INSERT INTO mahgold_private.auth_otps ' +
        '(destination, channel, purpose, code_digest, expires_at, request_ip_digest) ' +
        'VALUES ($1, $2, $3, $4, now() + ($5 * interval \'1 second\'), $6) RETURNING id',
        [destination, channel, 'login', digest, OTP_SECONDS, mac(rateHmacSecret, 'ip:' + ip)]
      );
      challengeId = inserted.rows[0].id;
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      return next(error);
    } finally { if (client) client.release(); }

    try {
      await sendOtp({ channel, destination, code, expiresInSeconds: OTP_SECONDS });
      return res.status(202).json({ ok: true, message: 'If this destination can receive a code, one has been sent.' });
    } catch (error) {
      try {
        await pool.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
          [challengeId]
        );
      } catch (dbError) {
        console.error('Could not invalidate OTP after delivery failure:', dbError.message);
      }
      console.error('OTP delivery failed:', error.message);
      return res.status(503).json({ ok: false, error: 'otp_delivery_failed' });
    }
  });

  router.post('/otp/verify', async (req, res, next) => {
    const channel = req.body && req.body.channel;
    const destination = normalize(channel, req.body && req.body.destination);
    const code = req.body && req.body.code;
    if (!destination || typeof code !== 'string' || !/^\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_verification' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const found = await client.query(
        'SELECT id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps ' +
        'WHERE destination = $1 AND channel = $2 AND purpose = $3 AND consumed_at IS NULL ' +
        'ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [destination, channel, 'login']
      );
      if (found.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const challenge = found.rows[0];
      if (new Date(challenge.expires_at).getTime() <= Date.now() || challenge.attempts >= MAX_ATTEMPTS) {
        await client.query('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1', [challenge.id]);
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const candidate = mac(otpHmacSecret, destination + ':login:' + code);
      if (!equalHex(candidate, challenge.code_digest)) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
          'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
          [challenge.id, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      await client.query('UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1', [challenge.id]);
      let userResult;
      if (channel === 'email') {
        userResult = await client.query(
          'INSERT INTO public.app_users (email, email_verified_at) VALUES ($1, now()) ' +
          'ON CONFLICT (email) WHERE email IS NOT NULL DO UPDATE ' +
          'SET email_verified_at = COALESCE(public.app_users.email_verified_at, now()), updated_at = now() ' +
          'RETURNING id, email, phone, full_name, role, is_active',
          [destination]
        );
      } else {
        userResult = await client.query(
          'INSERT INTO public.app_users (phone, phone_verified_at, preferred_auth_method) ' +
          'VALUES ($1, now(), \'phone\') ' +
          'ON CONFLICT (phone) WHERE phone IS NOT NULL DO UPDATE ' +
          'SET phone_verified_at = COALESCE(public.app_users.phone_verified_at, now()), updated_at = now() ' +
          'RETURNING id, email, phone, full_name, role, is_active',
          [destination]
        );
      }

      const user = userResult.rows[0];
      if (!user.is_active || user.role !== 'customer') {
        await client.query('COMMIT');
        return res.status(403).json({ ok: false, error: 'account_unavailable' });
      }

      const rawSession = token();
      const csrfToken = token();
      const tokenDigest = crypto.createHash('sha256').update(rawSession).digest('hex');
      const csrfDigest = mac(rateHmacSecret, 'csrf:' + csrfToken);
      const ip = getClientIp(req);
      const agent = String(req.get('User-Agent') || '').slice(0, 512);

      await client.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL',
        [user.id]
      );
      const created = await client.query(
        'INSERT INTO mahgold_private.auth_sessions ' +
        '(user_id, token_digest, csrf_digest, expires_at, ip_digest, user_agent) ' +
        'VALUES ($1, $2, $3, now() + ($4 * interval \'1 second\'), $5, $6) RETURNING expires_at',
        [user.id, tokenDigest, csrfDigest, SESSION_SECONDS, mac(rateHmacSecret, 'ip:' + ip), agent]
      );
      await client.query('COMMIT');

      setCookie(res, rawSession, new Date(created.rows[0].expires_at));
      return res.json({
        ok: true,
        csrfToken,
        user: { id: user.id, email: user.email, phone: user.phone, fullName: user.full_name, role: 'customer' }
      });
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      next(error);
    } finally { if (client) client.release(); }
  });

  // Checkout OTP is deliberately separate from login OTP. It is bound to the
  // current authenticated customer session and cannot create or replace a login session.
  router.post('/checkout/otp/request', session, csrf, async (req, res, next) => {
    if (req.auth.role !== 'customer') {
      return res.status(403).json({ ok: false, error: 'customer_account_required' });
    }
    const destination = normalize('sms', req.body && req.body.destination);
    if (!destination) return res.status(400).json({ ok: false, error: 'invalid_destination' });
    if (req.auth.phone_verified_at && req.auth.phone !== destination) {
      return res.status(409).json({ ok: false, error: 'verified_phone_mismatch' });
    }
    if (typeof sendCheckoutSmsOtp !== 'function') {
      return res.status(503).json({ ok: false, error: 'checkout_sms_delivery_not_configured' });
    }

    const code = String(crypto.randomInt(0, 1000000)).padStart(6, '0');
    const ip = getClientIp(req);
    let client;
    let challengeId;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const activeSession = await client.query(
        'SELECT id FROM mahgold_private.auth_sessions ' +
        'WHERE id = $1 AND user_id = $2 AND token_digest = $3 ' +
        'AND revoked_at IS NULL AND expires_at > now() FOR UPDATE',
        [req.auth.session_id, req.auth.user_id,
          crypto.createHash('sha256').update(req.rawSessionToken).digest('hex')]
      );
      if (activeSession.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(401).json({ ok: false, error: 'authentication_required' });
      }

      const byDestination = await limit(client, 'checkout-otp-destination:' + destination, 3, 3600);
      const byIp = await limit(client, 'checkout-otp-ip:' + ip, 10, 3600);
      if (!byDestination || !byIp) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'rate_limit_exceeded' });
      }

      const recent = await client.query(
        'SELECT 1 FROM mahgold_private.auth_otps WHERE destination = $1 AND purpose = $2 ' +
        'AND created_at > now() - ($3 * interval \'1 second\') LIMIT 1',
        [destination, 'checkout', RESEND_SECONDS]
      );
      if (recent.rowCount) {
        await client.query('ROLLBACK');
        return res.status(429).json({ ok: false, error: 'resend_cooldown' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() ' +
        'WHERE destination = $1 AND purpose = $2 AND consumed_at IS NULL',
        [destination, 'checkout']
      );
      const digest = mac(otpHmacSecret, destination + ':checkout:' + code);
      const inserted = await client.query(
        'INSERT INTO mahgold_private.auth_otps ' +
        '(user_id, session_id, destination, channel, purpose, code_digest, expires_at, request_ip_digest) ' +
        'VALUES ($1, $2, $3, \'sms\', \'checkout\', $4, now() + ($5 * interval \'1 second\'), $6) ' +
        'RETURNING id',
        [req.auth.user_id, req.auth.session_id, destination, digest, OTP_SECONDS,
          mac(rateHmacSecret, 'ip:' + ip)]
      );
      challengeId = inserted.rows[0].id;
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      return next(error);
    } finally { if (client) client.release(); }

    try {
      await sendCheckoutSmsOtp({ destination, code, expiresInSeconds: OTP_SECONDS });
      return res.status(202).json({
        ok: true,
        message: 'If this destination can receive a code, one has been sent.'
      });
    } catch (error) {
      try {
        await pool.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1 AND consumed_at IS NULL',
          [challengeId]
        );
      } catch (dbError) {
        console.error('Could not invalidate checkout OTP after delivery failure:', dbError.message);
      }
      console.error('Checkout SMS OTP delivery failed:', error.message);
      return res.status(503).json({ ok: false, error: 'otp_delivery_failed' });
    }
  });

  router.post('/checkout/otp/verify', session, csrf, async (req, res, next) => {
    if (req.auth.role !== 'customer') {
      return res.status(403).json({ ok: false, error: 'customer_account_required' });
    }
    const destination = normalize('sms', req.body && req.body.destination);
    const code = req.body && req.body.code;
    if (!destination || typeof code !== 'string' || !/^\\d{6}$/.test(code)) {
      return res.status(400).json({ ok: false, error: 'invalid_verification' });
    }
    if (req.auth.phone_verified_at && req.auth.phone !== destination) {
      return res.status(409).json({ ok: false, error: 'verified_phone_mismatch' });
    }

    let client;
    try {
      client = await pool.connect();
      await client.query('BEGIN');
      const activeSession = await client.query(
        'SELECT id FROM mahgold_private.auth_sessions ' +
        'WHERE id = $1 AND user_id = $2 AND token_digest = $3 ' +
        'AND revoked_at IS NULL AND expires_at > now() FOR UPDATE',
        [req.auth.session_id, req.auth.user_id,
          crypto.createHash('sha256').update(req.rawSessionToken).digest('hex')]
      );
      if (activeSession.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(401).json({ ok: false, error: 'authentication_required' });
      }

      const found = await client.query(
        'SELECT id, code_digest, attempts, expires_at FROM mahgold_private.auth_otps ' +
        'WHERE user_id = $1 AND session_id = $2 AND destination = $3 ' +
        'AND channel = \'sms\' AND purpose = \'checkout\' AND consumed_at IS NULL ' +
        'ORDER BY created_at DESC LIMIT 1 FOR UPDATE',
        [req.auth.user_id, req.auth.session_id, destination]
      );
      if (found.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const challenge = found.rows[0];
      if (new Date(challenge.expires_at).getTime() <= Date.now() ||
          challenge.attempts >= MAX_ATTEMPTS) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1',
          [challenge.id]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      const candidate = mac(otpHmacSecret, destination + ':checkout:' + code);
      if (!equalHex(candidate, challenge.code_digest)) {
        await client.query(
          'UPDATE mahgold_private.auth_otps SET attempts = attempts + 1, ' +
          'consumed_at = CASE WHEN attempts + 1 >= $2 THEN now() ELSE consumed_at END WHERE id = $1',
          [challenge.id, MAX_ATTEMPTS]
        );
        await client.query('COMMIT');
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }

      await client.query(
        'UPDATE mahgold_private.auth_otps SET consumed_at = now() WHERE id = $1',
        [challenge.id]
      );
      const phoneUpdate = await client.query(
        'UPDATE public.app_users SET phone = $2, phone_verified_at = COALESCE(phone_verified_at, now()), ' +
        'preferred_auth_method = CASE WHEN phone IS NULL THEN \'phone\' ELSE preferred_auth_method END, ' +
        'updated_at = now() WHERE id = $1 AND (phone_verified_at IS NULL OR phone = $2) RETURNING id',
        [req.auth.user_id, destination]
      );
      if (phoneUpdate.rowCount !== 1) {
        await client.query('ROLLBACK');
        return res.status(409).json({ ok: false, error: 'verified_phone_mismatch' });
      }

      const tokenDigest = crypto.createHash('sha256').update(req.rawSessionToken).digest('hex');
      await client.query(
        'SELECT mahgold_private.grant_customer_checkout_otp($1, $2::uuid)',
        [tokenDigest, challenge.id]
      );
      await client.query('COMMIT');
      return res.json({ ok: true, verified: true, expiresInSeconds: 300 });
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch (_) {}
      if (error.code === '28000' && error.message === 'invalid_or_expired_checkout_otp') {
        return res.status(400).json({ ok: false, error: 'invalid_or_expired_code' });
      }
      return next(error);
    } finally { if (client) client.release(); }
  });

  // Re-issue a CSRF token for an existing HttpOnly-cookie session after page reload.
  // The raw token is returned once; only its HMAC digest is stored server-side.
  router.get('/csrf', session, async (req, res, next) => {
    try {
      const csrfToken = token();
      await pool.query(
        'UPDATE mahgold_private.auth_sessions SET csrf_digest = $1 WHERE id = $2 AND revoked_at IS NULL AND expires_at > now()',
        [mac(rateHmacSecret, 'csrf:' + csrfToken), req.auth.session_id]
      );
      return res.json({ ok: true, csrfToken });
    } catch (error) { return next(error); }
  });

  router.get('/me', session, (req, res) => {
    res.json({
      ok: true,
      user: {
        id: req.auth.user_id, email: req.auth.email, phone: req.auth.phone,
        fullName: req.auth.full_name, role: req.auth.role
      }
    });
  });

  router.post('/logout', session, csrf, async (req, res, next) => {
    try {
      const digest = crypto.createHash('sha256').update(req.rawSessionToken).digest('hex');
      await pool.query(
        'UPDATE mahgold_private.auth_sessions SET revoked_at = now() WHERE token_digest = $1 AND revoked_at IS NULL',
        [digest]
      );
      clearCookie(res);
      return res.json({ ok: true });
    } catch (error) { next(error); }
  });

  return router;
}

function createCustomerSessionMiddleware(pool) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  return async function customerSession(req, res, next) {
    const raw = cookieValue(req);
    if (!raw || raw.length > 256) return res.status(401).json({ ok: false, error: 'authentication_required' });
    try {
      const tokenDigest = crypto.createHash('sha256').update(raw).digest('hex');
      const result = await pool.query(
        'SELECT s.id AS session_id, s.user_id, s.csrf_digest, s.expires_at, ' +
        'u.email, u.phone, u.phone_verified_at, u.full_name, u.role, u.is_active ' +
        'FROM mahgold_private.auth_sessions s JOIN public.app_users u ON u.id = s.user_id ' +
        'WHERE s.token_digest = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.is_active = true',
        [tokenDigest]
      );
      if (result.rowCount !== 1) {
        clearCookie(res);
        return res.status(401).json({ ok: false, error: 'authentication_required' });
      }
      req.auth = result.rows[0];
      req.rawSessionToken = raw;
      return next();
    } catch (error) { return next(error); }
  };
}

module.exports = { createAuthRouter, createCustomerSessionMiddleware, normalizeDestination: normalize };
