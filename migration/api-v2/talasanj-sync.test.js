'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createTalasanjSyncRouter } = require('./talasanj-sync');

const SECRET = 'talasanj-sync-secret-for-tests-0123456789abcdef';
const QUOTE = {
  symbol: 'gold_18k', title: 'طلای ۱۸ عیار، هر گرم',
  price_toman: '26217739', source: 'talasanj', is_live: true,
  observed_at: '2026-12-03T12:00:00.000Z',
  provider_updated_at: '2026-12-03T12:00:00.000Z'
};

async function serve(options, t) {
  const app = express();
  app.use(express.json());
  if (typeof options.pool.connect !== 'function') {
    options.pool.connect = async () => ({
      async query() { return { rows: [{ acquired: true }] }; },
      release() {}
    });
  }
  app.use(createTalasanjSyncRouter(options));
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('quote sync is fail-closed when provider or sync secret is not configured', async t => {
  const base = await serve({ pool: { async query() { throw new Error('must not query'); } }, pricingCertificationCheck: async () => true }, t);
  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', { method: 'POST' });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: 'quote_sync_not_configured' });
});

test('quote sync remains disabled when no database certification callback is supplied', async t => {
  let fetches = 0, queries = 0;
  const base = await serve({
    pool: { async query() { queries++; throw new Error('must not query'); } },
    client: { async fetchGold18kQuote() { fetches++; return QUOTE; } },
    syncSecret: SECRET
  }, t);
  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + SECRET }
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: 'pricing_reconciliation_pending' });
  assert.equal(fetches, 0);
  assert.equal(queries, 0);
});

test('quote sync fails closed when the database certification check errors', async t => {
  let fetches = 0;
  const base = await serve({
    pool: { async query() { throw new Error('certification table unavailable'); } },
    client: { async fetchGold18kQuote() { fetches++; return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => { throw new Error('db unavailable'); }
  }, t);
  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + SECRET }
  });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { ok: false, error: 'pricing_reconciliation_pending' });
  assert.equal(fetches, 0);
});

test('quote sync rejects missing and invalid bearer secrets before contacting Talasanj', async t => {
  let fetches = 0;
  const base = await serve({
    pool: { async query() { throw new Error('must not query'); } },
    client: { async fetchGold18kQuote() { fetches++; return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => true
  }, t);
  for (const authorization of ['', 'Bearer wrong-token']) {
    const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
      method: 'POST', headers: authorization ? { Authorization: authorization } : {}
    });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { ok: false, error: 'unauthorized' });
  }
  assert.equal(fetches, 0);
});

test('quote sync rate-limits repeated internal requests before provider access', async t => {
  let fetches = 0;
  const base = await serve({
    pool: { async query() { throw new Error('must not query'); } },
    client: { async fetchGold18kQuote() { fetches++; return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => true
  }, t);
  let last;
  for (let i = 0; i < 11; i += 1) {
    last = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-token' }
    });
  }
  assert.equal(last.status, 429);
  assert.deepEqual(await last.json(), { ok: false, error: 'rate_limit_exceeded' });
  assert.equal(fetches, 0);
});

test('root-mounted quote router does not throttle unrelated API routes', async t => {
  const app = express();
  app.use(express.json());
  app.use('/', createTalasanjSyncRouter({
    pool: { async query() { throw new Error('must not query'); } },
    client: null,
    syncSecret: null
  }));
  app.get('/api/health', (_req, res) => res.json({ ok: true }));
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port;
  for (let i = 0; i < 12; i += 1) {
    const response = await fetch(base + '/api/health');
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
  }
});

test('quote sync validates body and atomically persists the validated provider quote', async t => {
  let query, values, fetches = 0;
  const statements = [];
  const base = await serve({
    pool: { async query(sql, params) {
      statements.push(sql);
      if (sql.includes('ingest_talasanj_gold18_quote')) {
        query = sql; values = params;
        return { rows: [{ data: { quote_id: 1, history_id: 1, symbol: 'gold_18k', price_toman: '26217739' } }] };
      }
      return { rows: [], rowCount: 1 };
    } },
    client: { async fetchGold18kQuote() { fetches++; return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => true
  }, t);
  const headers = { Authorization: 'Bearer ' + SECRET, 'Content-Type': 'application/json' };
  const invalid = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers, body: JSON.stringify({ price_toman: 1 })
  });
  assert.equal(invalid.status, 400);
  assert.equal(fetches, 0);

  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers, body: '{}'
  });
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).quote, {
    quote_id: 1, history_id: 1, symbol: 'gold_18k', price_toman: '26217739'
  });
  assert.match(query, /ingest_talasanj_gold18_quote/);
  assert.deepEqual(values, [QUOTE.price_toman, QUOTE.observed_at, QUOTE.provider_updated_at]);
  assert.equal(fetches, 1);
  assert.match(statements[0], /INSERT INTO mahgold_private.provider_health_state/);
  assert.match(statements[1], /last_provider_success_at/);
  assert.match(statements[2], /ingest_talasanj_gold18_quote/);
  assert.match(statements[3], /last_sync_success_at/);
});

test('provider health write failure does not roll back a successful quote ingestion', async t => {
  const calls = [];
  const base = await serve({
    pool: { async query(sql) {
      calls.push(sql);
      if (sql.includes('last_provider_success_at')) throw new Error('health store temporarily unavailable');
      if (sql.includes('ingest_talasanj_gold18_quote')) {
        return { rows: [{ data: { quote_id: 9, history_id: 9, symbol: 'gold_18k', price_toman: '26217739' } }] };
      }
      return { rows: [], rowCount: 1 };
    } },
    client: { async fetchGold18kQuote() { return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => true
  }, t);
  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + SECRET }
  });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).ok, true);
  assert.ok(calls.some(sql => sql.includes('ingest_talasanj_gold18_quote')));
  assert.ok(calls.some(sql => sql.includes('last_sync_success_at')));
});

test('quote sync hides provider and database errors and never returns their messages', async t => {
  const base = await serve({
    pool: { async query() { throw new Error('database password leaked'); } },
    client: { async fetchGold18kQuote() { return QUOTE; } },
    syncSecret: SECRET,
    pricingCertificationCheck: async () => true
  }, t);
  const response = await fetch(base + '/internal/market-quotes/gold-18k/sync', {
    method: 'POST', headers: { Authorization: 'Bearer ' + SECRET }
  });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.deepEqual(body, { ok: false, error: 'quote_sync_unavailable' });
  assert.equal(JSON.stringify(body).includes('password'), false);
});
