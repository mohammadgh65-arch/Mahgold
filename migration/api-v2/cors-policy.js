'use strict';

function createCorsMiddleware({ allowedOrigins = [] } = {}) {
  const origins = new Set(
    Array.from(allowedOrigins, value => String(value).trim()).filter(Boolean)
  );

  return function corsMiddleware(req, res, next) {
    const origin = req.headers && req.headers.origin;
    if (origin && origins.has(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      // PUT is required by the authenticated customer cart API.
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRF-Token, X-Admin-Step-Up, Idempotency-Key');
    } else if (origin) {
      return res.status(403).json({ ok: false, error: 'origin_not_allowed' });
    }

    if (req.method === 'OPTIONS') return res.sendStatus(204);
    return next();
  };
}

module.exports = { createCorsMiddleware };
