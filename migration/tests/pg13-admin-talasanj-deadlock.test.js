'use strict';

// Isolated PostgreSQL 13 regression test for admin-save vs Talasanj-ingest.
// Requires migrations 023/045 and a disposable CI database. Never point at Stage/production.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const { calculateAutoPrice } = require('../api-v2/pricing');

const connection = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const baseConfig = connection ? { connectionString: connection, ssl: false } : {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'mahgold_ci',
  password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
  database: process.env.PGDATABASE || 'mahgold_ci',
  ssl: false
};
const client = applicationName => new Client({ ...baseConfig, application_name: applicationName });
const digest = value => createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const quoteGate = 876543;
const gateA = 11;
const gateB = 12;

async function waitForAdvisoryWait(observer, appName, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await observer.query(
      `SELECT 1
         FROM pg_stat_activity a
         JOIN pg_locks l ON l.pid=a.pid
        WHERE a.application_name=$1
          AND l.locktype='advisory'
          AND l.granted=false
        LIMIT 1`,
      [appName]
    );
    if (result.rowCount === 1) return;
    await sleep(25);
  }
  throw new Error('timeout: ' + label + ' did not enter an advisory-lock wait');
}

async function waitForGateWait(observer, appName, label, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const result = await observer.query(
      `SELECT 1
         FROM pg_stat_activity a
         JOIN pg_locks l ON l.pid=a.pid
        WHERE a.application_name=$1
          AND l.locktype='advisory'
          AND l.granted=false
          AND l.classid=$2::oid
          AND l.objid=$3::oid
        LIMIT 1`,
      [appName, quoteGate, appName.endsWith('-A') ? gateA : gateB]
    );
    if (result.rowCount === 1) return;
    await sleep(25);
  }
  throw new Error('timeout: ' + label + ' did not reach its deterministic trigger barrier');
}

async function unlockGate(observer, key) {
  await observer.query('SELECT pg_advisory_unlock($1::integer,$2::integer)', [quoteGate, key]);
}

function autoPayload(overrides = {}) {
  return {
    name: 'Deadlock regression ring',
    category: 'انگشتر',
    description: 'isolated PostgreSQL deadlock regression fixture',
    weight_grams: 1.25,
    karat: 18,
    stock: 0,
    is_active: true,
    pricing_mode: 'auto',
    labor_mode: 'percent',
    labor_value: '5.0000',
    seller_profit_percent: '7.0000',
    commission_percent: '2.0000',
    vat_percent: '10.0000',
    ...overrides
  };
}

async function save(c, issuer, sessionDigest, productId, payload) {
  // Issue a fresh scoped one-time proof for each product mutation.
  const proofDigest = digest(randomBytes(32).toString('base64url'));
  const issued = await issuer.query(
    "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) " +
    "SELECT user_id,$2,'product.catalog',now()+interval '5 minutes' " +
    "FROM mahgold_private.auth_sessions WHERE token_digest=$1 RETURNING id",
    [sessionDigest, proofDigest]
  );
  if (issued.rowCount !== 1) throw new Error('deadlock test could not issue product Step-up proof');
  return c.query(
    'SELECT mahgold_private.admin_save_product($1,$2,$3::uuid,$4::jsonb) AS data',
    [sessionDigest, proofDigest, productId, JSON.stringify(payload)]
  );
}

async function ingest(c, price, observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
    [String(price), observedAt, observedAt]
  );
}

async function assertFinalPrice(observer, productId, expectedQuotePrice) {
  const result = await observer.query(
    `SELECT p.category,p.pricing_mode,p.markup_percent,p.vat_percent,
            p.weight_grams,p.karat,p.labor_mode,p.labor_value,
            p.seller_profit_percent,p.commission_percent,p.price_toman,
            q.price_toman AS quote_price,q.source,q.is_live,q.observed_at
       FROM public.products p
       JOIN public.market_quotes q ON q.symbol='gold_18k'
      WHERE p.id=$1`,
    [productId]
  );
  if (result.rowCount !== 1) throw new Error('final product/quote row missing');
  const row = result.rows[0];
  if (Number(row.quote_price) !== Number(expectedQuotePrice) || row.source !== 'talasanj' || row.is_live !== true) {
    throw new Error('final market quote does not match the accepted ingest');
  }
  const expected = calculateAutoPrice(row, {
    symbol: 'gold_18k', price_toman: String(row.quote_price), source: row.source,
    is_live: row.is_live, observed_at: row.observed_at
  }, { now: Date.now() });
  if (!expected.ok) throw new Error('reference pricing calculation failed: ' + JSON.stringify(expected));
  if (BigInt(row.price_toman) !== BigInt(expected.price_toman)) {
    throw new Error('final product price differs from current quote: SQL=' + row.price_toman + ' JS=' + expected.price_toman);
  }
}

async function main() {
  const suffix = randomUUID().slice(0, 8);
  const observer = client('mahgold-deadlock-observer-' + suffix);
  const adminA = client('mahgold-deadlock-admin-A');
  const ingestA = client('mahgold-deadlock-ingest-A');
  const adminB = client('mahgold-deadlock-admin-B');
  const ingestB = client('mahgold-deadlock-ingest-B');
  const all = [observer, adminA, ingestA, adminB, ingestB];
  await Promise.all(all.map(c => c.connect()));

  const adminId = randomUUID();
  let createdProductId = null;
  const rawSession = randomBytes(32).toString('base64url');
  const sessionDigest = digest(rawSession);
  let quoteId = null;
  let originalStoreSettings = null;
  let created = false;
  let gateALocked = false;
  let gateBLocked = false;
  let pending = [];

  try {
    await observer.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')", [adminId, adminId + '@deadlock.test']);
    await observer.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await observer.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'c'.repeat(64)]
    );

    const settings = await observer.query(
      'SELECT price_provider_status,updated_at FROM public.store_settings WHERE id=1'
    );
    originalStoreSettings = settings.rowCount ? settings.rows[0] : null;

    const seedQuote = await observer.query(
      "INSERT INTO public.market_quotes(symbol,title,price_toman,source,observed_at,is_live) VALUES('gold_18k','CI gold 18k',100000,'talasanj',now()-interval '10 seconds',true) RETURNING id",
    );
    quoteId = seedQuote.rows[0].id;
    await observer.query(
      `INSERT INTO mahgold_private.market_quote_history(quote_id,symbol,price_toman,source,observed_at,observation_fingerprint)
       SELECT id,symbol,price_toman,source,observed_at,$2 FROM public.market_quotes WHERE id=$1`,
      [quoteId, digest('deadlock-seed-' + suffix)]
    );

    await adminA.query('SET ROLE mahgoldi_mahgold_api');
    const createdProduct = await save(adminA, observer, sessionDigest, null, autoPayload());
    if (!createdProduct.rows[0].data.product_id) throw new Error('failed to create auto-priced test product');
    createdProductId = createdProduct.rows[0].data.product_id;
    created = true;
    await adminA.query('RESET ROLE');
    await Promise.all([
      adminA.query('SET ROLE mahgoldi_mahgold_api'),
      adminB.query('SET ROLE mahgoldi_mahgold_api'),
      ingestA.query('SET ROLE mahgoldi_mahgold_api'),
      ingestB.query('SET ROLE mahgoldi_mahgold_api')
    ]);

    // Barriers are installed only in the disposable CI database.
    await observer.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_deadlock_barrier()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF current_setting('application_name',true)='mahgold-deadlock-ingest-A'
           AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='market_quotes' THEN
          PERFORM pg_advisory_xact_lock(876543,11);
        ELSIF current_setting('application_name',true)='mahgold-deadlock-admin-B'
           AND TG_TABLE_SCHEMA='public' AND TG_TABLE_NAME='products' THEN
          PERFORM pg_advisory_xact_lock(876543,12);
        END IF;
        RETURN NEW;
      END $$;
      CREATE TRIGGER mahgold_test_quote_barrier
        BEFORE UPDATE OF price_toman ON public.market_quotes
        FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_deadlock_barrier();
      CREATE TRIGGER mahgold_test_product_barrier
        BEFORE UPDATE OF price_toman ON public.products
        FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_deadlock_barrier();
    `);

    // Scenario A: ingest has acquired the provider lock and quote row, then pauses
    // inside its quote UPDATE. Auto-save must wait before it can lock the product.
    await observer.query('SELECT pg_advisory_lock($1::integer,$2::integer)', [quoteGate, gateA]);
    gateALocked = true;
    const tA = await observer.query("SELECT clock_timestamp()+interval '2 seconds' AS t");
    pending.push(ingest(ingestA, 101000, tA.rows[0].t));
    const ingestAPromise = pending[pending.length - 1];
    await waitForGateWait(observer, 'mahgold-deadlock-ingest-A', 'scenario A ingest quote trigger');

    const adminAPromise = save(adminA, observer, sessionDigest, createdProductId,
      autoPayload({ description: 'non-pricing edit serialized behind quote ingest' }));
    pending.push(adminAPromise);
    await waitForAdvisoryWait(observer, 'mahgold-deadlock-admin-A', 'scenario A admin save');
    await unlockGate(observer, gateA);
    gateALocked = false;
    const [ingestAResult, adminAResult] = await Promise.all([ingestAPromise, adminAPromise]);
    if (ingestAResult.rows[0].data.duplicate !== false) throw new Error('scenario A ingest was not accepted');
    if (Number(adminAResult.rows[0].data.price_toman) !== 146522) {
      throw new Error('scenario A non-pricing save changed the existing product price');
    }
    await assertFinalPrice(observer, createdProductId, '101000');

    // Scenario B: auto-save has acquired the provider lock and product row, then pauses
    // inside its product UPDATE. Ingest must wait before it can acquire the quote row.
    await observer.query('SELECT pg_advisory_lock($1::integer,$2::integer)', [quoteGate, gateB]);
    gateBLocked = true;
    const adminBPromise = save(adminB, observer, sessionDigest, createdProductId, autoPayload({ weight_grams: 1.5 }));
    pending.push(adminBPromise);
    await waitForGateWait(observer, 'mahgold-deadlock-admin-B', 'scenario B admin product trigger');

    const tB = await observer.query("SELECT clock_timestamp()+interval '2 seconds' AS t");
    const ingestBPromise = ingest(ingestB, 102000, tB.rows[0].t);
    pending.push(ingestBPromise);
    await waitForAdvisoryWait(observer, 'mahgold-deadlock-ingest-B', 'scenario B quote ingest');
    await unlockGate(observer, gateB);
    gateBLocked = false;
    const [adminBResult, ingestBResult] = await Promise.all([adminBPromise, ingestBPromise]);
    if (ingestBResult.rows[0].data.duplicate !== false) throw new Error('scenario B ingest was not accepted');
    if (Number(adminBResult.rows[0].data.price_toman) !== 175826) {
      throw new Error('scenario B admin recalculation mismatch: ' + adminBResult.rows[0].data.price_toman);
    }
    await assertFinalPrice(observer, createdProductId, '102000');

    const audit = await observer.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_audit WHERE product_id=$1', [createdProductId]
    );
    const provenance = await observer.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_price_provenance WHERE product_id=$1', [createdProductId]
    );
    const adminPriceHistory = await observer.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_price_history WHERE product_id=$1', [createdProductId]
    );
    const batches = await observer.query(
      'SELECT count(*)::int AS n FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE quote_id=$1)',
      [quoteId]
    );
    if (audit.rows[0].n !== 3) throw new Error('admin audit count mismatch: ' + audit.rows[0].n);
    if (adminPriceHistory.rows[0].n !== 2) throw new Error('admin price history count mismatch: ' + adminPriceHistory.rows[0].n);
    if (provenance.rows[0].n < 2) throw new Error('ingest repricing provenance missing');
    if (batches.rows[0].n !== 2) throw new Error('quote pricing batch audit count mismatch: ' + batches.rows[0].n);

    console.log('PASS: both admin-save/Talasanj-ingest lock-order races completed without deadlock; final quote, price, audit and provenance verified');
  } finally {
    if (gateALocked) await unlockGate(observer, gateA).catch(() => {});
    if (gateBLocked) await unlockGate(observer, gateB).catch(() => {});
    await Promise.allSettled(pending);
    await observer.query('DROP TRIGGER IF EXISTS mahgold_test_quote_barrier ON public.market_quotes').catch(() => {});
    await observer.query('DROP TRIGGER IF EXISTS mahgold_test_product_barrier ON public.products').catch(() => {});
    await observer.query('DROP FUNCTION IF EXISTS mahgold_private.test_deadlock_barrier()').catch(() => {});
    if (created && createdProductId) {
      await observer.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1', [createdProductId]).catch(() => {});
      await observer.query('DELETE FROM mahgold_private.product_admin_price_history WHERE product_id=$1', [createdProductId]).catch(() => {});
      await observer.query('DELETE FROM mahgold_private.product_admin_audit WHERE product_id=$1', [createdProductId]).catch(() => {});
      await observer.query('DELETE FROM public.products WHERE id=$1', [createdProductId]).catch(() => {});
    }
    if (quoteId) {
      await observer.query('DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE quote_id=$1)', [quoteId]).catch(() => {});
      await observer.query('DELETE FROM mahgold_private.market_quote_history WHERE quote_id=$1', [quoteId]).catch(() => {});
      await observer.query('DELETE FROM public.market_quotes WHERE id=$1', [quoteId]).catch(() => {});
    }
    if (originalStoreSettings) {
      await observer.query(
        'UPDATE public.store_settings SET price_provider_status=$1,updated_at=$2 WHERE id=1',
        [originalStoreSettings.price_provider_status, originalStoreSettings.updated_at]
      ).catch(() => {});
    } else {
      await observer.query('DELETE FROM public.store_settings WHERE id=1').catch(() => {});
    }
    await observer.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await observer.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await observer.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await observer.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await Promise.all(all.map(c => c.end().catch(() => {})));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
