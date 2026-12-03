'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const express = require('express');

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.webp$/i;
const MIME = new Set(['image/webp']);

function createMediaReadRouter({ pool, storageDir }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof storageDir !== 'string' || !path.isAbsolute(storageDir)) {
    throw new Error('absolute media storage directory is required');
  }

  const router = express.Router();
  router.get('/media/:key', async (req, res) => {
    const key = req.params.key;
    if (!KEY.test(key)) return res.status(404).end();

    let handle;
    try {
      const result = await pool.query(
        'SELECT mahgold_private.get_public_media_metadata($1) AS data',
        [key]
      );
      const metadata = result.rows && result.rows[0] && result.rows[0].data;
      if (!metadata || metadata.key !== key || !MIME.has(metadata.mime_type) ||
          !Number.isSafeInteger(metadata.bytes) || metadata.bytes < 1 ||
          metadata.bytes > 8 * 1024 * 1024) return res.status(404).end();

      const root = await fsp.realpath(storageDir);
      const filePath = path.join(root, key);
      if (path.dirname(filePath) !== root) return res.status(404).end();

      const noFollow = fs.constants.O_NOFOLLOW || 0;
      handle = await fsp.open(filePath, fs.constants.O_RDONLY | noFollow);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size !== metadata.bytes) {
        await handle.close();
        return res.status(404).end();
      }

      res.set({
        'Content-Type': metadata.mime_type,
        'Content-Length': String(metadata.bytes),
        'X-Content-Type-Options': 'nosniff',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'public, max-age=31536000, immutable',
        'ETag': '"' + key + '"',
        'Accept-Ranges': 'none'
      });
      // Keep FileHandle ownership with its stream so Node does not later
      // finalize a handle whose descriptor was already closed by createReadStream.
      const stream = handle.createReadStream({ autoClose: true });
      handle = null;
      stream.on('error', () => {
        if (!res.headersSent) res.status(404).end();
        else res.destroy();
      });
      stream.pipe(res);
    } catch (_) {
      if (handle) await handle.close().catch(() => {});
      if (!res.headersSent) return res.status(404).end();
      return res.destroy();
    }
  });

  return router;
}

module.exports = { createMediaReadRouter, KEY };
