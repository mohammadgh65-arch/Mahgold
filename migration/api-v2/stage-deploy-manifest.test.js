'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildManifest, safeRelative } = require('./stage-deploy-manifest');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mahgold-stage-manifest-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'fixture-api', version: '1.0.0', engines: { node: '>=22.23.0' }
  }));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({
    name: 'fixture-api',
    lockfileVersion: 3,
    packages: { '': { name: 'fixture-api', dependencies: {}, engines: { node: '>=22.23.0' } } }
  }));
  fs.writeFileSync(path.join(root, 'app.js'), "require('./routes');\n");
  fs.writeFileSync(path.join(root, 'routes.js'), "module.exports = 1;\n");
  fs.writeFileSync(path.join(root, 'customer-auth-bridge.js'), "window.customerBridgeLoaded = true;\n");
  fs.writeFileSync(path.join(root, 'talasanj-sync-cron.js'), "process.exitCode = 0;\\n");
  return root;
}

test('accepts only safe relative deployment paths', () => {
  for (const value of ['app.js', 'admin/index.html', 'lib/a.js']) assert.equal(safeRelative(value), true);
  for (const value of ['', '../escape', '/absolute', 'a\\b', 'a//b', './a']) assert.equal(safeRelative(value), false);
});

test('builds sorted SHA-256 manifest from runtime dependency closure', () => {
  const root = fixture();
  try {
    const result = buildManifest(root);
    assert.equal(result.format, 'mahgold-stage-deploy-manifest-v1');
    assert.equal(result.fileCount, 6);
    assert.deepEqual(result.files.map(file => file.path), ['app.js', 'customer-auth-bridge.js', 'package-lock.json', 'package.json', 'routes.js', 'talasanj-sync-cron.js']);
    assert.match(result.files[0].sha256, /^[a-f0-9]{64}$/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('always includes the customer auth bridge and one-shot Talasanj cron runner in Stage payload', () => {
  const root = fixture();
  try {
    const result = buildManifest(root);
    assert.ok(result.files.some(file => file.path === 'customer-auth-bridge.js'));
    assert.ok(result.files.some(file => file.path === 'talasanj-sync-cron.js'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects package engine or lockfile mismatch', () => {
  const root = fixture();
  try {
    const pkgPath = path.join(root, 'package.json');
    fs.writeFileSync(pkgPath, JSON.stringify({ name: 'fixture-api', version: '1.0.0', engines: { node: '>=20' } }));
    assert.throws(() => buildManifest(root), /unexpected_node_engine/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects symlinked runtime dependencies', () => {
  const root = fixture();
  const outside = path.join(root, 'outside.js');
  const linked = path.join(root, 'routes.js');
  try {
    fs.unlinkSync(linked);
    fs.writeFileSync(outside, 'module.exports = 1;');
    fs.symlinkSync(outside, linked);
    assert.throws(() => buildManifest(root), /runtime_file_not_regular/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects traversal dependencies before reading them', () => {
  const root = fixture();
  try {
    fs.writeFileSync(path.join(root, 'app.js'), "require('../escape');\n");
    assert.throws(() => buildManifest(root), /unsafe_dependency_path/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('includes directly served nested admin assets in the runtime closure', () => {
  const root = fixture();
  try {
    fs.mkdirSync(path.join(root, 'admin'));
    fs.writeFileSync(path.join(root, 'app.js'), "require('./routes');\\nconst page = path.join(__dirname, 'admin/index.html');\\n");
    fs.writeFileSync(path.join(root, 'admin/index.html'), '<!doctype html>');
    const result = buildManifest(root);
    assert.ok(result.files.some(file => file.path === 'admin/index.html'));
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects undeclared external runtime dependencies', () => {
  const root = fixture();
  try {
    fs.writeFileSync(path.join(root, 'routes.js'), "require('undeclared-runtime-package');\\n");
    assert.throws(() => buildManifest(root), /undeclared_runtime_dependency/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('rejects high-confidence embedded credential patterns in runtime files', () => {
  const root = fixture();
  try {
    fs.writeFileSync(path.join(root, 'routes.js'), "module.exports = 'ghp_" + "A".repeat(36) + "';\\n");
    assert.throws(() => buildManifest(root), /embedded_secret_pattern_detected/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
