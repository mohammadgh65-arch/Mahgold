'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..', '..', '..');
const bridgePath = path.join(root, 'site-content-bridge.js');
const middlewarePath = path.join(root, 'functions', '_middleware.js');

test('Cloudflare Pages middleware redirects the old admin entry', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.match(middleware, /url\.pathname === '\/admin'/);
  assert.match(middleware, /\/admin\/site-content-editor/);
});

test('Cloudflare Pages injects the content bridge before app modules', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.match(middleware, /element\.prepend/);
  assert.match(middleware, /\/site-content-bridge\.js/);
  assert.match(middleware, /new HTMLRewriter\(\)/);
});

test('store content is loaded from independent API and legacy Supabase reads are intercepted', () => {
  const bridge = fs.readFileSync(bridgePath, 'utf8');
  assert.match(bridge, /nativeFetch\(CONTENT_ENDPOINT/);
  assert.match(bridge, /parsed\.pathname === '\/rest\/v1\/site_content'/);
  assert.match(bridge, /new Response\(/);
  assert.match(bridge, /textContent/);
  assert.match(bridge, /special_offers/);
  assert.doesNotMatch(bridge, /innerHTML/i);
});
