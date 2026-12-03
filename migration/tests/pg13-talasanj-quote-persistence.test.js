'use strict';

// Stage 43A PostgreSQL 13 integration: Talasanj quote upsert/history atomicity.
const { Client } = require('../api-v2/node_modules/pg');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });

async function expectCode(promise, code, label) {
  let caught = false;
  try { await promise; }
  catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}
async function ingest(c, price, observedAt, providerUpdatedAt = observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
    [price, observedAt, providerUpdatedAt]
  );
}

async function main() {
  const c = db();
  await c.connect();
  const now = await c.query('SELECT now() AS t');
  const firstAt = new Date(new Date(now.rows[0].t).getTime() - 30000).toISOString();
  const secondAt = new Date(new Date(now.rows[0].t).getTime() - 10000).toISOString();
  try {
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const first = await ingest(c, '26217739', firstAt);
    const quoteId = first.rows[0].data.quote_id;
    const second = await ingest(c, '26218888', secondAt);
    await c.query('RESET ROLE');

    if (second.rows[0].data.quote_id !== quoteId) throw new Error('quote upsert created a second current quote row');
    const current = await c.query(
      "SELECT symbol,price_toman,source,is_live,observed_at FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if (current.rowCount !== 1 || current.rows[0].price_toman !== '26218888.00' ||
        current.rows[0].source !== 'talasanj' || current.rows[0].is_live !== true) {
      throw new Error('current quote state mismatch after atomic upsert');
    }
    const history = await c.query(
      "SELECT count(*)::int AS count FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'"
    );
    if (history.rows[0].count !== 2) throw new Error('quote history did not append both successful observations');
    const settings = await c.query('SELECT price_provider_status FROM public.store_settings WHERE id=1');
    if (settings.rowCount !== 1 || settings.rows[0].price_provider_status !== 'connected') {
      throw new Error('provider status was not updated');
    }

    await expectCode(ingest(c, '26210000', firstAt), '22023', 'out-of-order quote');
    await expectCode(ingest(c, '26210000', new Date(Date.now() - 6 * 60 * 1000).toISOString()),
      '22023', 'stale quote');
    await expectCode(ingest(c, '26210000.001', secondAt), '22023', 'unsupported quote precision');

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

    console.log('PASS: Stage 43A Talasanj quote upsert/history atomicity, monotonic timestamp, freshness/precision validation, provider status and least-privilege API function');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.store_settings WHERE id=1").catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
