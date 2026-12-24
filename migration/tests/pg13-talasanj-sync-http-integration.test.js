'use strict';

// Stage 43H: exercise the real HTTP sync router, provider parser, and PostgreSQL
// SECURITY DEFINER ingestion function against disposable PostgreSQL 13.23.
const { Client } = require('../api-v2/node_modules/pg');
const express = require('../api-v2/node_modules/express');
const { createTalasanjClient } = require('../api-v2/talasanj');
const { createTalasanjSyncRouter } = require('../api-v2/talasanj-sync');
const { randomUUID } = require('node:crypto');

const SYNC_SECRET = 'stage43h-ci-only-sync-secret-0123456789abcdef';
const PRODUCT_ID = randomUUID();

function db() {
  return new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'mahgold_ci',
    password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
    database: process.env.PGDATABASE || 'mahgold_ci'
  });
}

async function scalar(client, sql, params = []) {
  const result = await client.query(sql, params);
  return result.rows[0].value;
}

async function main() {
  const c = db();
  const lockDb = db();
  await Promise.all([c.connect(), lockDb.connect()]);
  const observedAt = new Date(Date.now() - 1000).toISOString();
  let server;
  try {
    const existing = await c.query(
      "SELECT count(*)::int AS count FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if (existing.rows[0].count !== 0) {
      throw new Error('Stage 43H fixture requires a clean gold_18k quote state');
    }

    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES(
        $1,'stage43h-http-sync-fixture','انگشتر',1.000,18.00,1000,
        'auto',0,true,'fixed',0,0,0,10
      )
    `, [PRODUCT_ID]);

    const payload = {
      unit: 'toman',
      updated_at: observedAt,
      prices: { gram18: { price: 5000000 } }
    };
    let providerFetches = 0;
    const provider = createTalasanjClient({
      apiKey: 'stage43h-provider-key-0123456789',
      now: () => Date.now(),
      fetchImpl: async (_url, options) => {
        providerFetches++;
        if (!options || options.method !== 'GET' ||
            !options.headers || options.headers.Authorization !== 'Bearer stage43h-provider-key-0123456789') {
          throw new Error('unexpected provider request contract');
        }
        return { ok: true, status: 200, async json() { return payload; } };
      }
    });

    await Promise.all([c.query('SET ROLE mahgoldi_mahgold_api'), lockDb.query('SET ROLE mahgoldi_mahgold_api')]);
    const app = express();
    app.use(express.json());
    app.use(createTalasanjSyncRouter({
      pool: {
        query: c.query.bind(c),
        connect: async () => ({
          query: lockDb.query.bind(lockDb),
          release() {}
        })
      },
      client: provider,
      syncSecret: SYNC_SECRET,
      pricingCertificationCheck: async () => true
    }));
    server = await new Promise(resolve => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const url = 'http://127.0.0.1:' + server.address().port +
      '/internal/market-quotes/gold-18k/sync';

    const unauthorized = await fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer wrong-stage43h-secret' }
    });
    if (unauthorized.status !== 401 || providerFetches !== 0) {
      throw new Error('unauthorized sync request reached the provider');
    }

    const headers = {
      Authorization: 'Bearer ' + SYNC_SECRET,
      'Content-Type': 'application/json'
    };
    const first = await fetch(url, { method: 'POST', headers, body: '{}' });
    const firstBody = await first.json();
    if (first.status !== 200 || firstBody.ok !== true ||
        firstBody.quote.duplicate !== false ||
        firstBody.quote.source !== 'talasanj' ||
        String(firstBody.quote.price_toman) !== '5000000' ||
        firstBody.quote.repriced_products !== 1) {
      throw new Error('first HTTP sync did not persist and reprice: ' + JSON.stringify(firstBody));
    }

    await c.query('RESET ROLE');

    const product = await c.query(
      'SELECT price_toman::text AS price FROM public.products WHERE id=$1',
      [PRODUCT_ID]
    );
    if (product.rows[0].price !== '5000000') {
      throw new Error('HTTP sync did not update the auto-priced product');
    }

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const second = await fetch(url, { method: 'POST', headers, body: '{}' });
    const secondBody = await second.json();
    if (second.status !== 200 || secondBody.ok !== true ||
        secondBody.quote.duplicate !== true ||
        secondBody.quote.repriced_products !== 0) {
      throw new Error('exact HTTP replay was not idempotent: ' + JSON.stringify(secondBody));
    }

    await c.query('RESET ROLE');
    const historyCount = await scalar(
      c, "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'"
    );
    const batchCount = await scalar(
      c, 'SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit'
    );
    const provenanceCount = await scalar(
      c, 'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE product_id=$1',
      [PRODUCT_ID]
    );
    if (historyCount !== 1 || batchCount !== 1 || provenanceCount !== 1 || providerFetches !== 2) {
      throw new Error('HTTP sync replay repeated history/audit/provenance or skipped provider fetch');
    }

    console.log('PASS: Stage 43H HTTP bearer gate -> Talasanj parser -> runtime-role SQL function -> atomic quote/history/product/audit; exact replay is idempotent');
  } finally {
    if (server) await new Promise(resolve => server.close(resolve));
    await Promise.all([
      c.query('RESET ROLE').catch(() => {}),
      lockDb.query('RESET ROLE').catch(() => {})
    ]);
    await c.query(
      "DELETE FROM mahgold_private.provider_health_state WHERE provider='talasanj' AND symbol='gold_18k'"
    ).catch(() => {});
    await c.query(
      'DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1', [PRODUCT_ID]
    ).catch(() => {});
    await c.query(
      "DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE symbol='gold_18k')"
    ).catch(() => {});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await c.query('DELETE FROM public.products WHERE id=$1', [PRODUCT_ID]).catch(() => {});
    await c.query('DELETE FROM public.store_settings WHERE id=1').catch(() => {});
    await Promise.all([c.end(), lockDb.end()]);
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
