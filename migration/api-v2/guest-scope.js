'use strict';

const crypto = require('node:crypto');
const express = require('express');

const COOKIE = '__Host-mahgold_guest_scope';
const TTL_SECONDS = 7 * 24 * 60 * 60;
const KEY_VERSION = 1;
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function requireSecret(value) {
  if (typeof value !== 'string' || Buffer.byteLength(value, 'utf8') < 32) {
    throw new Error('GUEST_SCOPE_HMAC_SECRET must be at least 32 bytes');
  }
}
function digestToken(secret, tokenBytes) {
  return crypto.createHmac('sha256', secret).update(tokenBytes).digest();
}
function csrfForToken(secret, tokenBytes) {
  return crypto.createHmac('sha256', secret).update('csrf:').update(tokenBytes).digest('hex');
}
function readCookie(req) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const index = part.indexOf('=');
    if (index <= 0 || part.slice(0, index).trim() !== COOKIE) continue;
    try {
      const value = decodeURIComponent(part.slice(index + 1).trim());
      if (!TOKEN_PATTERN.test(value)) return null;
      const bytes = Buffer.from(value, 'base64url');
      if (bytes.length !== TOKEN_BYTES || bytes.toString('base64url') !== value) {
        bytes.fill(0);
        return null;
      }
      return bytes;
    } catch { return null; }
  }
  return null;
}
function setGuestCookie(res, token, maxAgeMs = TTL_SECONDS * 1000) {
  res.cookie(COOKIE, token, {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/',
    maxAge: maxAgeMs
  });
}
function clearGuestCookie(res) {
  res.clearCookie(COOKIE, {
    httpOnly: true, secure: true, sameSite: 'lax', path: '/'
  });
}
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function createGuestScopeMiddleware({ pool, hmacSecret }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  requireSecret(hmacSecret);
  return async function guestScope(req, res, next) {
    const tokenBytes = readCookie(req);
    if (!tokenBytes) return res.status(401).json({ ok: false, error: 'guest_scope_required' });
    const digest = digestToken(hmacSecret, tokenBytes);
    let digestTransferred = false;
    try {
      const result = await pool.query(
        'UPDATE mahgold_private.guest_scopes SET last_seen_at = now() ' +
        'WHERE token_digest = $1 AND key_version = $2 AND revoked_at IS NULL AND expires_at > now() ' +
        'RETURNING id, expires_at',
        [digest, KEY_VERSION]
      );
      if (result.rowCount !== 1) {
        clearGuestCookie(res);
        return res.status(401).json({ ok: false, error: 'guest_scope_required' });
      }
      req.guestScopeId = result.rows[0].id;
      req.guestTokenDigest = digest;
      digestTransferred = true;
      req.guestCsrfDigest = csrfForToken(hmacSecret, tokenBytes);
      req.guestScopeExpiresAt = result.rows[0].expires_at;
      return next();
    } catch (error) { return next(error); }
    finally {
      tokenBytes.fill(0);
      if (!digestTransferred) digest.fill(0);
    }
  };
}

function createGuestScopeRouter({ pool, hmacSecret }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  requireSecret(hmacSecret);
  const router = express.Router();
  const scope = createGuestScopeMiddleware({ pool, hmacSecret });

  router.post('/guest-scope', async (req, res, next) => {
    const existing = readCookie(req);
    if (existing) {
      const digest = digestToken(hmacSecret, existing);
      try {
        const found = await pool.query(
          'UPDATE mahgold_private.guest_scopes SET last_seen_at = now() ' +
          'WHERE token_digest = $1 AND key_version = $2 AND revoked_at IS NULL AND expires_at > now() ' +
          'RETURNING id, expires_at',
          [digest, KEY_VERSION]
        );
        if (found.rowCount === 1) {
          const raw = existing.toString('base64url');
          setGuestCookie(res, raw, Math.max(0, new Date(found.rows[0].expires_at).getTime() - Date.now()));
          return res.json({
            ok: true,
            csrfToken: csrfForToken(hmacSecret, existing),
            expiresAt: found.rows[0].expires_at
          });
        }
      } catch (error) { return next(error); }
      finally { existing.fill(0); digest.fill(0); }
    }

    const tokenBytes = crypto.randomBytes(TOKEN_BYTES);
    const raw = tokenBytes.toString('base64url');
    const digest = digestToken(hmacSecret, tokenBytes);
    try {
      const inserted = await pool.query(
        'INSERT INTO mahgold_private.guest_scopes(token_digest, key_version, expires_at) ' +
        'VALUES($1, $2, now() + ($3 * interval \'1 second\')) RETURNING id, expires_at',
        [digest, KEY_VERSION, TTL_SECONDS]
      );
      setGuestCookie(res, raw);
      return res.status(201).json({
        ok: true,
        csrfToken: csrfForToken(hmacSecret, tokenBytes),
        expiresAt: inserted.rows[0].expires_at
      });
    } catch (error) { return next(error); }
    finally { tokenBytes.fill(0); digest.fill(0); }
  });

  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    if (!safeEqualHex(supplied, req.guestCsrfDigest)) {
      if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    return next();
  }

  router.post('/guest-scope/revoke', scope, csrf, async (req, res, next) => {
    try {
      await pool.query(
        'UPDATE mahgold_private.guest_scopes SET revoked_at = now() ' +
        'WHERE id = $1 AND revoked_at IS NULL',
        [req.guestScopeId]
      );
      clearGuestCookie(res);
      return res.json({ ok: true });
    } catch (error) { return next(error); }
    finally { if (req.guestTokenDigest) req.guestTokenDigest.fill(0); }
  });

  return router;
}

module.exports = {
  COOKIE, TTL_SECONDS, KEY_VERSION, TOKEN_BYTES,
  createGuestScopeMiddleware, createGuestScopeRouter,
  digestToken, csrfForToken, readCookie
};
