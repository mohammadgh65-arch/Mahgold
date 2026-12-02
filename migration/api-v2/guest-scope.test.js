'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const {
  COOKIE, TTL_SECONDS, createGuestScopeMiddleware, createGuestScopeRouter, digestToken, csrfForToken
} = require('./guest-scope');

const SECRET = 'guest-scope-hmac-secret-for-ci-only-123456789';
const token = crypto.randomBytes(32);
const raw = token.toString('base64url');
const cookie = COOKIE + '=' + raw;

async function serve(app, t) {
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('guest scope issuance stores only HMAC digest and sets __Host secure HttpOnly cookie', async t => {
  let args;
  const app = express();
  app.use(express.json());
  app.use('/api', createGuestScopeRouter({
    hmacSecret: SECRET,
    pool: { async query(sql, values) {
      args = values;
      assert.match(sql, /INSERT INTO mahgold_private\.guest_scopes/);
      return { rowCount: 1, rows: [{ id: 'guest-scope-id', expires_at: new Date(Date.now() + TTL_SECONDS * 1000).toISOString() }] };
    } }
  }));
  const base = await serve(app, t);
  const response = await fetch(base + '/api/guest-scope', { method: 'POST' });
  assert.equal(response.status, 201);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.match(body.csrfToken, /^[a-f0-9]{64}$/);
  assert.equal(JSON.stringify(body).includes(raw), false);
  assert.equal(args[1], 1);
  assert.equal(args[2], TTL_SECONDS);
  assert.ok(Buffer.isBuffer(args[0]));
  assert.equal(args[0].length, 32);
  assert.equal(args[0].equals(token), false);
  const setCookie = response.headers.get('set-cookie') || '';
  assert.match(setCookie, /__Host-mahgold_guest_scope=/);
  assert.match(setCookie, /Secure/i);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\//i);
  assert.doesNotMatch(setCookie, /Domain=/i);
});

test('guest middleware resolves only cookie digest and attaches server-owned scope identity', async t => {
  let args;
  const app = express();
  app.get('/probe', createGuestScopeMiddleware({
    hmacSecret: SECRET,
    pool: { async query(sql, values) {
      args = values;
      assert.match(sql, /revoked_at IS NULL AND expires_at > now\(\)/);
      return { rowCount: 1, rows: [{ id: 'scope-from-db', expires_at: new Date(Date.now() + 10000).toISOString() }] };
    } }
  }), (req, res) => res.json({ scope: req.guestScopeId, csrf: req.guestCsrfDigest }));
  const base = await serve(app, t);
  const response = await fetch(base + '/probe', { headers: { Cookie: cookie } });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.scope, 'scope-from-db');
  assert.equal(body.csrf, csrfForToken(SECRET, token));
  assert.deepEqual(args[0], digestToken(SECRET, token));
  assert.equal(args[1], 1);
});

test('expired, revoked, missing and malformed guest cookies fail closed', async t => {
  const app = express();
  app.get('/probe', createGuestScopeMiddleware({
    hmacSecret: SECRET,
    pool: { async query() { return { rowCount: 0, rows: [] }; } }
  }), (_req, res) => res.json({ ok: true }));
  const base = await serve(app, t);
  for (const headers of [
    {},
    { Cookie: COOKIE + '=bad' },
    { Cookie: cookie }
  ]) {
    const response = await fetch(base + '/probe', { headers });
    assert.equal(response.status, 401);
    assert.equal((await response.json()).error, 'guest_scope_required');
  }
});

test('guest scope revoke requires CSRF and revokes server-resolved scope only', async t => {
  let revokedId;
  const app = express();
  app.use(express.json());
  app.use('/api', createGuestScopeRouter({
    hmacSecret: SECRET,
    pool: { async query(sql, values) {
      if (sql.startsWith('UPDATE mahgold_private.guest_scopes SET last_seen_at')) {
        return { rowCount: 1, rows: [{ id: 'server-scope-id', expires_at: new Date(Date.now() + 10000).toISOString() }] };
      }
      if (sql.startsWith('UPDATE mahgold_private.guest_scopes SET revoked_at')) {
        revokedId = values[0];
        return { rowCount: 1, rows: [] };
      }
      throw new Error('unexpected query');
    } }
  }));
  const base = await serve(app, t);
  const noCsrf = await fetch(base + '/api/guest-scope/revoke', {
    method: 'POST', headers: { Cookie: cookie }
  });
  assert.equal(noCsrf.status, 403);
  const valid = await fetch(base + '/api/guest-scope/revoke', {
    method: 'POST', headers: { Cookie: cookie, 'X-CSRF-Token': csrfForToken(SECRET, token) }
  });
  assert.equal(valid.status, 200);
  assert.equal(revokedId, 'server-scope-id');
  assert.match(valid.headers.get('set-cookie') || '', /__Host-mahgold_guest_scope=/);
});

test('guest scope router rejects short HMAC secrets at construction', () => {
  assert.throws(() => createGuestScopeRouter({ pool: { query() {} }, hmacSecret: 'short' }), /at least 32 bytes/);
});
