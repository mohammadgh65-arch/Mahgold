'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

test('Cloudflare Pages middleware redirects the legacy admin entry', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/admin'/);
  assert.match(source, /\/admin\/site-content-editor/);
});

test('Cloudflare Pages middleware injects the independent content bridge only into store HTML', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'functions', '_middleware.js'), 'utf8');
  assert.match(source, /url\.pathname === '\/'/);
  assert.match(source, /content-type/);
  assert.match(source, /\/site-content-bridge\.js/);
  assert.ok(source.indexOf('element.prepend') < source.indexOf('new HTMLRewriter'));
  assert.match(source, /new HTMLRewriter\(\)/);
});
