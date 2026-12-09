'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const { createAdminAuthRouter, hashAdminPassword } = require('./admin-auth');
const { generateTotpSecret, totpAtCounter, encryptTotpSecret } = require('./mfa');

const SECRET = 'mahgold-admin-login-test-secret-at-least-32-bytes';
const MFA_KEY = crypto.randomBytes(32);
const USER_ID = '123e4567-e89b-42d3-a456-426614174000';

async function fixture(t, options = {}) {
  const password = 'Mahgold-Stage-Strong-2026!';
  const passwordHash = await hashAdminPassword(password);
  const totpSecret = generateTotpSecret();
  const ciphertext = encryptTotpSecret(totpSecret, MFA_KEY);
  const state = {
    passwordHash,
    totpSecret,
    ciphertext,
    failedAttempts: 0,
    lockedUntil: null,
    userExists: options.userExists !== false,
    recoveryCodeUsed: options.recoveryCodeUsed === true,
    calls: []
  };
  const client = {
    async query(sql, args = []) {
      state.calls.push({ sql, args });
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK' || sql.startsWith('SELECT pg_advisory_xact_lock')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INSERT INTO mahgold_private.auth_rate_limits')) return { rowCount: 1, rows: [{ request_count: 1 }] };
      if (sql.includes('FROM mahgold_private.admin_login_credentials c')) {
        return state.userExists ? { rowCount: 1, rows: [{
          user_id: USER_ID, password_hash: state.passwordHash,
          failed_attempts: state.failedAttempts, locked_until: state.lockedUntil,
          email: 'admin@example.test', full_name: 'Stage Admin'
        }] } : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM mahgold_private.admin_mfa_factors')) {
        return { rowCount: 1, rows: [{ id: 'factor-1', secret_ciphertext: state.ciphertext, last_used_step: null }] };
      }
      if (sql.includes('UPDATE mahgold_private.admin_mfa_factors SET last_used_step')) return { rowCount: 1, rows: [] };
      if (sql.includes('UPDATE mahgold_private.admin_recovery_codes SET used_at')) return state.recoveryCodeUsed ? { rowCount: 0, rows: [] } : { rowCount: 1, rows: [{ id: 'recovery-1' }] };
      if (sql.includes('UPDATE mahgold_private.admin_login_credentials SET failed_attempts = $2')) {
        state.failedAttempts = args[1];
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('UPDATE mahgold_private.admin_login_credentials SET failed_attempts = 0')) {
        state.failedAttempts = 0;
        state.lockedUntil = null;
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('UPDATE mahgold_private.auth_sessions SET revoked_at')) return { rowCount: 1, rows: [] };
      if (sql.includes('INSERT INTO mahgold_private.auth_sessions')) {
        return { rowCount: 1, rows: [{ expires_at: new Date(Date.now() + 8 * 60 * 60 * 1000) }] };
      }
      throw new Error('Unexpected SQL in password login test: ' + sql);
    },
    release() {}
  };
  const pool = { async connect() { return client; }, async query() { throw new Error('Unexpected pool.query'); } };
  const app = express();
  app.use(express.json());
  app.use('/api/admin-auth', createAdminAuthRouter({
    pool,
    otpHmacSecret: SECRET,
    rateHmacSecret: SECRET,
    recoveryHmacSecret: SECRET,
    mfaEncryptionKey: MFA_KEY
  }));
  const server = await new Promise(resolve => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
  });
  t.after(async () => new Promise(resolve => server.close(resolve)));
  return { base: 'http://127.0.0.1:' + server.address().port, state, password };
}

function currentTotp(secret) {
  return totpAtCounter(secret, Math.floor(Date.now() / 30000), 6);
}

test('administrator password login creates a secure session only after password and TOTP pass', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stage-admin', password: f.password, totp: currentTotp(f.state.totpSecret) })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.equal(body.user.id, USER_ID);
  assert.equal(body.user.role, 'admin');
  assert.match(body.csrfToken, /^[A-Za-z0-9_-]{43}$/);
  assert.match(response.headers.get('set-cookie') || '', /mahgold_session=.*HttpOnly.*Secure.*SameSite=Lax/i);
  assert.ok(f.state.calls.some(call => call.sql.includes('UPDATE mahgold_private.admin_mfa_factors SET last_used_step')));
  assert.ok(f.state.calls.some(call => call.sql.includes('INSERT INTO mahgold_private.auth_sessions')));
  assert.equal(f.state.failedAttempts, 0);
});

test('wrong password increments bounded failure count and never creates a session', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'stage-admin', password: 'Wrong-Password-2026!', totp: currentTotp(f.state.totpSecret) })
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_credentials_or_mfa' });
  assert.equal(f.state.failedAttempts, 1);
  assert.equal(f.state.calls.some(call => call.sql.includes('INSERT INTO mahgold_private.auth_sessions')), false);
});

test('unknown usernames receive the same generic authentication failure', async t => {
  const f = await fixture(t, { userExists: false });
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'unknown-admin', password: f.password, totp: '123456' })
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_credentials_or_mfa' });
  assert.equal(f.state.calls.some(call => call.sql.includes('INSERT INTO mahgold_private.auth_sessions')), false);
});

test('malformed login input is rejected before database access', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'x', password: 'short', totp: '123' })
  });
  assert.equal(response.status, 400);
  assert.equal(f.state.calls.length, 0);
});


test('administrator can use a single-use recovery code instead of TOTP', async t => {
  const f = await fixture(t);
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'stage-admin',
      password: f.password,
      recoveryCode: 'ABCDE-12345-ABCDE-12345'
    })
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, true);
  assert.ok(f.state.calls.some(call => call.sql.includes('UPDATE mahgold_private.admin_recovery_codes SET used_at')));
  assert.ok(f.state.calls.some(call => call.sql.includes('INSERT INTO mahgold_private.auth_sessions')));
});

test('legacy administrator email OTP endpoints are no longer mounted', async t => {
  const f = await fixture(t);
  for (const route of ['/api/admin-auth/login/request', '/api/admin-auth/login/verify']) {
    const response = await fetch(f.base + route, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@example.test', code: '123456' })
    });
    assert.equal(response.status, 404, route);
  }
});


test('a previously used recovery code cannot create another administrator session', async t => {
  const f = await fixture(t, { recoveryCodeUsed: true });
  const response = await fetch(f.base + '/api/admin-auth/login/password', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'stage-admin',
      password: f.password,
      recoveryCode: 'ABCDE-12345-ABCDE-12345'
    })
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_credentials_or_mfa' });
  assert.equal(f.state.calls.some(call => call.sql.includes('INSERT INTO mahgold_private.auth_sessions')), false);
});
