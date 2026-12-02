'use strict';

const crypto = require('node:crypto');
const express = require('express');
const { createGuestScopeMiddleware } = require('./guest-scope');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(a) || !/^[a-f0-9]{64}$/i.test(b)) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

function createGuestBusinessRouter({ pool, hmacSecret }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  const router = express.Router();
  const scope = createGuestScopeMiddleware({ pool, hmacSecret });

  function csrf(req, res, next) {
    const supplied = req.get('X-CSRF-Token') || '';
    if (!safeEqualHex(supplied, req.guestCsrfDigest)) {
      if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
      return res.status(403).json({ ok: false, error: 'csrf_validation_failed' });
    }
    return next();
  }

  router.post('/guest-checkout', scope, csrf, async (req, res, next) => {
    const key = req.get('Idempotency-Key') || '';
    if (!UUID.test(key)) {
      if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
      return res.status(400).json({ ok: false, error: 'invalid_idempotency_key' });
    }

    const body = req.body || {};
    const allowed = new Set([
      'customerName', 'customerPhone', 'shippingAddress', 'customerNote', 'items'
    ]);
    if (Object.keys(body).some(name => !allowed.has(name)) ||
        typeof body.customerName !== 'string' ||
        typeof body.customerPhone !== 'string' ||
        typeof body.shippingAddress !== 'string' ||
        (body.customerNote !== undefined && typeof body.customerNote !== 'string') ||
        !Array.isArray(body.items) || body.items.length < 1 || body.items.length > 50) {
      if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
      return res.status(400).json({ ok: false, error: 'invalid_guest_checkout_request' });
    }

    const seen = new Set();
    for (const item of body.items) {
      if (!item || typeof item !== 'object' || Array.isArray(item) ||
          Object.keys(item).some(name => !['productId', 'quantity'].includes(name)) ||
          Object.keys(item).length !== 2 ||
          typeof item.productId !== 'string' || !UUID.test(item.productId) ||
          !Number.isInteger(item.quantity) || item.quantity < 1 || item.quantity > 99 ||
          seen.has(item.productId.toLowerCase())) {
        if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
        return res.status(400).json({ ok: false, error: 'invalid_guest_checkout_items' });
      }
      seen.add(item.productId.toLowerCase());
    }

    try {
      const result = await pool.query(
        'SELECT mahgold_private.guest_checkout($1, $2::uuid, $3, $4, $5, $6, $7::jsonb) AS data',
        [req.guestTokenDigest, key, body.customerName, body.customerPhone,
          body.shippingAddress, body.customerNote || '', JSON.stringify(body.items)]
      );
      const data = result.rows[0].data;
      return res.status(data && data.replayed ? 200 : 201).json({ ok: true, data });
    } catch (error) {
      if (error.code === '28000') return res.status(401).json({ ok: false, error: 'guest_scope_required' });
      if (error.code === 'P0003') return res.status(409).json({ ok: false, error: 'insufficient_stock' });
      if (error.code === 'P0001' && error.message === 'idempotency_conflict') {
        return res.status(409).json({ ok: false, error: 'idempotency_conflict' });
      }
      if (error.code === '0A000') return res.status(503).json({ ok: false, error: 'auto_pricing_parity_unverified' });
      if (error.code === '22023' || error.code === '22P02') {
        return res.status(400).json({ ok: false, error: 'invalid_guest_checkout_request' });
      }
      if (error.code === '22003') return res.status(409).json({ ok: false, error: 'checkout_amount_overflow' });
      if (error.code === 'P0002') return res.status(409).json({ ok: false, error: 'product_unavailable' });
      return next(error);
    } finally {
      if (req.guestTokenDigest) req.guestTokenDigest.fill(0);
    }
  });

  return router;
}

module.exports = { createGuestBusinessRouter };
