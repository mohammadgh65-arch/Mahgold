'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { inspectMediaStorage } = require('./media-storage-diagnostic');

test('reports a private writable directory outside the web root without exposing paths', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-storage-check-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const webRoot = path.join(base, 'public');
  const storageDir = path.join(base, 'private');
  await fs.mkdir(webRoot);
  await fs.mkdir(storageDir, { mode: 0o700 });
  await fs.chmod(storageDir, 0o700);
  const result = await inspectMediaStorage({ storageDir, webRoot });
  assert.deepEqual(result, {
    configured: true,
    directory_exists: true,
    directory_is_real: true,
    private_permissions: true,
    outside_web_root: true,
    writable_by_process: true,
    public_reads_disabled: true
  });
  assert.equal(JSON.stringify(result).includes(base), false);
});

test('rejects a directory inside the web root', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-storage-inside-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const webRoot = path.join(base, 'public');
  const storageDir = path.join(webRoot, 'media');
  await fs.mkdir(storageDir, { recursive: true, mode: 0o700 });
  const result = await inspectMediaStorage({ storageDir, webRoot });
  assert.equal(result.outside_web_root, false);
});

test('rejects a symlink as the configured storage directory', async t => {
  const base = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-storage-link-'));
  t.after(() => fs.rm(base, { recursive: true, force: true }));
  const webRoot = path.join(base, 'public');
  const actual = path.join(base, 'private');
  const link = path.join(base, 'linked-private');
  await fs.mkdir(webRoot);
  await fs.mkdir(actual, { mode: 0o700 });
  await fs.symlink(actual, link);
  const result = await inspectMediaStorage({ storageDir: link, webRoot });
  assert.equal(result.directory_exists, true);
  assert.equal(result.directory_is_real, false);
  assert.equal(result.writable_by_process, false);
});

test('fails closed when paths are missing or public reads are enabled', async () => {
  const missing = await inspectMediaStorage({ storageDir: '/definitely/missing/mahgold', webRoot: '/missing/web' });
  assert.equal(missing.directory_exists, false);
  assert.equal(missing.outside_web_root, false);
  const invalid = await inspectMediaStorage({ storageDir: 'relative/path', webRoot: '/missing/web', publicReadEnabled: true });
  assert.equal(invalid.configured, false);
  assert.equal(invalid.public_reads_disabled, false);
});
