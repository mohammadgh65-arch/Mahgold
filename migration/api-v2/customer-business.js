'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { createCustomerSessionMiddleware } = require('./auth');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function tokenDigest(raw) {
  return crypto.createHash('sha256').update(raw).digest('hex');
}
function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}
function createCustomerBusinessRouter({ pool, rateHmacSecret }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  if (typeof rateHmacSecret !== 'string' || Buffer.byteLength(rateHmacSecret, 'utf8') < 32) {
    throw new Error('RATE_HMAC_SECRET must be at least 32 bytes');
  }
  const router = express.Router();
  const session = createCustomerSessionMiddleware(pool);

  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    const actual = supplied
      ? crypto.createHmac('sha256', rateHmacSecret).update('csrf:' + supplied).digest('hex')
      : '';
    if (!safeEqualHex(actual, req.auth.csrf_digest)) {
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    return next();
  }

  function runSnapshot(sql, req, res, next) {
    pool.query(sql, [tokenDigest(req.rawSessionToken)])
      .then(result => res.json({ ok: true, data: result.rows[0].data }))
      .catch(next);
  }

  router.get('/cart', session, (req, res, next) => {
    runSnapshot('SELECT mahgold_private.customer_cart_snapshot($1) AS data', req, res, next);
  });

  router.put('/cart/:productId', session, csrf, async (req, res, next) => {
    const productId = req.params.productId;
    const quantity = req.body && req.body.quantity;
    if (!UUID.test(productId) || !Number.isInteger(quantity) || quantity < 1 || quantity > 99) {
      return res.status(400).json({ ok: false, error: 'invalid_cart_item' });
    }
    try {
      const result = await pool.query(
        'SELECT mahgold_private.customer_cart_set($1, $2::uuid, $3) AS data',
        [tokenDigest(req.rawSessionToken), productId, quantity]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) {
      if (error.code === 'P0002') return res.status(404).json({ ok: false, error: 'product_unavailable' });
      if (error.code === '22023') return res.status(400).json({ ok: false, error: 'invalid_cart_item' });
      return next(error);
    }
  });

  router.delete('/cart/:productId', session, csrf, async (req, res, next) => {
    const productId = req.params.productId;
    if (!UUID.test(productId)) return res.status(400).json({ ok: false, error: 'invalid_product_id' });
    try {
      const result = await pool.query(
        'SELECT mahgold_private.customer_cart_remove($1, $2::uuid) AS data',
        [tokenDigest(req.rawSessionToken), productId]
      );
      return res.json({ ok: true, data: result.rows[0].data });
    } catch (error) { return next(error); }
  });

  router.get('/orders', session, (req, res, next) => {
    runSnapshot('SELECT mahgold_private.customer_orders_snapshot($1) AS data', req, res, next);
  });

  return router;
}

module.exports = { createCustomerBusinessRouter, tokenDigest };
