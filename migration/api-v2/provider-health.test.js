'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const express = require('express');
const {
  FRESHNESS_LIMIT_SECONDS,
  classifyProviderFailure,
  deriveProviderHealth,
  createProviderHealthRecorder
} = require('./provider-health');
const { createAdminBusinessRouter } = require('./admin-business');

const SECRET = 'provider-health-admin-csrf-secret-for-tests-012345';
const RAW_SESSION = 'opaque-provider-health-admin-session';
const CSRF = 'provider-health-csrf-token';
const csrfDigest = crypto.createHmac('sha256', SECRET).update('csrf:' + CSRF).digest('hex');
const ATTEMPT = '00000000-0000-4000-8000-000000000048';

function adminSession() {
  return { rowCount: 1, rows: [{
    session_id: 'admin-session-id', user_id: 'admin-user-id',
    csrf_digest: csrfDigest, expires_at: new Date(Date.now() + 60000),
    email: 'admin@example.test', full_name: 'Admin', role: 'admin'
  }] };
}

async function serve(pool, t) {
  const app = express();
  app.use(express.json());
  app.use('/api', createAdminBusinessRouter({ pool, rateHmacSecret: SECRET }));
  const server = await new Promise(resolve => {
    const value = app.listen(0, '127.0.0.1', () => resolve(value));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('health derivation treats exactly 300 seconds as fresh and fails closed on future timestamps', () => {
  const asOf = new Date('2026-12-24T12:00:00.000Z');
  assert.equal(FRESHNESS_LIMIT_SECONDS, 300);
  assert.equal(deriveProviderHealth(null, asOf), 'unknown');
  assert.equal(deriveProviderHealth({ last_sync_success_at: null }, asOf), 'unknown');
  assert.equal(deriveProviderHealth({
    last_sync_success_at: '2026-12-24T11:55:00.000Z'
  }, asOf), 'healthy');
  assert.equal(deriveProviderHealth({
    last_sync_success_at: '2026-12-24T11:54:59.999Z'
  }, asOf), 'unhealthy');
  assert.equal(deriveProviderHealth({
    last_sync_success_at: '2026-12-24T11:59:00.000Z',
    last_error_at: '2026-12-24T11:59:01.000Z'
  }, asOf), 'degraded');
  assert.equal(deriveProviderHealth({
    last_sync_success_at: '2026-12-24T12:00:01.000Z'
  }, asOf), 'unhealthy');
});

test('provider failures are mapped to finite stages and sanitized codes', () => {
  assert.deepEqual(classifyProviderFailure({ code: 'talasanj_timeout', message: 'secret' }), {
    stage: 'provider_network', code: 'talasanj_timeout'
  });
  assert.deepEqual(classifyProviderFailure({ code: 'talasanj_authentication_failed' }), {
    stage: 'provider_authentication', code: 'talasanj_authentication_failed'
  });
  assert.deepEqual(classifyProviderFailure({ code: 'talasanj_invalid_json' }), {
    stage: 'provider_response', code: 'talasanj_invalid_json'
  });
  assert.deepEqual(classifyProviderFailure({ code: '08006' }, 'database_ingest'), {
    stage: 'database_ingest', code: 'database_unavailable'
  });
  assert.deepEqual(classifyProviderFailure({ code: '23514' }, 'database_ingest'), {
    stage: 'database_ingest', code: 'quote_ingest_failed'
  });
  assert.deepEqual(classifyProviderFailure({ message: 'password=never-persist' }), {
    stage: 'internal', code: 'quote_sync_failed'
  });
});

test('recorder uses attempt-scoped conditional updates and never persists raw error text', async () => {
  const calls = [];
  const recorder = createProviderHealthRecorder({
    pool: { async query(sql, params) { calls.push({ sql, params }); return { rowCount: 1 }; } },
    logger: { error() { throw new Error('logger must not fail the request'); } }
  });
  assert.equal(await recorder.beginAttempt(ATTEMPT), true);
  assert.equal(await recorder.markProviderSuccess(ATTEMPT), true);
  assert.equal(await recorder.markSyncSuccess(ATTEMPT, '2026-12-24T11:59:00.000Z'), true);
  const failure = classifyProviderFailure({ message: 'db password leaked' });
  assert.equal(await recorder.markFailure(ATTEMPT, failure), true);
  assert.match(calls[0].sql, /ON CONFLICT \(provider, symbol\) DO UPDATE/);
  assert.match(calls[1].sql, /active_attempt_id = \$1::uuid/);
  assert.match(calls[2].sql, /last_error_code = NULL/);
  assert.match(calls[3].sql, /active_attempt_id = \$1::uuid/);
  assert.deepEqual(calls[3].params, [ATTEMPT, 'internal', 'quote_sync_failed']);
  assert.equal(JSON.stringify(calls).includes('db password leaked'), false);
});

test('health persistence failure is best-effort and does not throw into sync caller', async () => {
  const logged = [];
  const recorder = createProviderHealthRecorder({
    pool: { async query() { throw new Error('sensitive database details'); } },
    logger: { error(...args) { logged.push(args); } }
  });
  assert.equal(await recorder.beginAttempt(ATTEMPT), false);
  assert.deepEqual(logged, [['Talasanj provider health persistence failed:', 'health_state_write_failed']]);
  assert.equal(JSON.stringify(logged).includes('sensitive'), false);
});

test('admin health endpoint requires session and CSRF and returns sanitized read-only state', async t => {
  let healthReads = 0, healthSql = '';
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    if (sql.includes('FROM mahgold_private.provider_health_state')) {
      healthReads++;
      healthSql = sql;
      return { rows: [{
        provider: 'talasanj', symbol: 'gold_18k', health: 'degraded',
        freshness_limit_seconds: 300, as_of: '2026-12-24T12:00:00.000Z',
        last_attempt_at: '2026-12-24T11:59:00.000Z',
        last_provider_success_at: '2026-12-24T11:59:01.000Z',
        last_sync_success_at: '2026-12-24T11:58:00.000Z',
        last_sync_success_observed_at: '2026-12-24T11:57:58.000Z',
        last_error_at: '2026-12-24T11:59:02.000Z',
        last_error_stage: 'database_ingest',
        last_error_code: 'quote_ingest_failed'
      }] };
    }
    throw new Error('unexpected query');
  } }, t);
  const url = base + '/api/admin/market-quotes/provider-health';
  const noSession = await fetch(url);
  assert.equal(noSession.status, 401);

  const headers = { Cookie: 'mahgold_session=' + RAW_SESSION };
  const noCsrf = await fetch(url, { headers });
  assert.equal(noCsrf.status, 403);
  assert.equal(healthReads, 0);

  const response = await fetch(url, { headers: { ...headers, 'X-CSRF-Token': CSRF } });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    ok: true,
    data: {
      provider: 'talasanj', symbol: 'gold_18k', health: 'degraded',
      freshness_limit_seconds: 300, as_of: '2026-12-24T12:00:00.000Z',
      last_attempt_at: '2026-12-24T11:59:00.000Z',
      last_provider_success_at: '2026-12-24T11:59:01.000Z',
      last_sync_success_at: '2026-12-24T11:58:00.000Z',
      last_sync_success_observed_at: '2026-12-24T11:57:58.000Z',
      last_error: {
        at: '2026-12-24T11:59:02.000Z',
        stage: 'database_ingest', code: 'quote_ingest_failed'
      }
    }
  });
  assert.equal(healthReads, 1);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.match(healthSql, /interval '300 seconds'/);
  assert.match(healthSql, /last_error_at > state\.last_sync_success_at/);
});

test('admin health endpoint returns unknown when no durable sync row exists', async t => {
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    return { rows: [{
      provider: 'talasanj', symbol: 'gold_18k', health: 'unknown',
      freshness_limit_seconds: 300, as_of: '2026-12-24T12:00:00.000Z',
      last_attempt_at: null, last_provider_success_at: null,
      last_sync_success_at: null, last_sync_success_observed_at: null,
      last_error_at: null, last_error_stage: null, last_error_code: null
    }] };
  } }, t);
  const response = await fetch(base + '/api/admin/market-quotes/provider-health', {
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'X-CSRF-Token': CSRF
    }
  });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.data.health, 'unknown');
  assert.equal(body.data.last_error, null);
  assert.equal(body.data.last_sync_success_at, null);
});

test('admin health endpoint returns generic 503 on database failure', async t => {
  const base = await serve({ async query(sql) {
    if (sql.includes('FROM mahgold_private.auth_sessions')) return adminSession();
    const error = new Error('private database connection password');
    error.code = '08006';
    throw error;
  } }, t);
  const response = await fetch(base + '/api/admin/market-quotes/provider-health', {
    headers: {
      Cookie: 'mahgold_session=' + RAW_SESSION,
      'X-CSRF-Token': CSRF
    }
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), {
    ok: false, error: 'provider_health_unavailable'
  });
});
