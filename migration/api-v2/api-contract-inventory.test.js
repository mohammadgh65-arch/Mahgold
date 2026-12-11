'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8');
const app = read('app.js');
const contract = fs.readFileSync(path.join(root, 'API_CONTRACT_STAGE_48A_DRAFT.md'), 'utf8');

test('documented customer and guest route paths match mounted routers', () => {
  const customer = read('customer-business.js');
  const guestScope = read('guest-scope.js');
  const guestBusiness = read('guest-business.js');
  for (const route of ['/cart', '/cart/:productId', '/orders', '/checkout']) {
    assert.ok(customer.includes(`router.`) && customer.includes(`'${route}'`), `missing customer route ${route}`);
    assert.ok(contract.includes(`/api${route}`), `contract omits /api${route}`);
  }
  for (const route of ['/guest-scope', '/guest-scope/revoke']) {
    assert.ok(guestScope.includes(`'${route}'`), `missing guest-scope route ${route}`);
    assert.ok(contract.includes(`/api${route}`), `contract omits /api${route}`);
  }
  assert.ok(guestBusiness.includes("'/guest-checkout'"));
  assert.ok(contract.includes('/api/guest-checkout'));
  assert.match(app, /if\s*\(process\.env\.GUEST_SCOPE_HMAC_SECRET\)/);
  assert.match(contract, /GUEST_SCOPE_HMAC_SECRET/);
});

test('documented administrator routes match their router source', () => {
  const adminAuth = read('admin-auth.js');
  const adminBusiness = read('admin-business.js');
  const mediaUpload = read('media-router.js');
  const mediaAdmin = read('media-admin-router.js');
  for (const route of ['/login/password', '/me', '/csrf', '/logout', '/mfa/enroll/start', '/mfa/enroll/confirm', '/mfa/step-up']) {
    assert.ok(adminAuth.includes(`'${route}'`), `missing admin auth route ${route}`);
    assert.ok(contract.includes(`/api/admin-auth${route}`), `contract omits /api/admin-auth${route}`);
  }
  for (const route of ['/admin/orders', '/admin/orders/:orderId/status', '/admin/products', '/admin/categories', '/admin/inventory/reconcile', '/admin/inventory/adjust', '/admin/site-content', '/admin/store-settings', '/admin/market-quotes/gold-18k/manual', '/admin/market-quotes/gold-18k/provider-handoff']) {
    assert.ok(adminBusiness.includes(`'${route}'`), `missing admin business route ${route}`);
    assert.ok(contract.includes(`/api${route}`), `contract omits /api${route}`);
  }
  assert.ok(mediaUpload.includes("'/admin/media'"));
  assert.ok(mediaAdmin.includes("'/admin/media'"));
  assert.ok(contract.includes('MAHGOLD_MEDIA_STORAGE_DIR'));
  assert.match(app, /if\s*\(process\.env\.MAHGOLD_MEDIA_STORAGE_DIR\)/);
});

test('operational endpoints and payment-off boundary are accurately documented', () => {
  const sync = read('talasanj-sync.js');
  assert.ok(sync.includes("'/internal/market-quotes/gold-18k/sync'"));
  assert.ok(contract.includes('/internal/market-quotes/gold-18k/sync'));
  assert.ok(contract.includes('/api/health'));
  assert.ok(contract.includes('/api/ready'));
  assert.match(app, /app\.get\('\/api\/health'/);
  assert.match(app, /app\.get\('\/api\/ready'/);
  assert.match(contract, /Payment remains disabled/);
  assert.doesNotMatch(contract, /POST\s+\|\s+`\/api\/(?:payments?|pay|capture)/i);
});
