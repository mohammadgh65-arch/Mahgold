'use strict';

const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { calculateAutoPrice } = require('../../migration/api-v2/pricing');

const NOW = Date.now();
const OBSERVED_AT = new Date(NOW).toISOString();
const pool = new Pool({
  host: process.env.PGHOST || '127.0.0.1',
  port: Number(process.env.PGPORT || 5432),
  database: process.env.PGDATABASE || 'mahgold_pricing_trigger_test',
  user: process.env.PGUSER || 'postgres',
  password: process.env.PGPASSWORD || 'isolated-temporary-password',
  max: 1
});

function makeVectors(count = 512) {
  let state = 0x6d6168676f6c64n;
  const modulus = 0x10000000000000000n;
  function next(maxInclusive) {
    state = (state * 6364136223846793005n + 1442695040888963407n) % modulus;
    return Number(state % BigInt(maxInclusive)) + 1;
  }
  const fixed = (integer, scale) => {
    const whole = Math.floor(integer / scale);
    const fraction = String(integer % scale).padStart(String(scale).length - 1, '0');
    return whole + '.' + fraction;
  };
  const modes = ['percent', 'per_gram', 'fixed'];
  return Array.from({ length: count }, (_, i) => ({
    name: 'backup-trigger-' + String(i + 1).padStart(3, '0'),
    weight: fixed(next(1000000), 1000),
    rate: fixed(next(1000000000000), 100),
    karat: fixed(next(2400), 100),
    laborMode: modes[i % modes.length],
    laborValue: fixed(next(5000000), 10000),
    profit: fixed(next(2500000), 10000),
    commission: fixed(next(1000000), 10000)
  }));
}

async function main() {
  let passed = 0;
  try {
    for (const vector of makeVectors()) {
      const quote = {
        symbol: 'gold_18k',
        price_toman: vector.rate,
        source: 'provider_a',
        is_live: true,
        observed_at: OBSERVED_AT
      };
      const product = {
        category: 'انگشتر',
        pricing_mode: 'auto',
        markup_percent: '0',
        vat_percent: '10',
        weight_grams: vector.weight,
        karat: vector.karat,
        labor_mode: vector.laborMode,
        labor_value: vector.laborValue,
        seller_profit_percent: vector.profit,
        commission_percent: vector.commission
      };
      const js = calculateAutoPrice(product, quote, { now: NOW });
      assert.equal(js.ok, true, vector.name + ': ' + JSON.stringify(js));

      if (passed === 0) {
        await pool.query(
          'INSERT INTO public.market_quotes(id,symbol,price_toman,source,is_live,observed_at) VALUES(1,$1,$2::numeric,$3,$4,$5::timestamptz)',
          [quote.symbol, quote.price_toman, quote.source, quote.is_live, quote.observed_at]
        );
      } else {
        await pool.query(
          'UPDATE public.market_quotes SET price_toman=$1::numeric,source=$2,is_live=$3,observed_at=$4::timestamptz WHERE id=1',
          [quote.price_toman, quote.source, quote.is_live, quote.observed_at]
        );
      }
      await pool.query(
        `INSERT INTO public.products(
          id,category,pricing_mode,weight_grams,karat,labor_mode,labor_value,
          seller_profit_percent,commission_percent,price_toman
        ) VALUES(2,$1,$2,$3::numeric,$4::numeric,$5,$6::numeric,$7::numeric,$8::numeric,0)`,
        [
          product.category, product.pricing_mode, product.weight_grams, product.karat,
          product.labor_mode, product.labor_value, product.seller_profit_percent,
          product.commission_percent
        ]
      );
      const actual = await pool.query(
        'SELECT price_toman::text AS price_toman FROM public.products WHERE id=2'
      );
      assert.equal(
        BigInt(actual.rows[0].price_toman),
        BigInt(js.price_toman),
        vector.name + ': actual restored trigger=' + actual.rows[0].price_toman +
          '; JavaScript=' + js.price_toman
      );
      await pool.query('DELETE FROM public.products WHERE id=2');
      passed += 1;
    }
    process.stdout.write('Recovered backup trigger vs JavaScript parity passed: ' + passed + ' vectors; 0 mismatches.\\n');
  } finally {
    await pool.query('DELETE FROM public.products WHERE id=2').catch(() => {});
    await pool.end();
  }
}

main().catch(error => {
  process.stderr.write((error.stack || String(error)) + '\\n');
  process.exitCode = 1;
});
