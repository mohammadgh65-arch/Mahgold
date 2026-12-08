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

test('Cloudflare Pages middleware injects the independent content bridge only into store HTML', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/'/);
  assert.match(source, /content-type/);
  assert.match(source, /\/site-content-bridge\.js/);
  assert.ok(source.indexOf('new HTMLRewriter') < source.indexOf('element.prepend'));
  assert.match(source, /new HTMLRewriter\(\)/);
  assert.match(source, /MAHGOLD_API_ORIGIN/);
  assert.match(source, /url\.pathname\.startsWith\('\/api\/'\)/);
  assert.match(source, /independent_api_origin_not_configured/);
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
