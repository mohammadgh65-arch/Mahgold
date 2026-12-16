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
    ['media-read-router.js', ''],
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

test('OpenAPI request contracts include source-enforced fields and headers', () => {
  for (const name of [
    'CustomerOtpRequest', 'CustomerOtpVerifyRequest', 'AdminOrderStatusRequest',
    'ManualGoldQuoteRequest', 'ProviderHandoffRequest', 'StoreNameUpdateRequest'
  ]) assert.ok(spec.includes('    ' + name + ':'), 'Missing schema: ' + name);
  assert.ok(spec.includes('name: X-Admin-Step-Up'));
  assert.ok(spec.includes('recoveryCode'));
  assert.ok(!spec.includes('/api/admin-auth/login/request'));
  assert.ok(!spec.includes('/api/admin-auth/login/verify'));
  assert.ok(spec.includes("#/components/schemas/CustomerOtpRequest"));
  assert.ok(spec.includes("#/components/schemas/AdminOrderStatusRequest"));
  assert.ok(spec.includes("#/components/schemas/ManualGoldQuoteRequest"));
  assert.ok(spec.includes("#/components/schemas/ProviderHandoffRequest"));
  assert.ok(spec.includes('payment_failed'));
  const statusSchema = spec.split('    AdminOrderStatusRequest:')[1].split('    ManualGoldQuoteRequest:')[0];
  assert.ok(statusSchema.includes('enum: [pending, awaiting_payment, processing, shipped, completed, cancelled, payment_failed]'));
  assert.ok(!statusSchema.includes('paid'));
  for (const name of [
    'AdminPasswordLoginRequest',
    'AdminMfaEnrollConfirmRequest', 'AdminMfaStepUpRequest',
    'AdminSiteContentUpdateRequest', 'AdminProductSaveRequest',
    'AdminCategorySaveRequest', 'AdminInventoryReconcileRequest', 'AdminInventoryAdjustmentRequest'
  ]) {
    assert.ok(spec.includes('    ' + name + ':'), 'Missing schema: ' + name);
    assert.ok(spec.includes('#/components/schemas/' + name), 'Schema is not referenced: ' + name);
  }
  assert.ok(spec.includes('recoveryCode'));
  assert.ok(!spec.includes('/api/admin-auth/login/request'));
  assert.ok(!spec.includes('/api/admin-auth/login/verify'));
  assert.match(spec, /multipart\/form-data/);
  assert.match(spec, /AdminMfaEnrollmentConfirm/);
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

test('OpenAPI distinguishes the ten public categories from manager-defined category inputs', () => {
  const product = spec.split('    AdminProductSaveRequest:')[1].split('    AdminCategorySaveRequest:')[0];
  const category = spec.split('    AdminCategorySaveRequest:')[1].split('    AdminInventoryReconcileRequest:')[0];
  assert.match(product, /required: \[name, category, price_toman, stock, weight_grams, karat, pricing_mode\]/);
  assert.match(product, /category: \{ type: string, minLength: 2, maxLength: 80 \}/);
  assert.match(product, /pricing_mode: \{ type: string, enum: \[manual\] \}/);
  assert.match(category, /name: \{ type: string, minLength: 2, maxLength: 80 \}/);
  assert.match(category, /slug: \{ type: string, minLength: 2, maxLength: 64, pattern:/);
  const publicProducts = spec.split('  /api/products:')[1].split('\n  /')[0];
  assert.match(publicProducts, /name: category, in: query, schema: \{ type: string, enum: \[انگشتر, گردنبند, دستبند, النگو, گوشواره, آویز و پلاک, زنجیر, پابند, سرویس طلا, سایر زیورآلات\] \}/);
});
