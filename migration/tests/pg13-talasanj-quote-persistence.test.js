'use strict';

// Stage 43B PostgreSQL 13 integration: observation fingerprint, replay, conflict and concurrency.
const { Client } = require('../api-v2/node_modules/pg');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });

async function expectCode(promise, code, label, message) {
  let caught = false;
  try { await promise; }
  catch (error) {
    caught = error.code === code && (!message || error.message.includes(message));
    if (!caught) throw error;
  }
  if (!caught) throw new Error(label + ' did not fail with ' + code + (message ? ' / ' + message : ''));
}
async function ingest(c, price, observedAt, providerUpdatedAt = observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
    [price, observedAt, providerUpdatedAt]
  );
}
async function historyCount(observer) {
  const r = await observer.query("SELECT count(*)::int AS count FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'");
  return r.rows[0].count;
}

async function main() {
  const c = db();
  const concurrent = db();
  const observer = db();
  await c.connect();
  await concurrent.connect();
  await observer.connect();
  const now = await c.query('SELECT now() AS t');
  const base = new Date(now.rows[0].t).getTime();
  const firstAt = new Date(base - 30000).toISOString();
  const secondAt = new Date(base - 20000).toISOString();
  const thirdAt = new Date(base - 10000).toISOString();
  try {
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const first = await ingest(c, '26217739', firstAt);
    const quoteId = first.rows[0].data.quote_id;
    if (first.rows[0].data.duplicate !== false) throw new Error('first observation incorrectly marked duplicate');
    const second = await ingest(c, '26218888', secondAt);
    if (second.rows[0].data.quote_id !== quoteId || second.rows[0].data.duplicate !== false) {
      throw new Error('newer observation did not update the existing current quote');
    }

    // Simulate legacy history from the Stage database: the same accepted
    // observation was persisted twice before fingerprint migration existed.
    // Keep both IDs; later audit rows may reference either one.
    await observer.query(`
      INSERT INTO mahgold_private.market_quote_history(
        quote_id,symbol,price_toman,source,observed_at,provider_updated_at,observation_fingerprint
      )
      SELECT quote_id,symbol,price_toman,source,observed_at,provider_updated_at,observation_fingerprint
      FROM mahgold_private.market_quote_history WHERE id=$1
    `,[second.rows[0].data.history_id]);

    // Exact replay is idempotent even when legacy duplicate rows already exist.
    // The ingest function returns the earliest canonical row and appends nothing.
    const beforeReplay = await historyCount(observer);
    const replay = await ingest(c, '26218888', secondAt);
    if (replay.rows[0].data.duplicate !== true || replay.rows[0].data.history_id !== second.rows[0].data.history_id) {
      throw new Error('exact replay did not return the original observation result');
    }
    if (await historyCount(observer) !== beforeReplay) throw new Error('exact replay appended duplicate history');

    // Equal timestamp + same price is a no-op, even when provider_updated_at differs.
    const sameTimestamp = await ingest(c, '26218888', secondAt, new Date(base - 19000).toISOString());
    if (sameTimestamp.rows[0].data.duplicate !== true || await historyCount(observer) !== beforeReplay) {
      throw new Error('equal timestamp/equal price was not a no-op');
    }

    // Equal timestamp + different price is a conflict, not a last-write-wins update.
    await expectCode(
      ingest(c, '26219999', secondAt),
      '22023',
      'equal timestamp conflicting price',
      'conflicting_talasanj_observation_at_same_timestamp'
    );
    if (await historyCount(observer) !== beforeReplay) throw new Error('conflicting observation changed history');

    await expectCode(ingest(c, '26210000', firstAt), '22023', 'out-of-order quote', 'out_of_order_talasanj_quote');
    await expectCode(
      ingest(c, '26210000', new Date(base - 6 * 60 * 1000).toISOString()),
      '22023', 'stale quote'
    );
    await expectCode(ingest(c, '26210000.001', secondAt), '22023', 'unsupported quote precision');

    // Two concurrent deliveries of the same new observation must create one history row.
    await concurrent.query('SET ROLE mahgoldi_mahgold_api');
    const beforeConcurrent = await historyCount(observer);
    const results = await Promise.all([
      ingest(c, '26219900', thirdAt),
      ingest(concurrent, '26219900', thirdAt)
    ]);
    const duplicateFlags = results.map(r => r.rows[0].data.duplicate).sort();
    if (duplicateFlags[0] !== false || duplicateFlags[1] !== true) {
      throw new Error('concurrent duplicate deliveries did not converge to one accepted observation');
    }
    if (await historyCount(observer) !== beforeConcurrent + 1) {
      throw new Error('concurrent duplicate deliveries appended more than one history row');
    }

    await c.query('RESET ROLE');
    await concurrent.query('RESET ROLE');
    const current = await observer.query(
      "SELECT symbol,price_toman,source,is_live,observed_at FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if (current.rowCount !== 1 || current.rows[0].price_toman !== '26219900.00' ||
        current.rows[0].source !== 'talasanj' || current.rows[0].is_live !== true) {
      throw new Error('current quote state mismatch after concurrent idempotent upsert');
    }
    if (await historyCount(observer) !== 4) throw new Error('legacy duplicate history row was not retained alongside three distinct accepted observations');

    // Provider sync cannot silently take over a manual quote.
    await observer.query("UPDATE public.market_quotes SET source='manual',is_live=false WHERE symbol='gold_18k'");
    await expectCode(
      ingest(c, '26220000', new Date(base - 5000).toISOString()),
      '22023',
      'manual quote handoff',
      'quote_source_handoff_requires_authorized_operation'
    );
    const manualState = await observer.query(
      "SELECT source,is_live,price_toman FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if (manualState.rowCount !== 1 || manualState.rows[0].source !== 'manual' ||
        manualState.rows[0].is_live !== false || manualState.rows[0].price_toman !== '26219900.00') {
      throw new Error('provider sync modified a manual quote');
    }
    if (await historyCount(observer) !== 4) throw new Error('rejected manual handoff changed quote history');

    const settings = await observer.query('SELECT price_provider_status FROM public.store_settings WHERE id=1');
    if (settings.rowCount !== 1 || settings.rows[0].price_provider_status !== 'connected') {
      throw new Error('provider status was not updated');
    }

    await c.query('SET ROLE mahgoldi_mahgold_api');
    let directWriteDenied = false;
    try { await c.query("UPDATE public.market_quotes SET price_toman=1 WHERE symbol='gold_18k'"); }
    catch (error) { directWriteDenied = error.code === '42501'; }
    if (!directWriteDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct market quote UPDATE');
    let historyDenied = false;
    try { await c.query("SELECT * FROM mahgold_private.market_quote_history"); }
    catch (error) { historyDenied = error.code === '42501'; }
    if (!historyDenied) throw new Error('mahgoldi_mahgold_api unexpectedly has direct quote history SELECT');
    await c.query('RESET ROLE');

    console.log('PASS: Stage 43B Talasanj legacy duplicate preservation, exact replay idempotency, equal-time conflict, stale/order checks, concurrent duplicate serialization and least-privilege API function');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await concurrent.query('RESET ROLE').catch(() => {});
    // Remove dependent pricing audit/provenance rows before quote history.
    // The pricing migration adds RESTRICT foreign keys; swallowing a failed
    // history delete here would leak a newer quote into the next isolated test.
    await c.query(
      "DELETE FROM mahgold_private.product_price_provenance WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE symbol='gold_18k')"
    ).catch(() => {});
    await c.query(
      "DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE symbol='gold_18k')"
    ).catch(() => {});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.store_settings WHERE id=1").catch(() => {});
    await concurrent.end();
    await observer.end();
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
