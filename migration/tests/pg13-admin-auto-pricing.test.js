'use strict';

// Stage 45 integration regression: automatic admin pricing, quote freshness,
// atomic price history, non-pricing edits and inventory-ledger preservation.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });
const sha = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

async function expectCode(promise, code, label) {
  let caught = false;
  try { await promise; }
  catch (error) { caught = error.code === code; if (!caught) throw error; }
  if (!caught) throw new Error(label + ' did not fail with ' + code);
}
async function save(client, sessionDigest, productId, payload) {
  // Stage 45 consumes a fresh, scoped, one-time Step-up proof for every
  // product mutation. Create the proof as the migration/test owner, then
  // execute the function under the restricted API role.
  const rawProof = token();
  const proofDigest = sha(rawProof);
  await client.query('RESET ROLE');
  const proof = await client.query(
    "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,expires_at) " +
    "SELECT user_id,$2,'product.catalog',now()+interval '5 minutes' " +
    "FROM mahgold_private.auth_sessions WHERE token_digest=$1 RETURNING id",
    [sessionDigest, proofDigest]
  );
  if (proof.rowCount !== 1) throw new Error('test step-up proof could not be issued');
  await client.query('SET ROLE mahgoldi_mahgold_api');
  return client.query(
    'SELECT mahgold_private.admin_save_product($1,$2,$3::uuid,$4::jsonb) AS data',
    [sessionDigest, proofDigest, productId, JSON.stringify(payload)]
  );
}
function autoPayload(overrides = {}) {
  return {
    name: 'Stage 45 auto ring',
    category: 'انگشتر',
    description: 'isolated PostgreSQL fixture',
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

async function main() {
  const c = db();
  await c.connect();
  const adminId = randomUUID();
  const productId = null;
  const rawSession = token();
  const sessionDigest = sha(rawSession);
  let createdProductId = null;
  let quoteId = null;
  let quoteHistoryIds = [];
  try {
    await c.query(
      "INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",
      [adminId, adminId + '@stage45.test']
    );
    await c.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await c.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) " +
      "VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'b'.repeat(64)]
    );

    const quote = await c.query(
      "INSERT INTO public.market_quotes(symbol,title,price_toman,source,observed_at,is_live) " +
      "VALUES('gold_18k','CI gold 18k',100000,'talasanj',now(),true) RETURNING id,observed_at",
    );
    quoteId = quote.rows[0].id;
    const fingerprint = sha('stage45-first-quote-' + randomUUID());
    const history = await c.query(
      "INSERT INTO mahgold_private.market_quote_history(" +
      "quote_id,symbol,price_toman,source,observed_at,observation_fingerprint) " +
      "SELECT id,symbol,price_toman,source,observed_at,$2 FROM public.market_quotes WHERE id=$1 RETURNING id",
      [quoteId, fingerprint]
    );
    quoteHistoryIds.push(history.rows[0].id);

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const created = await save(c, sessionDigest, null, autoPayload());
    createdProductId = created.rows[0].data.product_id;
    if (created.rows[0].data.pricing_mode !== 'auto') throw new Error('automatic mode not returned');
    if (Number(created.rows[0].data.price_toman) !== 145071) {
      throw new Error('automatic price formula mismatch: ' + created.rows[0].data.price_toman);
    }
    await c.query('RESET ROLE');

    let row = await c.query(
      "SELECT price_toman::text AS price,pricing_mode,labor_mode,labor_value::text AS labor_value " +
      "FROM public.products WHERE id=$1",
      [createdProductId]
    );
    if (row.rows[0].price !== '145071' || row.rows[0].pricing_mode !== 'auto' ||
        row.rows[0].labor_mode !== 'percent' || row.rows[0].labor_value !== '5.0000') {
      throw new Error('automatic product persisted fields mismatch');
    }
    let historyCount = await c.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_price_history WHERE product_id=$1',
      [createdProductId]
    );
    if (historyCount.rows[0].n !== 1) throw new Error('automatic create did not write exactly one price history row');

    // A description-only edit must succeed with a stale quote and must not reprice.
    await c.query("UPDATE public.market_quotes SET observed_at=now()-interval '6 minutes' WHERE id=$1", [quoteId]);
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const descriptionEdit = await save(c, sessionDigest, createdProductId,
      autoPayload({ description: 'description-only edit with stale market quote' }));
    if (descriptionEdit.rows[0].data.price_toman !== 145071) {
      throw new Error('non-pricing edit unexpectedly changed auto price');
    }

    // A real pricing-input change must fail closed on stale quote and roll back all writes.
    await expectCode(
      save(c, sessionDigest, createdProductId, autoPayload({ weight_grams: 1.5 })),
      '22023', 'pricing-input edit with stale quote'
    );
    await c.query('RESET ROLE');

    row = await c.query(
      'SELECT weight_grams::text AS weight,price_toman::text AS price FROM public.products WHERE id=$1',
      [createdProductId]
    );
    if (row.rows[0].weight !== '1.250' || row.rows[0].price !== '145071') {
      throw new Error('stale-quote failure did not roll back product fields');
    }
    historyCount = await c.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_price_history WHERE product_id=$1',
      [createdProductId]
    );
    if (historyCount.rows[0].n !== 1) throw new Error('stale-quote failure wrote price history');

    // Publish a fresh quote observation, then change weight and verify atomic repricing.
    const freshQuote = await c.query(
      "UPDATE public.market_quotes SET observed_at=now(),price_toman=110000 WHERE id=$1 RETURNING observed_at",
      [quoteId]
    );
    const freshFingerprint = sha('stage45-fresh-quote-' + randomUUID());
    const freshHistory = await c.query(
      "INSERT INTO mahgold_private.market_quote_history(" +
      "quote_id,symbol,price_toman,source,observed_at,observation_fingerprint) " +
      "SELECT id,symbol,price_toman,source,observed_at,$2 FROM public.market_quotes WHERE id=$1 RETURNING id",
      [quoteId, freshFingerprint]
    );
    quoteHistoryIds.push(freshHistory.rows[0].id);

    await c.query('SET ROLE mahgoldi_mahgold_api');
    const repriced = await save(c, sessionDigest, createdProductId, autoPayload({ weight_grams: 1.5 }));
    await expectCode(
      save(c, sessionDigest, createdProductId, autoPayload({ stock: 1 })),
      '55000', 'automatic product stock change must use inventory ledger'
    );
    await c.query('RESET ROLE');
    if (Number(repriced.rows[0].data.price_toman) !== 191494) {
      throw new Error('fresh quote repricing mismatch: ' + repriced.rows[0].data.price_toman);
    }

    row = await c.query(
      'SELECT weight_grams::text AS weight,price_toman::text AS price FROM public.products WHERE id=$1',
      [createdProductId]
    );
    if (row.rows[0].weight !== '1.500' || row.rows[0].price !== '191494') {
      throw new Error('fresh quote product update was not persisted');
    }
    historyCount = await c.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_price_history WHERE product_id=$1',
      [createdProductId]
    );
    if (historyCount.rows[0].n !== 2) throw new Error('repricing did not append exactly one additional price history row');

    // Manual transition still requires an explicit price and keeps the old manual contract.
    const manual = {
      name: 'Stage 45 manual ring', category: 'انگشتر', description: 'manual transition',
      weight_grams: 1.5, karat: 18, price_toman: 200000, stock: 0,
      is_active: true, pricing_mode: 'manual'
    };
    await c.query('SET ROLE mahgoldi_mahgold_api');
    const manualUpdate = await save(c, sessionDigest, createdProductId, manual);
    await c.query('RESET ROLE');
    if (Number(manualUpdate.rows[0].data.price_toman) !== 200000 ||
        manualUpdate.rows[0].data.pricing_mode !== 'manual') {
      throw new Error('manual pricing transition failed');
    }
    historyCount = await c.query(
      "SELECT count(*)::int AS n FROM mahgold_private.product_admin_price_history " +
      "WHERE product_id=$1 AND pricing_mode='manual'",
      [createdProductId]
    );
    if (historyCount.rows[0].n !== 1) throw new Error('manual price change was not audited');

    const audit = await c.query(
      'SELECT count(*)::int AS n FROM mahgold_private.product_admin_audit WHERE product_id=$1',
      [createdProductId]
    );
    if (audit.rows[0].n !== 4) throw new Error('admin product audit did not record every successful mutation');

    console.log('PASS: Stage 45 auto pricing, exact quote provenance, stale quote rollback, non-pricing edit isolation, manual transition and inventory ledger guard');
  } finally {
    await c.query('RESET ROLE').catch(() => {});
    if (createdProductId) {
      await c.query('DELETE FROM mahgold_private.product_admin_price_history WHERE product_id=$1', [createdProductId]).catch(() => {});
      await c.query('DELETE FROM mahgold_private.product_admin_audit WHERE product_id=$1', [createdProductId]).catch(() => {});
      await c.query('DELETE FROM public.products WHERE id=$1', [createdProductId]).catch(() => {});
    }
    if (quoteId) {
      await c.query('DELETE FROM mahgold_private.market_quote_history WHERE quote_id=$1', [quoteId]).catch(() => {});
      await c.query('DELETE FROM public.market_quotes WHERE id=$1', [quoteId]).catch(() => {});
    }
    await c.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await c.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await c.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await c.end();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
