'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCorsMiddleware } = require('./cors-policy');

function response() {
  const headers = {};
  return {
    headers,
    statusCode: null,
    body: null,
    setHeader(name, value) { headers[name.toLowerCase()] = value; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    sendStatus(code) { this.statusCode = code; return this; }
  };
}

test('allowed origin preflight permits PUT cart requests with credentials and CSRF', () => {
  const middleware = createCorsMiddleware({ allowedOrigins: ['https://mah-gold.ir'] });
  const res = response();
  let nextCalled = false;

  middleware({
    method: 'OPTIONS',
    headers: { origin: 'https://mah-gold.ir' }
  }, res, () => { nextCalled = true; });

  assert.equal(res.statusCode, 204);
  assert.equal(nextCalled, false);
  assert.equal(res.headers['access-control-allow-origin'], 'https://mah-gold.ir');
  assert.equal(res.headers['access-control-allow-credentials'], 'true');
  assert.match(res.headers['access-control-allow-methods'], /\bPUT\b/);
  assert.match(res.headers['access-control-allow-headers'], /X-CSRF-Token/);
});

test('origin matching is exact and rejects unlisted origins', () => {
  const middleware = createCorsMiddleware({ allowedOrigins: ['https://mah-gold.ir'] });
  const res = response();
  let nextCalled = false;

  middleware({
    method: 'OPTIONS',
    headers: { origin: 'https://evil.example' }
  }, res, () => { nextCalled = true; });

  assert.equal(res.statusCode, 403);
  assert.deepEqual(res.body, { ok: false, error: 'origin_not_allowed' });
  assert.equal(nextCalled, false);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});

test('same-origin requests without an Origin header pass without wildcard CORS', () => {
  const middleware = createCorsMiddleware({ allowedOrigins: ['https://mah-gold.ir'] });
  const res = response();
  let nextCalled = false;

  middleware({ method: 'GET', headers: {} }, res, () => { nextCalled = true; });

  assert.equal(nextCalled, true);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
});
