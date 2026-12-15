'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const { createRequireAdmin } = require('./admin-auth');
const { inspectMediaStorage } = require('./media-storage-diagnostic');

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i;
function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function createMediaAdminRouter({ pool, rateHmacSecret, storageDir, webRoot, publicReadEnabled = false }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof rateHmacSecret !== 'string' || Buffer.byteLength(rateHmacSecret, 'utf8') < 32) {
    throw new Error('RATE_HMAC_SECRET must be at least 32 bytes');
  }
  if (typeof storageDir !== 'string' || !path.isAbsolute(storageDir)) {
    throw new Error('absolute media storage directory is required');
  }
  const router = express.Router();
  const requireAdmin = createRequireAdmin(pool);
  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied
      ? crypto.createHmac('sha256', rateHmacSecret).update('csrf:' + supplied).digest('hex')
      : '';
    if (!safeEqualHex(actual, req.admin.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    return next();
  }
  function mapError(error, res, next) {
    if (error.code === '28000') return res.status(401).json({ ok: false, error: 'admin_authentication_required' });
    if (error.code === '42501') return res.status(403).json({ ok: false, error: 'admin_permission_denied' });
    if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_media_request' });
    if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'media_not_found' });
    if (error.code === '23503') return res.status(409).json({ ok: false, error: 'media_in_use' });
    return next(error);
  }

  // Read-only filesystem status; admin-session protected and never returns paths or secrets.
  router.get('/admin/media/storage-status', requireAdmin, async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const status = await inspectMediaStorage({ storageDir, webRoot, publicReadEnabled });
    const ready = Object.values(status).every(value => value === true);
    return res.status(200).json({ ok: true, ready, storage: status });
  });

  router.get('/admin/media', requireAdmin, async (req, res, next) => {
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    const beforeId = req.query.before_id === undefined ? null : Number(req.query.before_id);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100 ||
        (beforeId !== null && (!Number.isSafeInteger(beforeId) || beforeId < 1))) {
      return res.status(400).json({ ok: false, error: 'invalid_media_list_request' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_list_media($1,$2,$3) AS data',
        [digest(req.rawSessionToken), limit, beforeId]
      );
      return res.json({ ok: true, items: result.rows[0].data });
    } catch (error) { return mapError(error, res, next); }
  });

  // Private image preview: only an authenticated administrator can read an audited object.
  // This deliberately does not depend on or enable the public /media route.
  router.get('/admin/media/:key/content', requireAdmin, async (req, res, next) => {
    const key = req.params.key;
    if (!KEY.test(key)) return res.status(404).end();

    let handle;
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_get_media($1,$2) AS data',
        [digest(req.rawSessionToken), key]
      );
      const media = result.rows && result.rows[0] && result.rows[0].data;
      if (!media || media.key !== key || media.mime_type !== 'image/webp' ||
          !Number.isSafeInteger(media.bytes) || media.bytes < 1 ||
          media.bytes > 8 * 1024 * 1024) return res.status(404).end();

      const root = await fs.realpath(storageDir);
      const filePath = path.join(root, key);
      if (path.dirname(filePath) !== root) return res.status(404).end();

      const noFollow = fs.constants.O_NOFOLLOW || 0;
      handle = await fs.open(filePath, fs.constants.O_RDONLY | noFollow);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== media.bytes) {
        await handle.close();
        handle = null;
        return res.status(404).end();
      }

      res.set({
        'Content-Type': 'image/webp',
        'Content-Length': String(media.bytes),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, no-store, max-age=0',
        'Pragma': 'no-cache',
        'Accept-Ranges': 'none'
      });
      const stream = handle.createReadStream({ autoClose: true });
      handle = null;
      stream.on('error', () => {
        if (!res.headersSent) res.status(404).end();
        else res.destroy();
      });
      stream.pipe(res);
    } catch (error) {
      if (handle) await handle.close().catch(() => {});
      return mapError(error, res, next);
    }
  });

  router.get('/admin/media/:key', requireAdmin, async (req, res, next) => {
    if (!KEY.test(req.params.key)) return res.status(404).json({ ok: false, error: 'media_not_found' });
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_get_media($1,$2) AS data',
        [digest(req.rawSessionToken), req.params.key]
      );
      if (!result.rows[0].data) return res.status(404).json({ ok: false, error: 'media_not_found' });
      return res.json({ ok: true, media: result.rows[0].data });
    } catch (error) { return mapError(error, res, next); }
  });

  router.delete('/admin/media/:key', requireAdmin, csrf, async (req, res, next) => {
    if (!KEY.test(req.params.key)) return res.status(404).json({ ok: false, error: 'media_not_found' });
    try {
      const result = await pool.query(
        'SELECT mahgold_private.admin_delete_media($1,$2,$3) AS data',
        [digest(req.rawSessionToken), null, req.params.key]
      );
      const data = result.rows[0].data;
      // The DB tombstone blocks public reads immediately. A failed unlink leaves only a private orphan.
      let fileRemoved = true;
      try {
        const root = await fs.realpath(storageDir);
        const filePath = path.join(root, req.params.key);
        if (path.dirname(filePath) !== root) throw new Error('invalid_media_path');
        await fs.unlink(filePath).catch(error => {
          if (error.code !== 'ENOENT') throw error;
        });
      } catch (_) { fileRemoved = false; }
      return res.status(fileRemoved ? 200 : 202).json({
        ok: true, media: data, file_removed: fileRemoved,
        cleanup_pending: !fileRemoved
      });
    } catch (error) { return mapError(error, res, next); }
  });
  return router;
}
module.exports = { createMediaAdminRouter, KEY };
