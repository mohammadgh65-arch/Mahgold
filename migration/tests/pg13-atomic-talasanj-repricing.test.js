'use strict';

const { Client } = require('../api-v2/node_modules/pg');

function db() {
  return new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'mahgold_ci',
    password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
    database: process.env.PGDATABASE || 'mahgold_ci'
  });
}

const ids = {
  autoA: '00000000-0000-4000-8000-000000000101',
  autoB: '00000000-0000-4000-8000-000000000102',
  unsupported: '00000000-0000-4000-8000-000000000103',
  manual: '00000000-0000-4000-8000-000000000104',
  highRange: '00000000-0000-4000-8000-000000000105',
  failA: '00000000-0000-4000-8000-000000000201',
  failB: '00000000-0000-4000-8000-000000000202'
};

const historicalCategoryIds = ["00000000-0000-4000-8000-000000000301","00000000-0000-4000-8000-000000000302","00000000-0000-4000-8000-000000000303","00000000-0000-4000-8000-000000000304","00000000-0000-4000-8000-000000000305","00000000-0000-4000-8000-000000000306","00000000-0000-4000-8000-000000000307","00000000-0000-4000-8000-000000000308","00000000-0000-4000-8000-000000000309","00000000-0000-4000-8000-000000000310","00000000-0000-4000-8000-000000000311"];

async function ingest(c, price, observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
    [String(price), observedAt, observedAt]
  );
}

async function expectFailure(promise, message) {
  let failed = false;
  try { await promise; } catch (error) {
    failed = true;
    if (!['22023','22003'].includes(error.code) && error.message !== message && !error.message.includes(message)) {
      throw error;
    }
  }
  if (!failed) throw new Error('expected failure did not occur: ' + message);
}

async function scalar(c, sql, params = []) {
  const r = await c.query(sql, params);
  return r.rows[0].value;
}

async function main() {
  const c = db();
  await c.connect();
  const nowResult = await c.query('SELECT transaction_timestamp() AS t');
  const base = new Date(nowResult.rows[0].t).getTime();
  const at = seconds => new Date(base - seconds * 1000).toISOString();

  try {
    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES
      ($1,'synthetic-auto-active','انگشتر',2.000,18,100000,'auto',0,true,'percent',8,7,1,10),
      ($2,'synthetic-auto-inactive','گردنبند',1.500,18,100000,'auto',0,false,'per_gram',12000,5,0.5,10),
      ($3,'synthetic-unsupported-category','طلای آب‌شده',3.000,18,100000,'auto',0,true,'percent',8,7,1,10),
      ($4,'synthetic-manual','دستبند',2.000,18,100000,'manual',0,true,'percent',8,7,1,10)
    `, [ids.autoA, ids.autoB, ids.unsupported, ids.manual]);

    // Fixture all eleven historical repricing categories. These are private
    // pricing inputs, not a storefront/admin category allow-list.
    await c.query(
      `INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      )
      SELECT fixture.id, 'historical-repricing-' || fixture.n,
        fixture.category, 1.000, 18, 100000, 'auto', 0, true,
        'fixed', 0, 0, 0, 10
      FROM unnest($1::uuid[], $2::text[]) WITH ORDINALITY
        AS fixture(id,category,n)`,
      [historicalCategoryIds, ["طلای زینتی","انگشتر","گردنبند","دستبند","النگو","گوشواره","آویز و پلاک","زنجیر","پابند","سرویس طلا","سایر زیورآلات"]]
    );

    const first = (await ingest(c, '26000000.00', at(30))).rows[0].data;
    if (first.duplicate !== false || first.eligible_products !== 13 || first.repriced_products !== 13) {
      throw new Error('initial accepted quote did not reprice both baseline products and all eleven historical categories');
    }
    const historicalRows = await c.query(
      'SELECT category,price_toman FROM public.products WHERE id=ANY($1::uuid[]) ORDER BY id',
      [historicalCategoryIds]
    );
    if (historicalRows.rowCount !== 11 || historicalRows.rows.some(r => Number(r.price_toman) <= 100000)) {
      throw new Error('one or more historical internal categories were omitted from atomic repricing');
    }
    const historicalProvenance = await scalar(
      c,
      'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE quote_history_id=$1 AND product_id=ANY($2::uuid[])',
      [first.history_id, historicalCategoryIds]
    );
    if (historicalProvenance !== 11) throw new Error('historical category repricing lacks per-product provenance');
    const initial = await c.query(
      'SELECT id,price_toman,updated_at FROM public.products WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[ids.autoA, ids.autoB]]
    );
    if (initial.rowCount !== 2 || initial.rows.some(r => Number(r.price_toman) <= 100000)) {
      throw new Error('eligible synthetic products were not repriced');
    }
    const unchangedRows = await c.query(
      'SELECT id,price_toman FROM public.products WHERE id = ANY($1::uuid[])',
      [[ids.unsupported, ids.manual]]
    );
    if (unchangedRows.rows.some(r => Number(r.price_toman) !== 100000)) {
      throw new Error('unsupported-category or manual product was modified');
    }
    const provenanceInitial = await scalar(
      c,
      'SELECT count(*)::int AS value FROM mahgold_private.product_price_provenance WHERE quote_history_id=$1',
      [first.history_id]
    );
    if (provenanceInitial !== 13) throw new Error('changed baseline and historical-category products lack per-product provenance');

    // A newer quote at the same rate is evaluated, but does not touch product rows.
    const beforeNoop = await c.query(
      'SELECT id,price_toman,updated_at FROM public.products WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[ids.autoA, ids.autoB]]
    );
    const sameRate = (await ingest(c, '26000000.00', at(20))).rows[0].data;
    const afterNoop = await c.query(
      'SELECT id,price_toman,updated_at FROM public.products WHERE id = ANY($1::uuid[]) ORDER BY id',
      [[ids.autoA, ids.autoB]]
    );
    if (sameRate.repriced_products !== 0 ||
        beforeNoop.rows.some((r, i) => r.updated_at.getTime() !== afterNoop.rows[i].updated_at.getTime())) {
      throw new Error('unchanged calculated price modified product row or updated_at');
    }

    // Exact replay returns duplicate and does not add history, audit, or provenance.
    const historyBeforeReplay = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history');
    const batchesBeforeReplay = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit');
    const replay = (await ingest(c, '26000000.00', at(20))).rows[0].data;
    if (replay.duplicate !== true ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeReplay ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit') !== batchesBeforeReplay) {
      throw new Error('exact replay repeated quote/pricing audit side effects');
    }

    // Invalid eligible product configuration must roll back quote and history.
    await c.query('UPDATE public.products SET markup_percent=1 WHERE id=$1', [ids.autoA]);
    const quoteBeforeInvalid = await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeInvalid = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history');
    await expectFailure(ingest(c, '27000000.00', at(15)), 'invalid_auto_product_pricing_configuration');
    if (await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== quoteBeforeInvalid ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeInvalid) {
      throw new Error('invalid product configuration did not roll back quote and history');
    }
    await c.query('UPDATE public.products SET markup_percent=0 WHERE id=$1', [ids.autoA]);

    const quoteBeforeInvalidRange = await scalar(
      c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    const historyBeforeInvalidRange = await scalar(
      c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history'
    );
    await expectFailure(ingest(c, '26000000.50', at(14)), 'invalid_or_stale_talasanj_quote');
    await expectFailure(ingest(c, '9007199254740992.00', at(14)), 'invalid_or_stale_talasanj_quote');
    if (await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== quoteBeforeInvalidRange ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeInvalidRange) {
      throw new Error('provider quote above JavaScript safe integer changed quote or history');
    }

    // The SQL path must enforce the same safe-integer ceiling as the JavaScript API.
    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES
      ($1,'synthetic-safe-integer-ceiling','انگشتر',1000.000,24.00,100000,
       'auto',0,true,'fixed',0,0,0,10)
    `, [ids.highRange]);
    const quoteBeforeRange = await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeRange = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history');
    const productBeforeRange = await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.autoA]);
    await expectFailure(ingest(c, '9007199254740991.00', at(14)), 'calculated_price_out_of_range');
    if (await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== quoteBeforeRange ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeRange ||
        await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.autoA]) !== productBeforeRange) {
      throw new Error('safe-integer overflow did not roll back quote, history, and earlier product writes');
    }

    // Injected audit failure must roll back quote, history, and prior product updates.
    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_fail_quote_batch_audit()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'injected_batch_audit_failure'; END;
      $$;
      CREATE TRIGGER test_fail_quote_batch_audit
      BEFORE INSERT ON mahgold_private.quote_pricing_batch_audit
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_fail_quote_batch_audit();
    `);
    const productBeforeAuditFail = await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.autoA]);
    const quoteBeforeAuditFail = await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeAuditFail = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history');
    let auditFailed = false;
    try { await ingest(c, '28000000.00', at(14)); }
    catch (error) { auditFailed = error.message.includes('injected_batch_audit_failure'); }
    if (!auditFailed) throw new Error('audit failure injection did not fire');
    if (await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.autoA]) !== productBeforeAuditFail ||
        await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== quoteBeforeAuditFail ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeAuditFail) {
      throw new Error('audit failure did not roll back product, quote, and history changes');
    }
    await c.query('DROP TRIGGER test_fail_quote_batch_audit ON mahgold_private.quote_pricing_batch_audit');
    await c.query('DROP FUNCTION mahgold_private.test_fail_quote_batch_audit()');

    // Inject failure on the later UUID-ordered product: earlier product and quote must roll back too.
    await c.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES
      ($1,'synthetic-fail-first','انگشتر',1,18,100000,'auto',0,true,'percent',5,5,0,10),
      ($2,'synthetic-fail-later','انگشتر',1,18,100000,'auto',0,true,'percent',5,5,0,10)
    `, [ids.failA, ids.failB]);
    await c.query(`
      CREATE OR REPLACE FUNCTION mahgold_private.test_fail_later_product_update()
      RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD.id='00000000-0000-4000-8000-000000000202'::uuid THEN
          RAISE EXCEPTION 'injected_later_product_update_failure';
        END IF;
        RETURN NEW;
      END;
      $$;
      CREATE TRIGGER test_fail_later_product_update
      BEFORE UPDATE OF price_toman ON public.products
      FOR EACH ROW EXECUTE FUNCTION mahgold_private.test_fail_later_product_update();
    `);
    const firstFailPrice = await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.failA]);
    const quoteBeforeProductFail = await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'");
    const historyBeforeProductFail = await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history');
    let productFailed = false;
    try { await ingest(c, '29000000.00', at(13)); }
    catch (error) { productFailed = error.message.includes('injected_later_product_update_failure'); }
    if (!productFailed) throw new Error('later product failure injection did not fire');
    if (await scalar(c, 'SELECT price_toman::text AS value FROM public.products WHERE id=$1', [ids.failA]) !== firstFailPrice ||
        await scalar(c, "SELECT price_toman::text AS value FROM public.market_quotes WHERE symbol='gold_18k'") !== quoteBeforeProductFail ||
        await scalar(c, 'SELECT count(*)::int AS value FROM mahgold_private.market_quote_history') !== historyBeforeProductFail) {
      throw new Error('later product failure did not roll back earlier product, quote, and history changes');
    }
    await c.query('DROP TRIGGER test_fail_later_product_update ON public.products');
    await c.query('DROP FUNCTION mahgold_private.test_fail_later_product_update()');

    console.log('PASS: Stage 43C atomic quote + all eligible auto-product repricing, inactive inclusion, all eleven historical categories remain repriced internally, category/manual exclusion, provenance, no-op writes, replay idempotency, invalid-config rollback, audit-failure rollback and later-product-failure rollback');
  } finally {
    await c.query('DROP TRIGGER IF EXISTS test_fail_quote_batch_audit ON mahgold_private.quote_pricing_batch_audit').catch(() => {});
    await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_fail_quote_batch_audit()').catch(() => {});
    await c.query('DROP TRIGGER IF EXISTS test_fail_later_product_update ON public.products').catch(() => {});
    await c.query('DROP FUNCTION IF EXISTS mahgold_private.test_fail_later_product_update()').catch(() => {});
    await c.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id = ANY($1::uuid[])', [[...Object.values(ids), ...historicalCategoryIds]]).catch(() => {});
    await c.query('DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE symbol=\'gold_18k\')').catch(() => {});
    await c.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await c.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await c.query('DELETE FROM public.products WHERE id = ANY($1::uuid[])', [[...Object.values(ids), ...historicalCategoryIds]]).catch(() => {});
    await c.query('DELETE FROM public.store_settings WHERE id=1').catch(() => {});
    await c.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
