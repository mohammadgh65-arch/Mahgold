'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', '..');
const bridgePath = path.join(root, 'site-content-bridge.js');
const middlewarePath = path.join(root, 'functions', '_middleware.js');
const indexPath = path.join(root, 'index.html');

test('Cloudflare Pages middleware redirects the old admin entry', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.ok(middleware.includes("url.pathname === '/admin'"));
  assert.ok(middleware.includes('/admin/site-content-editor'));
});

test('Cloudflare Pages injects the bridge before storefront scripts and proxies API paths', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.ok(middleware.includes('element.prepend'));
  assert.ok(middleware.includes('/site-content-bridge.js'));
  assert.ok(middleware.includes('new HTMLRewriter()'));
  assert.ok(middleware.includes('MAHGOLD_API_ORIGIN'));
});

test('V102 storefront remains unchanged and receives the bridge only through middleware', () => {
  const index = fs.readFileSync(indexPath, 'utf8');
  assert.ok(index.includes('mahgold-v102-trust-strip'));
  assert.ok(!index.includes('site-content-bridge.js'));
});

test('bridge adapts only legacy site-content GET to the V102 PostgREST array contract', () => {
  const bridge = fs.readFileSync(bridgePath, 'utf8');
  assert.ok(bridge.includes('nativeFetch(API_PATH'));
  assert.ok(bridge.includes('url.pathname !== LEGACY_PATH'));
  assert.ok(bridge.includes("method !== 'GET'"));
  assert.ok(bridge.includes('JSON.stringify([row])'));
  assert.ok(bridge.includes('updated_at'));
  assert.ok(!bridge.includes('special_offers'));
  assert.ok(!bridge.includes('innerHTML'));
  assert.ok(!bridge.includes('textContent'));
});
