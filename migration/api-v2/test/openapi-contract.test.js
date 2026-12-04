'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const spec = read('openapi.yaml');
const app = read('app.js');

function routePaths(source, prefix = '') {
  return [...source.matchAll(/router\\.(get|post|put|patch|delete)\\((['"`])([^'"`]+)\\2/g)]
    .map(match => ({ method: match[1].toUpperCase(), path: prefix + match[3] }));
}

test('OpenAPI YAML parses as a single valid document', () => {
  const result = spawnSync('ruby', ['-e', 'require "yaml"; YAML.load_file(ARGV.fetch(0))', path.join(root, 'openapi.yaml')], { encoding: 'utf8' });
  assert.equal(result.error, undefined, result.error && result.error.message);
  assert.equal(result.status, 0, result.stderr || 'Ruby YAML parser rejected openapi.yaml');
});

test('OpenAPI 3.1 draft covers every mounted router operation', () => {
  const sources = [
    ['auth.js', '/api/auth'],
    ['catalog.js', '/api'],
    ['customer-business.js', '/api'],
    ['guest-scope.js', '/api'],
    ['guest-business.js', '/api'],
    ['admin-auth.js', '/api/admin-auth'],
    ['admin-business.js', '/api'],
    ['media-router.js', '/api'],
    ['media-admin-router.js', '/api'],
    ['media-read-router.js', ''],
    ['talasanj-sync.js', '']
  ];
  for (const [file, prefix] of sources) {
    for (const route of routePaths(read(file), prefix)) {
      const openApiPath = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      assert.match(spec, new RegExp('^  ' + openApiPath.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&') + ':$', 'm'),
        'OpenAPI path missing: ' + route.method + ' ' + openApiPath + ' from ' + file);
      const pathStart = spec.indexOf('  ' + openApiPath + ':');
      const nextPath = spec.indexOf('\\n  /', pathStart + 1);
      const pathBlock = spec.slice(pathStart, nextPath < 0 ? undefined : nextPath);
      assert.match(pathBlock, new RegExp('^    ' + route.method.toLowerCase() + ':$', 'm'),
        'OpenAPI operation missing: ' + route.method + ' ' + openApiPath);
    }
  }
  assert.match(spec, /^openapi: 3\\.1\\.0$/m);
  assert.match(spec, /Payment is disabled/);
  assert.match(app, /app\\.use\\('\/api', createAdminBusinessRouter/);
});

test('OpenAPI request schemas and sensitive headers are defined and referenced', () => {
  for (const name of [
    'CustomerOtpRequest', 'CustomerOtpVerifyRequest', 'AdminOrderStatusRequest',
    'ManualGoldQuoteRequest', 'ProviderHandoffRequest', 'StoreNameUpdateRequest'
  ]) assert.ok(spec.includes('    ' + name + ':'), 'Missing schema: ' + name);
  for (const name of [
    'CustomerOtpRequest', 'CustomerOtpVerifyRequest', 'AdminOrderStatusRequest',
    'ManualGoldQuoteRequest', 'ProviderHandoffRequest', 'StoreNameUpdateRequest'
  ]) assert.ok(spec.includes('#/components/schemas/' + name), 'Schema is not referenced: ' + name);
  assert.ok(spec.includes('name: X-Admin-Step-Up'));
  assert.ok(spec.includes('payment_failed'));
  assert.ok(!spec.includes('enum: [pending, awaiting_payment, paid,'));
  assert.doesNotMatch(spec, /\\/api\\/(?:payments?|capture)\\b/i);
});
