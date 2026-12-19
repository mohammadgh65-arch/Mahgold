'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '../..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('published storefront contains no Supabase project URL or API key', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /https:\/\/[a-z0-9-]+\.supabase\.co/i);
  assert.doesNotMatch(html, /sb_(?:publishable|secret)_[A-Za-z0-9_-]+/);
  assert.match(html, /MAHGOLD_API_ORIGIN=window\.location\.origin/);
});

test('legacy V33 cart and checkout implementation is no longer shipped', () => {
  const html = read('index.html');
  assert.doesNotMatch(html, /MAHGOLD V33/);
  assert.match(html, /customer-auth-bridge\.js\?v=independent-1/);
});

test('independent customer bridge owns checkout before legacy submit handlers', () => {
  const bridge = read('customer-auth-bridge.js');
  assert.match(bridge, /request\('\/checkout'/);
  assert.match(bridge, /checkoutForm\.addEventListener\('submit', handleCheckoutSubmit, true\)/);
  assert.match(bridge, /Idempotency-Key/);
  assert.match(bridge, /auto_pricing_parity_unverified/);
});

test('legacy PostgREST/Auth/Storage routes and external hosted database calls are blocked', () => {
  const bridge = read('site-content-bridge.js');
  assert.match(bridge, /external_database_connection_disabled/);
  assert.match(bridge, /legacy_backend_route_disabled/);
  assert.match(bridge, /LEGACY_CONTENT_PATH/);
  assert.match(bridge, /window\.MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED = true/);
});

test('independent customer bridge is packaged in the storefront build', () => {
  const build = read('scripts/build-pages.js');
  assert.match(build, /'customer-auth-bridge\.js'/);
});

test('Supabase scheduled backup workflow is absent from the development branch', () => {
  assert.equal(fs.existsSync(path.join(root, '.github/workflows/supabase-backup.yml')), false);
});
