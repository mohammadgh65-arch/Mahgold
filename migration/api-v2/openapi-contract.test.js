'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const spec = read('openapi.yaml');
const app = read('app.js');

function routePaths(source, prefix = '') {
  return [...source.matchAll(/router\.(get|post|put|patch|delete)\((['"`])([^'"`]+)\2/g)]
    .map(match => ({ method: match[1].toUpperCase(), path: prefix + match[3] }));
}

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
    ['media-read-router.js', '/media'],
    ['talasanj-sync.js', '']
  ];
  for (const [file, prefix] of sources) {
    for (const route of routePaths(read(file), prefix)) {
      const openApiPath = route.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      assert.match(spec, new RegExp('^  ' + openApiPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ':$', 'm'),
        `OpenAPI path missing: ${route.method} ${openApiPath} from ${file}`);
      const pathStart = spec.indexOf('  ' + openApiPath + ':');
      const nextPath = spec.indexOf('\n  /', pathStart + 1);
      const pathBlock = spec.slice(pathStart, nextPath < 0 ? undefined : nextPath);
      assert.match(pathBlock, new RegExp('^    ' + route.method.toLowerCase() + ':$', 'm'),
        `OpenAPI operation missing: ${route.method} ${openApiPath}`);
    }
  }
  assert.match(spec, /^openapi: 3\.1\.0$/m);
  assert.match(spec, /Payment is disabled/);
  assert.match(app, /app\.use\('\/api', createAdminBusinessRouter/);
});

test('OpenAPI draft records conditional mounts and security boundaries', () => {
  assert.match(spec, /GUEST_SCOPE_HMAC_SECRET/);
  assert.match(spec, /MAHGOLD_MEDIA_STORAGE_DIR/);
  assert.match(spec, /TALASANJ_SYNC_SECRET/);
  assert.match(spec, /mahgold_session/);
  assert.match(spec, /__Host-mahgold_guest_scope/);
  assert.match(spec, /X-CSRF-Token/);
  assert.match(spec, /Idempotency-Key/);
  assert.doesNotMatch(spec, /\/api\/(?:payments?|capture)\b/i);
});
