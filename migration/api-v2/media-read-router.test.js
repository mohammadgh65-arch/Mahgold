'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createMediaReadRouter } = require('./media-read-router');

const KEY = '123e4567-e89b-42d3-a456-426614174000.webp';
const PNG = Buffer.from('RIFF0000WEBPtest');

async function fixture(t, { metadata = true } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-read-'));
  await fs.writeFile(path.join(root, KEY), PNG, { mode: 0o600 });
  const pool = {
    calls: [],
    async query(sql, args) {
      this.calls.push({ sql, args });
      return { rows: [{ data: metadata ? {
        key: KEY, mime_type: 'image/webp', width: 1, height: 1, bytes: PNG.length
      } : null }] };
    }
  };
  const app = express();
  app.use(createMediaReadRouter({ pool, storageDir: root }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  return { root, pool, base: 'http://127.0.0.1:' + server.address().port };
}

test('serves only audited media with fixed MIME, nosniff and immutable cache headers', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/media/' + KEY);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.match(response.headers.get('cache-control'), /immutable/);
  assert.equal(response.headers.get('accept-ranges'), 'none');
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), PNG);
  assert.equal(f.pool.calls[0].args[0], KEY);
});

test('rejects traversal and malformed object keys before querying PostgreSQL', async t => {
  const f = await fixture(t);
  for (const key of ['..%2fsecret.webp', 'not-an-object', 'javascript:alert(1)']) {
    const response = await fetch(f.base + '/media/' + key);
    assert.equal(response.status, 404);
    await response.body?.cancel();
  }
  assert.equal(f.pool.calls.length, 0);
});

test('does not expose a file without an audit metadata row', async t => {
  const f = await fixture(t, { metadata: false });
  const response = await fetch(f.base + '/media/' + KEY);
  assert.equal(response.status, 404);
  await response.body?.cancel();
});

test('rejects symlinked media objects', async t => {
  const f = await fixture(t);
  const outside = path.join(f.root, 'outside.webp');
  await fs.writeFile(outside, PNG);
  await fs.unlink(path.join(f.root, KEY));
  await fs.symlink(outside, path.join(f.root, KEY));
  const response = await fetch(f.base + '/media/' + KEY);
  assert.equal(response.status, 404);
  await response.body?.cancel();
});
