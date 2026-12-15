'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { createMediaAdminRouter } = require('./media-admin-router');

const SECRET = 'media-admin-csrf-secret-for-ci-only-123456';
const RAW = 'opaque-media-admin-session';
const PROOF = crypto.randomBytes(32).toString('base64url');
const CSRF = 'media-admin-csrf';
const KEY = '123e4567-e89b-42d3-a456-426614174000.webp';
const csrfDigest = crypto.createHmac('sha256', SECRET).update('csrf:' + CSRF).digest('hex');
const sha = value => crypto.createHash('sha256').update(value).digest('hex');

function session() {
  return { rowCount: 1, rows: [{ session_id: 's1', user_id: 'u1', csrf_digest: csrfDigest,
    expires_at: new Date(Date.now() + 60000), email: 'admin@example.test', role: 'admin' }] };
}
async function fixture(t, { deleteError } = {}) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-media-admin-'));
  await fs.writeFile(path.join(root, KEY), Buffer.from('webp-test'));
  const calls = [];
  const pool = {
    calls,
    async query(sql, args) {
      calls.push({ sql, args });
      if (sql.includes('FROM mahgold_private.auth_sessions')) return session();
      if (sql.includes('admin_list_media')) return { rows: [{ data: [{ id: 8, key: KEY, in_use: false }] }] };
      if (sql.includes('admin_get_media')) return { rows: [{ data: { id: 8, key: KEY, mime_type: 'image/webp', width: 1, height: 1, bytes: 9, in_use: false } }] };
      if (sql.includes('admin_delete_media')) {
        if (deleteError) throw deleteError;
        return { rows: [{ data: { deleted: true, key: KEY } }] };
      }
      throw new Error('unexpected SQL: ' + sql);
    }
  };
  const app = express();
  app.use('/api', createMediaAdminRouter({ pool, rateHmacSecret: SECRET, storageDir: root }));
  app.use((error, _req, res, _next) => res.status(500).json({ ok: false, error: 'internal_server_error' }));
  const server = await new Promise(resolve => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  return { base: 'http://127.0.0.1:' + server.address().port, root, pool };
}
const headers = () => ({ Cookie: 'mahgold_session=' + RAW, 'X-CSRF-Token': CSRF, 'X-Admin-Step-Up': PROOF });

test('admin gallery list is session authenticated and returns bounded metadata', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin/media?limit=20', { headers: headers() });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, items: [{ id: 8, key: KEY, in_use: false }] });
  const call = f.pool.calls.find(x => x.sql.includes('admin_list_media'));
  assert.deepEqual(call.args, [sha(RAW), 20, null]);
});

test('admin gallery rejects malformed pagination and media keys', async t => {
  const f = await fixture(t);
  assert.equal((await fetch(f.base + '/api/admin/media?limit=1000', { headers: headers() })).status, 400);
  assert.equal((await fetch(f.base + '/api/admin/media/not-a-key', { headers: headers() })).status, 404);
  assert.equal(f.pool.calls.filter(x => x.sql.includes('admin_list_media') || x.sql.includes('admin_get_media')).length, 0);
});

test('detail route returns one audited image record', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin/media/' + KEY, { headers: headers() });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true, media: { id: 8, key: KEY, mime_type: 'image/webp', width: 1, height: 1, bytes: 9, in_use: false } });
});


test('private image preview streams only for an authenticated admin without public media access', async t => {
  const f = await fixture(t);
  const denied = await fetch(f.base + '/api/admin/media/' + KEY + '/content');
  assert.equal(denied.status, 401);

  const response = await fetch(f.base + '/api/admin/media/' + KEY + '/content', { headers: headers() });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('content-type'), 'image/webp');
  assert.equal(response.headers.get('cache-control'), 'private, no-store, max-age=0');
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal((await response.arrayBuffer()).byteLength, 9);
  const call = f.pool.calls.find(x => x.sql.includes('admin_get_media'));
  assert.deepEqual(call.args, [sha(RAW), KEY]);
});

test('delete requires CSRF and admin session and unlinks only after DB tombstone', async t => {
  const f = await fixture(t);
  const denied = await fetch(f.base + '/api/admin/media/' + KEY, {
    method: 'DELETE', headers: { ...headers(), 'X-CSRF-Token': '' }
  });
  assert.equal(denied.status, 403);
  assert.equal(f.pool.calls.filter(x => x.sql.includes('admin_delete_media')).length, 0);

  const response = await fetch(f.base + '/api/admin/media/' + KEY, { method: 'DELETE', headers: headers() });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true, media: { deleted: true, key: KEY }, file_removed: true, cleanup_pending: false
  });
  assert.equal(await fs.stat(path.join(f.root, KEY)).then(() => true, () => false), false);
  const call = f.pool.calls.find(x => x.sql.includes('admin_delete_media'));
  assert.deepEqual(call.args, [sha(RAW), null, KEY]);
});

test('refuses deletion when database reports that media is in use', async t => {
  const f = await fixture(t, { deleteError: Object.assign(new Error('media_in_use'), { code: '23503' }) });
  const response = await fetch(f.base + '/api/admin/media/' + KEY, { method: 'DELETE', headers: headers() });
  assert.equal(response.status, 409);
  assert.deepEqual(await response.json(), { ok: false, error: 'media_in_use' });
  assert.equal(await fs.stat(path.join(f.root, KEY)).then(() => true, () => false), true);
});

