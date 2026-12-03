'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const express = require('express');
const Busboy = require('busboy');
const { createRequireAdmin, requireStepUp } = require('./admin-auth');
const { persistImageStream } = require('./media-upload');

const MAX_BYTES = 8 * 1024 * 1024;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function createMediaUploadRouter({ pool, rateHmacSecret, storageDir, webRoot }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof rateHmacSecret !== 'string' || Buffer.byteLength(rateHmacSecret, 'utf8') < 32) {
    throw new Error('RATE_HMAC_SECRET must be at least 32 bytes');
  }
  const router = express.Router();
  const requireAdmin = createRequireAdmin(pool);
  const requireMediaStepUp = requireStepUp(pool, 'media.upload');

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

  router.post('/admin/media', requireAdmin, csrf, requireMediaStepUp, async (req, res, next) => {
    if (!storageDir || !webRoot) {
      return res.status(503).json({ ok: false, error: 'media_storage_not_configured' });
    }
    if (!/^multipart\/form-data\s*;/i.test(req.get('Content-Type') || '')) {
      return res.status(415).json({ ok: false, error: 'multipart_form_data_required' });
    }

    let parser;
    try {
      parser = Busboy({
        headers: req.headers,
        limits: { fileSize: MAX_BYTES, files: 5, fields: 10, parts: 10, fieldNameSize: 32, fieldSize: 1024 }
      });
    } catch (_) {
      return res.status(400).json({ ok: false, error: 'invalid_multipart_request' });
    }

    let fileCount = 0;
    let parseError = null;
    let saved = null;
    let fileTask = Promise.resolve();
    parser.on('field', () => { parseError = parseError || new Error('unexpected_multipart_field'); });
    parser.on('filesLimit', () => { parseError = parseError || new Error('too_many_files'); });
    parser.on('fieldsLimit', () => { parseError = parseError || new Error('unexpected_multipart_field'); });
    parser.on('partsLimit', () => { parseError = parseError || new Error('too_many_multipart_parts'); });
    parser.on('file', (fieldName, stream) => {
      fileCount++;
      if (fieldName !== 'file' || fileCount !== 1) {
        parseError = parseError || new Error('invalid_file_field');
        stream.resume();
        return;
      }
      fileTask = persistImageStream(stream, { storageDir, webRoot, limits: { maxBytes: MAX_BYTES } })
        .then(value => { saved = value; })
        .catch(error => { parseError = parseError || error; });
    });

    try {
      await new Promise((resolve, reject) => {
        parser.once('error', reject);
        parser.once('finish', resolve);
        req.once('aborted', () => reject(new Error('request_aborted')));
        req.pipe(parser);
      });
      await fileTask;
      if (parseError) throw parseError;
      if (fileCount !== 1 || !saved) throw new Error('image_file_required');

      const audit = await pool.query(
        'SELECT mahgold_private.record_media_upload($1,$2,$3,$4,$5,$6) AS data',
        [digest(req.rawSessionToken), saved.key, saved.metadata.mimeType,
          saved.metadata.width, saved.metadata.height, saved.metadata.bytes]
      );
      return res.status(201).json({ ok: true, media: audit.rows[0].data });
    } catch (error) {
      if (saved && saved.path) await fs.unlink(saved.path).catch(() => {});
      if (error.code === 'image_too_large' || error.code === 'LIMIT_FILE_SIZE') {
        return res.status(413).json({ ok: false, error: 'image_too_large' });
      }
      if (/unexpected_multipart_field|invalid_file_field|too_many_files|too_many_multipart_parts/.test(error.message)) {
        return res.status(400).json({ ok: false, error: 'invalid_multipart_request' });
      }
      if (/empty_image|unsupported_or_malformed_image|invalid_image_dimensions|image_dimensions_exceeded|image_reencode_failed|image_output_too_large/.test(error.code || '')) {
        return res.status(400).json({ ok: false, error: error.code });
      }
      if (error.message === 'image_file_required') {
        return res.status(400).json({ ok: false, error: 'image_file_required' });
      }
      return next(error);
    }
  });

  return router;
}

module.exports = { createMediaUploadRouter, MAX_BYTES };
