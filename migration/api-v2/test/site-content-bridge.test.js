'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const bridgePath = path.join(__dirname, '..', '..', 'site-content-bridge.js');
const htmlPath = path.join(__dirname, '..', '..', 'index.html');

test('store loads the independent content bridge after the app bundle', () => {
  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.match(html, /site-content-bridge\.js/);
  const bridge = fs.readFileSync(bridgePath, 'utf8');
  assert.match(bridge, /\/api\/site-content/);
});

test('legacy admin entry redirects before the old Supabase admin can mount', () => {
  const html = fs.readFileSync(htmlPath, 'utf8');
  const redirect = html.indexOf("location.replace('/admin/site-content-editor')");
  const appBundle = html.indexOf('createRoot(document.getElementById("root"))');
  assert.notEqual(redirect, -1);
  assert.notEqual(appBundle, -1);
  assert.ok(redirect < appBundle);
});

test('content bridge uses safe DOM APIs and independent API, not Supabase', () => {
  const source = fs.readFileSync(bridgePath, 'utf8');
  assert.match(source, /fetch\(CONTENT_ENDPOINT/);
  assert.match(source, /textContent/);
  assert.match(source, /\/media\//);
  assert.doesNotMatch(source, /supabase|innerHTML/i);
});
