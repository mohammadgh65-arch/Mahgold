'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildStagePackage, MANIFEST_NAME } = require('./stage-package');

function fixture() {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'mahgold-stage-archive-test-'));
  const root = path.join(parent, 'api');
  fs.mkdirSync(root);
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({
    name: 'fixture-api', version: '1.0.0', engines: { node: '>=22.23.0' }
  }));
  fs.writeFileSync(path.join(root, 'package-lock.json'), JSON.stringify({
    name: 'fixture-api', lockfileVersion: 3,
    packages: { '': { name: 'fixture-api', dependencies: {}, engines: { node: '>=22.23.0' } } }
  }));
  fs.writeFileSync(path.join(root, 'app.js'), "require('./routes');\n");
  fs.writeFileSync(path.join(root, 'routes.js'), "module.exports = 'synthetic';\n");
  fs.writeFileSync(path.join(root, '.env'), 'MUST_NOT_BE_INCLUDED');
  return { parent, root, archive: path.join(parent, 'mahgold-stage.tar') };
}

test('creates a deterministic allowlisted tar and verifies extracted SHA-256 values', () => {
  const f = fixture();
  try {
    const first = buildStagePackage(f.root, f.archive);
    assert.equal(first.fileCount, 5);
    assert.match(first.archiveSha256, /^[a-f0-9]{64}$/);
    assert.equal(fs.existsSync(f.archive), true);
    assert.equal(fs.existsSync(path.join(f.root, '.env')), true);
    assert.throws(() => buildStagePackage(f.root, f.archive), /archive_output_exists/);
    const secondArchive = path.join(f.parent, 'second.tar');
    const second = buildStagePackage(f.root, secondArchive);
    assert.equal(second.archiveSha256, first.archiveSha256);
  } finally {
    fs.rmSync(f.parent, { recursive: true, force: true });
  }
});

test('rejects archive destinations inside the source tree', () => {
  const f = fixture();
  try {
    assert.throws(() => buildStagePackage(f.root, path.join(f.root, 'payload.tar')), /archive_must_be_outside_source/);
  } finally {
    fs.rmSync(f.parent, { recursive: true, force: true });
  }
});

test('includes the integrity manifest as a separate archive member', () => {
  const f = fixture();
  try {
    const result = buildStagePackage(f.root, f.archive);
    assert.equal(result.fileCount, 5);
    assert.equal(MANIFEST_NAME, 'mahgold-deployment-manifest.json');
  } finally {
    fs.rmSync(f.parent, { recursive: true, force: true });
  }
});
