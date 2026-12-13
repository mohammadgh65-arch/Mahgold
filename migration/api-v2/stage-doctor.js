'use strict';

// Read-only Stage diagnostics. Never prints environment values or modifies data.
const fs = require('node:fs');
const path = require('node:path');
const { Pool } = require('pg');

const results = [];
const API_TIMEOUT_MS = 5000;
const ADMIN_AUTH_ERROR = 'admin_authentication_required';

function record(name, ok, detail) {
  results.push({ name, ok, detail });
}
function secretBytes(name, min = 32) {
  const value = process.env[name];
  const ok = typeof value === 'string' && Buffer.byteLength(value, 'utf8') >= min;
  record(name, ok, ok ? 'present; length valid' : 'missing or too short');
  return value;
}

function resolveLoopbackOrigin(value) {
  let candidate = value;
  if (!candidate) {
    const rawPort = process.env.PORT || '3000';
    if (!/^\d{1,5}$/.test(rawPort) || Number(rawPort) < 1 || Number(rawPort) > 65535) {
      throw new Error('Stage API port is invalid');
    }
    candidate = 'http://127.0.0.1:' + rawPort;
  }

  let parsed;
  try { parsed = new URL(candidate); } catch (_) {
    throw new Error('Stage API origin is invalid');
  }
  const allowedHosts = new Set(['127.0.0.1', 'localhost', '[::1]']);
  if (parsed.protocol !== 'http:' || !allowedHosts.has(parsed.hostname) ||
      parsed.username || parsed.password || parsed.pathname !== '/' ||
      parsed.search || parsed.hash) {
    throw new Error('Stage Doctor permits only a local loopback HTTP origin');
  }
  return parsed.origin;
}

async function runApiChecks(origin, fetchImpl = globalThis.fetch) {
  const localOrigin = resolveLoopbackOrigin(origin);
  if (typeof fetchImpl !== 'function') throw new Error('Node fetch is unavailable');

  const checks = [];
  const endpoints = [
    {
      name: 'API liveness',
      path: '/api/health',
      valid: body => body && body.ok === true && body.service === 'mahgold-api'
    },
    {
      name: 'API database readiness',
      path: '/api/ready',
      valid: body => body && body.ok === true && body.database === 'available'
    },
    {
      name: 'Administrator session boundary',
      path: '/api/admin-auth/me',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    },
    {
      name: 'Admin products anonymous boundary',
      path: '/api/admin/products',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    },
    {
      name: 'Admin categories anonymous boundary',
      path: '/api/admin/categories',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    },
    {
      name: 'Admin orders anonymous boundary',
      path: '/api/admin/orders',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    },
    {
      name: 'Admin customers anonymous boundary',
      path: '/api/admin/customers',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    },
    {
      name: 'Admin dashboard anonymous boundary',
      path: '/api/admin/dashboard/summary',
      valid: body => body && body.ok === false && body.error === ADMIN_AUTH_ERROR
    }
  ];

  for (const endpoint of endpoints) {
    try {
      const response = await fetchImpl(new URL(endpoint.path, localOrigin), {
        method: 'GET',
        headers: { Accept: 'application/json' },
        redirect: 'manual',
        cache: 'no-store',
        signal: AbortSignal.timeout(API_TIMEOUT_MS)
      });
      let body = null;
      try { body = await response.json(); } catch (_) {}
      const expectedStatus = endpoint.path === '/api/health' || endpoint.path === '/api/ready' ? 200 : 401;
      const ok = response.status === expectedStatus && endpoint.valid(body);
      checks.push({
        name: endpoint.name,
        ok,
        detail: ok
          ? (expectedStatus === 401 ? 'anonymous request correctly rejected' : 'local API returned the expected ready response')
          : 'unexpected HTTP status or response contract'
      });
    } catch (error) {
      checks.push({
        name: endpoint.name,
        ok: false,
        detail: error && error.name === 'TimeoutError' ? 'local API request timed out' : 'local API request failed'
      });
    }
  }
  return checks;
}

async function main() {
  const otp = secretBytes('OTP_HMAC_SECRET');
  const rate = secretBytes('RATE_HMAC_SECRET');
  const recovery = secretBytes('RECOVERY_HMAC_SECRET');
  const mfaRaw = process.env.MFA_ENCRYPTION_KEY;
  let mfaKey;
  try {
    if (typeof mfaRaw === 'string' && /^[A-Za-z0-9+/]+={0,2}$/.test(mfaRaw)) {
      const decoded = Buffer.from(mfaRaw, 'base64');
      if (decoded.length === 32 && decoded.toString('base64').replace(/=+$/, '') === mfaRaw.replace(/=+$/, '')) mfaKey = decoded;
    }
  } catch (_) {}
  record('MFA_ENCRYPTION_KEY', Boolean(mfaKey), mfaKey ? 'valid Base64; decodes to 32 bytes' : 'missing or invalid; must decode to 32 bytes');

  const hmacs = [otp, rate, recovery].filter(Boolean);
  record('HMAC key separation', hmacs.length === 3 && new Set(hmacs).size === 3,
    hmacs.length === 3 && new Set(hmacs).size === 3 ? 'three independent values' : 'cannot verify three independent values');

  record('NODE_ENV', process.env.NODE_ENV === 'production',
    process.env.NODE_ENV === 'production' ? 'production' : 'expected production on cPanel');

  let db;
  try {
    if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL missing');
    const u = new URL(process.env.DATABASE_URL);
    const dbName = decodeURIComponent(u.pathname.replace(/^\//, ''));
    const dbUser = decodeURIComponent(u.username);
    if (!/_stage$/i.test(dbName)) throw new Error('database name is not Stage-scoped');
    if (dbUser !== 'mahgoldi_mahgold_api') throw new Error('database user is not the Stage runtime role');
    record('Database target guard', true, 'Stage database and runtime role match');
    db = new Pool({ connectionString: process.env.DATABASE_URL, max: 1, connectionTimeoutMillis: 7000, idleTimeoutMillis: 1000 });
    const c = await db.connect();
    try {
      await c.query('BEGIN READ ONLY');
      const identity = await c.query('SELECT current_database() AS db, current_user AS usr');
      if (!/_stage$/i.test(identity.rows[0].db) || identity.rows[0].usr !== 'mahgoldi_mahgold_api') {
        throw new Error('connected database identity does not match Stage runtime guard');
      }
      record('PostgreSQL connection', true, 'connected using Stage runtime role');
      const factorTable = await c.query("SELECT to_regclass('mahgold_private.admin_mfa_factors') AS rel");
      if (factorTable.rows[0].rel) {
        const factors = await c.query(
          "SELECT count(*) FILTER (WHERE revoked_at IS NULL AND confirmed_at IS NOT NULL)::int AS active_confirmed, " +
          "count(*) FILTER (WHERE revoked_at IS NULL AND confirmed_at IS NULL)::int AS pending " +
          "FROM mahgold_private.admin_mfa_factors"
        );
        record('Administrator MFA state', true,
          'factor table present; confirmed active=' + factors.rows[0].active_confirmed + ', pending=' + factors.rows[0].pending);
      } else {
        record('Administrator MFA state', false, 'MFA factor table is absent');
      }
      await c.query('ROLLBACK');
    } finally {
      c.release();
    }
  } catch (e) {
    record('PostgreSQL / Stage guard', false, e && e.message ? e.message : 'check failed');
  } finally {
    if (db) await db.end().catch(() => {});
  }

  const storage = process.env.MAHGOLD_MEDIA_STORAGE_DIR;
  const webRoot = process.env.MAHGOLD_WEB_ROOT;
  try {
    if (!storage || !webRoot) throw new Error('media path variable missing');
    const s = fs.realpathSync(storage);
    const w = fs.realpathSync(webRoot);
    const rel = path.relative(w, s);
    if (!rel || (!rel.startsWith('..' + path.sep) && rel !== '..' && !path.isAbsolute(rel))) {
      throw new Error('media storage is inside web root');
    }
    const stat = fs.statSync(s);
    if (!stat.isDirectory()) throw new Error('media storage is not a directory');
    if ((stat.mode & 0o077) !== 0) throw new Error('media storage permissions are broader than 700');
    record('Private media storage', true, 'directory exists, outside web root, permissions restricted');
  } catch (e) {
    record('Private media storage', false, e && e.message ? e.message : 'path check failed');
  }

  record('Public media read', process.env.MAHGOLD_MEDIA_PUBLIC_READ_ENABLED !== '1',
    process.env.MAHGOLD_MEDIA_PUBLIC_READ_ENABLED === '1' ? 'enabled; keep disabled until explicitly approved' : 'not enabled');
  record('Payment safety', process.env.PAYMENT_ENABLED !== '1',
    process.env.PAYMENT_ENABLED === '1' ? 'payment flag is enabled; unsafe for Stage' : 'no payment enable flag detected');

  try {
    const origin = resolveLoopbackOrigin(process.env.MAHGOLD_STAGE_DOCTOR_ORIGIN);
    record('API diagnostic origin', true, 'restricted to local loopback; no public host is contacted');
    results.push(...await runApiChecks(origin));
  } catch (error) {
    record('API diagnostic origin', false,
      error && error.message === 'Stage Doctor permits only a local loopback HTTP origin'
        ? 'refused non-loopback origin; no network request was made'
        : 'local API origin could not be resolved');
  }

  for (const r of results) {
    process.stdout.write((r.ok ? 'PASS' : 'FAIL') + ' | ' + r.name + ' | ' + r.detail + '\n');
  }
  const failed = results.filter(r => !r.ok);
  process.stdout.write('\nStage Doctor: ' + (failed.length ? failed.length + ' check(s) need attention' : 'all checks passed') + '\n');
  process.exitCode = failed.length ? 1 : 0;
}

if (require.main === module) {
  main().catch((e) => {
    process.stderr.write('Stage Doctor stopped safely: ' + (e && e.message ? e.message : 'unknown error') + '\n');
    process.exitCode = 1;
  });
}

module.exports = { main, resolveLoopbackOrigin, runApiChecks };
