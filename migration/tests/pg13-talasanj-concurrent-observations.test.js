'use strict';

const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID } = require('node:crypto');
const { calculateAutoPrice } = require('../api-v2/pricing');

function client() {
  return new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'mahgold_ci',
    password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
    database: process.env.PGDATABASE || 'mahgold_ci'
  });
}

async function ingest(c, price, observedAt) {
  return c.query(
    'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
    [String(price), observedAt, observedAt]
  );
}

async function scalar(c, sql, params=[]) {
  const r=await c.query(sql,params);
  return r.rows[0].value;
}

async function main() {
  const seed=client(), older=client(), newer=client();
  await Promise.all([seed.connect(),older.connect(),newer.connect()]);
  const productId=randomUUID();
  let seeded=false;
  try {
    const clock=await seed.query('SELECT transaction_timestamp() AS t');
    const base=clock.rows[0].t.getTime();
    const observed=seconds=>new Date(base-seconds*1000).toISOString();
    const t0=observed(40), tOlder=observed(20), tNewer=observed(10);

    await seed.query(`
      INSERT INTO public.products(
        id,name,category,weight_grams,karat,price_toman,pricing_mode,
        markup_percent,is_active,labor_mode,labor_value,
        seller_profit_percent,commission_percent,vat_percent
      ) VALUES($1,'synthetic-concurrency-product','انگشتر',1.375,18,100000,
        'auto',0,true,'percent',7.1250,6.2500,1.1250,10)
    `,[productId]);

    const first=(await ingest(seed,'26000000.00',t0)).rows[0].data;
    if(first.duplicate!==false) throw new Error('seed quote was not accepted');
    seeded=true;

    // Different observations race on independent sessions. If the older event wins
    // the provider/symbol lock first, both may be accepted in order. If the newer
    // event wins first, the older event must be rejected as out-of-order.
    const results=await Promise.allSettled([
      ingest(older,'27000000.00',tOlder),
      ingest(newer,'28000000.00',tNewer)
    ]);
    const accepted=results.filter(x=>x.status==='fulfilled').map(x=>x.value.rows[0].data);
    const rejected=results.filter(x=>x.status==='rejected');
    if(accepted.length<1||accepted.length>2||rejected.length>1) {
      throw new Error('unexpected concurrent ingest outcomes: '+JSON.stringify(results.map(x=>x.status==='fulfilled'?x.value.rows[0].data:{error:x.reason.message,code:x.reason.code})));
    }
    for(const failure of rejected) {
      if(failure.reason.message!=='out_of_order_talasanj_quote' &&
         !failure.reason.message.includes('out_of_order_talasanj_quote')) {
        throw failure.reason;
      }
    }

    const current=await seed.query(
      "SELECT price_toman::text,observed_at FROM public.market_quotes WHERE symbol='gold_18k'"
    );
    if(current.rowCount!==1 ||
       current.rows[0].price_toman!=='28000000.00' ||
       current.rows[0].observed_at.getTime()!==new Date(tNewer).getTime()) {
      throw new Error('older concurrent observation overwrote the newest quote: '+JSON.stringify(current.rows));
    }

    const history=await scalar(seed,
      "SELECT count(*)::int AS value FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'");
    const batches=await scalar(seed,
      "SELECT count(*)::int AS value FROM mahgold_private.quote_pricing_batch_audit");
    if(history!==1+accepted.length || batches!==1+accepted.length) {
      throw new Error('quote history and batch audit do not match accepted concurrent events');
    }

    const product=await seed.query(
      'SELECT category,pricing_mode,markup_percent,vat_percent,weight_grams,karat,labor_mode,labor_value,seller_profit_percent,commission_percent,price_toman FROM public.products WHERE id=$1',
      [productId]
    );
    const quote={symbol:'gold_18k',price_toman:'28000000.00',source:'talasanj',is_live:true,observed_at:tNewer};
    const expected=calculateAutoPrice(product.rows[0],quote,{now:base});
    if(!expected.ok) throw new Error('JS reference calculation failed: '+JSON.stringify(expected));
    if(BigInt(product.rows[0].price_toman)!==BigInt(expected.price_toman)) {
      throw new Error('final product price does not match newest quote: SQL='+product.rows[0].price_toman+' JS='+expected.price_toman);
    }

    console.log('PASS: two-session distinct-observation race preserves newest quote, rejects out-of-order delivery, and leaves product price consistent with final quote');
  } finally {
    if(seeded) {
      await seed.query('DELETE FROM mahgold_private.product_price_provenance WHERE product_id=$1',[productId]).catch(()=>{});
      await seed.query("DELETE FROM mahgold_private.quote_pricing_batch_audit WHERE quote_history_id IN (SELECT id FROM mahgold_private.market_quote_history WHERE symbol='gold_18k')").catch(()=>{});
      await seed.query("DELETE FROM mahgold_private.market_quote_history WHERE symbol='gold_18k'").catch(()=>{});
      await seed.query("DELETE FROM public.market_quotes WHERE symbol='gold_18k'").catch(()=>{});
      await seed.query('DELETE FROM public.products WHERE id=$1',[productId]).catch(()=>{});
      await seed.query('DELETE FROM public.store_settings WHERE id=1').catch(()=>{});
    } else {
      await seed.query('DELETE FROM public.products WHERE id=$1',[productId]).catch(()=>{});
    }
    await Promise.all([seed.end(),older.end(),newer.end()]);
  }
}

main().catch(error=>{console.error(error);process.exitCode=1;});
