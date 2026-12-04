'use strict';

// Stage 43I/43J boundary: provider and MFA-authorized manual writes share one
// advisory lock. Irrespective of lock winner, the explicit manual action wins.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const cfg = {
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER || 'mahgold_ci',
  password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
  database: process.env.PGDATABASE || 'mahgold_ci'
};
const db = () => new Client(cfg);
const sha = value => createHash('sha256').update(value).digest('hex');
const token = () => randomBytes(32).toString('base64url');

async function main() {
  const setup = db(), manual = db(), provider = db();
  await Promise.all([setup.connect(), manual.connect(), provider.connect()]);
  const adminId = randomUUID(), productId = randomUUID();
  const sessionDigest = sha(token()), proofDigest = sha(token());
  let ready = false;
  try {
    const existing = await setup.query("SELECT count(*)::int AS n FROM public.market_quotes WHERE symbol='gold_18k'");
    if (existing.rows[0].n !== 0) throw new Error('manual/provider concurrency test requires clean quote state');

    await setup.query("INSERT INTO public.app_users(id,email,role) VALUES($1,$2,'admin')",
      [adminId, adminId + '@example.test']);
    await setup.query('INSERT INTO public.store_admins(user_id) VALUES($1)', [adminId]);
    await setup.query(
      "INSERT INTO mahgold_private.auth_sessions(user_id,token_digest,csrf_digest,expires_at) VALUES($1,$2,$3,now()+interval '1 hour')",
      [adminId, sessionDigest, 'c'.repeat(64)]
    );
    await setup.query(
      "INSERT INTO mahgold_private.admin_step_up(user_id,proof_digest,action_scope,verified_at,expires_at) " +
      "VALUES($1,$2,'market_quotes.write',now(),now()+interval '2 minutes')",
      [adminId, proofDigest]
    );
    await setup.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES($1,'stage43i-provider-manual-race','انگشتر',1.000,18.00,1000,
        'auto',0,true,'fixed',0,0,0,10)
    `, [productId]);

    const initialAt = new Date(Date.now() - 30000).toISOString();
    await setup.query('SET ROLE mahgoldi_mahgold_api');
    await setup.query(
      'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz)',
      ['5000000', initialAt]
    );
    await setup.query('RESET ROLE');

    await Promise.all([manual.query('SET ROLE mahgoldi_mahgold_api'), provider.query('SET ROLE mahgoldi_mahgold_api')]);
    ready = true;
    const providerAt = new Date().toISOString();
    const manualWrite = manual.query(
      'SELECT mahgold_private.admin_set_manual_gold18_quote($1,$2,$3::numeric,$4) AS data',
      [sessionDigest, proofDigest, '5100000', 'concurrent manual override']
    );
    const providerWrite = provider.query(
      'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$2::timestamptz) AS data',
      ['5200000', providerAt]
    ).then(result => ({ accepted: true, result }))
     .catch(error => {
       if (error.code === '22023' && /handoff|manual|out_of_order/i.test(error.message)) return { accepted: false, code: error.code };
       throw error;
     });
    const [manualResult, providerResult] = await Promise.all([manualWrite, providerWrite]);

    if (manualResult.rows[0].data.source !== 'manual' ||
        manualResult.rows[0].data.price_toman !== '5100000' &&
        Number(manualResult.rows[0].data.price_toman) !== 5100000) {
      throw new Error('manual action did not complete successfully after serialization');
    }
    const finalQuote = await setup.query(
      "SELECT source,is_live,price_toman::text AS price FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if (finalQuote.rows[0].source !== 'manual' || finalQuote.rows[0].is_live !== false ||
        finalQuote.rows[0].price !== '5100000.00') {
      throw new Error('manual quote did not remain authoritative after provider/manual race');
    }
    const product = await setup.query('SELECT price_toman::text AS price FROM public.products WHERE id=$1', [productId]);
    if (product.rows[0].price !== '5100000') throw new Error('product price does not match final manual quote');
    const history = await setup.query(
      "SELECT source,count(*)::int AS n FROM mahgold_private.market_quote_history WHERE symbol='gold_18k' GROUP BY source"
    );
    const counts = Object.fromEntries(history.rows.map(row => [row.source,row.n]));
    if (counts.manual !== 1 || ![1,2].includes(counts.talasanj || 0)) {
      throw new Error('unexpected provider/manual history after serialized race: ' + JSON.stringify(counts));
    }
    const audit = await setup.query(
      "SELECT count(*)::int AS n FROM mahgold_private.manual_quote_audit WHERE actor_user_id=$1",
      [adminId]
    );
    if (audit.rows[0].n !== 1) throw new Error('manual actor audit missing after race');
    const consumed = await setup.query(
      'SELECT consumed_at FROM mahgold_private.admin_step_up WHERE proof_digest=$1',
      [proofDigest]
    );
    if (!consumed.rows[0].consumed_at) throw new Error('manual MFA proof was not consumed');
    if (providerResult.accepted && providerResult.result.rows[0].data.source !== 'talasanj') {
      throw new Error('provider accepted result was malformed');
    }
    console.log('PASS: Stage 43I provider/manual two-session race serializes; manual quote wins, product matches, history/audit remain consistent');
  } finally {
    if (ready) {
      await manual.query('RESET ROLE').catch(() => {});
      await provider.query('RESET ROLE').catch(() => {});
    }
    await setup.query('RESET ROLE').catch(() => {});
    await setup.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1', [productId]).catch(() => {});
    await setup.query("DELETE FROM mahgold_private.manual_quote_audit WHERE quote_id IN (SELECT id FROM public.market_quotes WHERE symbol='gold_18k')").catch(() => {});
    await setup.query("DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE symbol='gold_18k'").catch(() => {});
    await setup.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(() => {});
    await setup.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(() => {});
    await setup.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(() => {});
    await setup.query('DELETE FROM mahgold_private.admin_step_up WHERE user_id=$1', [adminId]).catch(() => {});
    await setup.query('DELETE FROM mahgold_private.auth_sessions WHERE token_digest=$1', [sessionDigest]).catch(() => {});
    await setup.query('DELETE FROM public.store_admins WHERE user_id=$1', [adminId]).catch(() => {});
    await setup.query('DELETE FROM public.app_users WHERE id=$1', [adminId]).catch(() => {});
    await setup.query('DELETE FROM public.store_settings WHERE id=1').catch(() => {});
    await Promise.all([setup.end(), manual.end(), provider.end()]);
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
