'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Cloudflare Pages middleware redirects the legacy content-editor URL', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/admin-site-content'/);
  assert.match(source, /\/admin\/site-content-editor/);
});

test('API preserves the legacy content-editor URL as a redirect alias', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(source, /app\.get\(\['\/admin-site-content', '\/admin-site-content\/'\]/);
  assert.match(source, /\/admin\/site-content-editor/);
});

test('Cloudflare Pages middleware redirects the legacy admin entry', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/admin'/);
  assert.match(source, /\/admin\/catalog/);
});

test('Cloudflare Pages middleware proxies the independent API without rewriting storefront HTML', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.equal(source.includes('new HTMLRewriter'), false);
  assert.equal(source.includes('element.prepend'), false);
  assert.ok(source.includes('MAHGOLD_API_ORIGIN'));
  assert.ok(source.includes("url.pathname.startsWith('/api/')"));
  assert.ok(source.includes('independent_api_origin_not_configured'));
  assert.ok(source.includes('return next()'));
});
test('standalone Pages build copies the inline store and independent bridge', () => {
  const root = path.join(__dirname, '..', '..', '..');
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const build = fs.readFileSync(path.join(root, 'scripts', 'build-pages.js'), 'utf8');
  assert.equal(pkg.scripts.build, 'node scripts/build-pages.js');
  assert.match(build, /index\.html/);
  assert.match(build, /site-content-bridge\.js/);
  assert.match(build, /dist/);
});

test('read-only Preview proxy allows public site-content GET but keeps all non-GET requests blocked', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/api\/site-content'/);
  assert.match(source, /request\.method !== 'GET' \|\| !isPublicPreviewRoute/);
  assert.match(source, /MAHGOLD_API_PROXY_MODE/);
  assert.match(source, /preview_api_route_not_allowed/);
});
