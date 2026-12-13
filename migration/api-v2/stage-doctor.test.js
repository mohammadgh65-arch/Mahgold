'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveLoopbackOrigin, runApiChecks } = require('./stage-doctor');

const ORIGIN = 'http://127.0.0.1:3000';

function response(status, body) {
  return { status, json: async () => body };
}

test('Stage Doctor API checks are read-only and verify anonymous admin boundaries', async () => {
  const requests = [];
  const fakeFetch = async (url, options) => {
    const pathname = new URL(url).pathname;
    requests.push({ pathname, method: options.method, headers: options.headers });
    if (pathname === '/api/health') {
      return response(200, { ok: true, service: 'mahgold-api', environment: 'production' });
    }
    if (pathname === '/api/ready') {
      return response(200, { ok: true, database: 'available' });
    }
    return response(401, { ok: false, error: 'admin_authentication_required' });
  };

  const checks = await runApiChecks(ORIGIN, fakeFetch);
  assert.equal(checks.length, 8);
  assert.ok(checks.every(check => check.ok), JSON.stringify(checks));
  assert.equal(requests.length, 8);
  assert.ok(requests.every(request => request.method === 'GET'));
  assert.ok(requests.every(request => request.headers.Accept === 'application/json'));
  assert.ok(requests.every(request => !Object.keys(request.headers).some(key => key.toLowerCase() === 'cookie')));
});

test('Stage Doctor fails a missing or unprotected admin API route', async () => {
  const fakeFetch = async url => {
    const pathname = new URL(url).pathname;
    if (pathname === '/api/health') return response(200, { ok: true, service: 'mahgold-api' });
    if (pathname === '/api/ready') return response(200, { ok: true, database: 'available' });
    if (pathname === '/api/admin/products') return response(200, { ok: true, data: [] });
    return response(401, { ok: false, error: 'admin_authentication_required' });
  };

  const checks = await runApiChecks(ORIGIN, fakeFetch);
  const products = checks.find(check => check.name === 'Admin products anonymous boundary');
  assert.equal(products.ok, false);
});

test('Stage Doctor refuses public or non-loopback origins before making requests', () => {
  for (const origin of [
    'https://mah-gold.ir',
    'http://api.mah-gold.ir',
    'http://192.0.2.10:3000',
    'http://127.0.0.1:3000/path',
    'http://user:pass@127.0.0.1:3000'
  ]) {
    assert.throws(() => resolveLoopbackOrigin(origin));
  }
  assert.equal(resolveLoopbackOrigin(ORIGIN), ORIGIN);
});
