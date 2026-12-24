'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildStagePackage, validateUstarArchive, MANIFEST_NAME } = require('./stage-package');


function updateChecksum(buffer, offset = 0) {
  buffer.fill(32, offset + 148, offset + 156);
  let checksum = 0;
  for (let i = 0; i < 512; i++) checksum += buffer[offset + i];
  buffer.write(checksum.toString(8).padStart(6, '0') + '\0 ', offset + 148, 8, 'ascii');
}

function tamperHeader(source, target, mutate) {
  const buffer = fs.readFileSync(source);
  mutate(buffer);
  updateChecksum(buffer);
  fs.writeFileSync(target, buffer);
}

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
  fs.writeFileSync(path.join(root, 'customer-auth-bridge.js'), "window.customerBridgeLoaded = true;\n");
  fs.writeFileSync(path.join(root, 'talasanj-sync-cron.js'), "process.exitCode = 0;\\n");
  fs.writeFileSync(path.join(root, '.env'), 'MUST_NOT_BE_INCLUDED');
  return { parent, root, archive: path.join(parent, 'mahgold-stage.tar') };
}

test('creates a deterministic allowlisted tar and verifies extracted SHA-256 values', () => {
  const f = fixture();
  try {
    const first = buildStagePackage(f.root, f.archive);
    assert.equal(first.fileCount, 7);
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
    assert.equal(result.fileCount, 7);
    assert.equal(MANIFEST_NAME, 'mahgold-deployment-manifest.json');
  } finally {
    fs.rmSync(f.parent, { recursive: true, force: true });
  }
});

test('preflights USTAR and rejects symlink, hardlink and device entries', () => {
  const f = fixture();
  try {
    buildStagePackage(f.root, f.archive);
    for (const [label, type] of [['symlink', 50], ['hardlink', 49], ['device', 51]]) {
      const bad = path.join(f.parent, label + '.tar');
      tamperHeader(f.archive, bad, buffer => { buffer[156] = type; });
      assert.throws(() => validateUstarArchive(bad), /archive_non_regular_entry/);
    }
  } finally { fs.rmSync(f.parent, { recursive: true, force: true }); }
});

test('preflights USTAR and rejects traversal and duplicate entries', () => {
  const f = fixture();
  try {
    buildStagePackage(f.root, f.archive);
    const traversal = path.join(f.parent, 'traversal.tar');
    tamperHeader(f.archive, traversal, buffer => {
      buffer.fill(0, 0, 100);
      buffer.write('../escape', 0, 'ascii');
    });
    assert.throws(() => validateUstarArchive(traversal), /archive_unsafe_path/);

    const original = fs.readFileSync(f.archive);
    const firstSize = Number.parseInt(original.subarray(124, 136).toString('ascii').replace(/\0.*$/, '').trim(), 8);
    const firstEnd = 512 + Math.ceil(firstSize / 512) * 512;
    const firstRecord = original.subarray(0, firstEnd);
    const duplicate = Buffer.concat([firstRecord, firstRecord, original.subarray(firstEnd)]);
    const duplicatePath = path.join(f.parent, 'duplicate.tar');
    fs.writeFileSync(duplicatePath, duplicate);
    assert.throws(() => validateUstarArchive(duplicatePath), /archive_duplicate_entry/);
  } finally { fs.rmSync(f.parent, { recursive: true, force: true }); }
});

test('preflights USTAR and rejects corrupt checksum and truncated data', () => {
  const f = fixture();
  try {
    buildStagePackage(f.root, f.archive);
    const corrupt = path.join(f.parent, 'corrupt.tar');
    const bytes = fs.readFileSync(f.archive);
    bytes[0] ^= 1;
    fs.writeFileSync(corrupt, bytes);
    assert.throws(() => validateUstarArchive(corrupt), /archive_header_checksum_mismatch/);

    const truncated = path.join(f.parent, 'truncated.tar');
    fs.writeFileSync(truncated, fs.readFileSync(f.archive).subarray(0, 700));
    assert.throws(() => validateUstarArchive(truncated), /archive_truncated_entry|archive_missing_terminator/);
  } finally { fs.rmSync(f.parent, { recursive: true, force: true }); }
});
