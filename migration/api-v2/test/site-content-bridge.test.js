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
  assert.match(middleware, /url\\.pathname === '\\/admin'/);
  assert.match(middleware, /\\/admin\\/site-content-editor/);
});

test('Cloudflare Pages injects the bridge before storefront scripts and proxies API paths', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.match(middleware, /element\\.prepend/);
  assert.match(middleware, /\\/site-content-bridge\\.js/);
  assert.match(middleware, /new HTMLRewriter\\(\\)/);
  assert.match(middleware, /MAHGOLD_API_ORIGIN/);
});

test('V102 storefront remains unchanged and receives the bridge only through middleware', () => {
  const index = fs.readFileSync(indexPath, 'utf8');
  assert.match(index, /mahgold-v102-trust-strip/);
  assert.doesNotMatch(index, /site-content-bridge\\.js/);
});

test('bridge adapts only legacy site-content GET to the V102 PostgREST array contract', () => {
  const bridge = fs.readFileSync(bridgePath, 'utf8');
  assert.match(bridge, /nativeFetch\\(API_PATH/);
  assert.match(bridge, /url\\.pathname !== LEGACY_PATH/);
  assert.match(bridge, /method !== 'GET'/);
  assert.match(bridge, /JSON\\.stringify\\(\\[row\\]\\)/);
  assert.match(bridge, /updated_at/);
  assert.doesNotMatch(bridge, /special_offers|innerHTML|textContent/);
});
