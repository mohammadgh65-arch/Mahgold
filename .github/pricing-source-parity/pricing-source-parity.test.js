'use strict';

// Arithmetic-only comparison against the exact historical PostgreSQL expressions.
// Operands are cast to the numeric typmods extracted from the isolated encrypted backup.
const test = require('node:test');
const assert = require('node:assert/strict');
const { Pool } = require('pg');
const { calculateAutoPrice } = require('../../migration/api-v2/pricing');
const { Decimal } = require('../../migration/api-v2/decimal');

const NOW = Date.parse('2026-12-02T12:00:00.000Z');
const quote = {
  symbol: 'gold_18k',
  price_toman: '5000000.00',
  source: 'talasanj',
  is_live: true,
  observed_at: new Date(NOW - 30_000).toISOString()
};

const vectors = [
  {
    name: 'fractional karat + percentage labor',
    weight: '2.375', rate: '5123456.78', karat: '21.60',
    laborMode: 'percent', laborValue: '8.1250',
    profit: '7.2500', commission: '1.7500'
  },
  {
    name: 'minimum weight + per-gram labor',
    weight: '0.001', rate: '9999999.99', karat: '14.50',
    laborMode: 'per_gram', laborValue: '12345.6789',
    profit: '3.3333', commission: '0.1250'
  },
  {
    name: 'fixed labor + high karat',
    weight: '3.125', rate: '4567890.12', karat: '22.50',
    laborMode: 'fixed', laborValue: '98765.4321',
    profit: '6.7890', commission: '2.3456'
  },
  {
    name: 'positive half-toman boundary',
    weight: '1.005', rate: '100', karat: '18',
    laborMode: 'fixed', laborValue: '0',
    profit: '0', commission: '0'
  },
  {
    name: 'repeating karat ratio with maximum source decimal scales',
    weight: '12.345', rate: '8765432.19', karat: '19.37',
    laborMode: 'percent', laborValue: '13.1234',
    profit: '8.7654', commission: '2.3456'
  },
  {
    name: 'exact positive half-toman final rounding',
    weight: '1.000', rate: '100.50', karat: '18.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'just below positive half-toman final rounding',
    weight: '1.000', rate: '100.49', karat: '18.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'minimum weight and tiny rate with zero whole-toman result',
    weight: '0.001', rate: '0.01', karat: '24.00',
    laborMode: 'per_gram', laborValue: '0.0001',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'large but safe high-karat product value',
    weight: '1000.000', rate: '999999999999.99', karat: '24.00',
    laborMode: 'percent', laborValue: '0.0100',
    profit: '0.0100', commission: '0.0100'
  },
  {
    name: 'minimum karat with fixed fractional labor',
    weight: '0.001', rate: '1.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '0.0001',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'rounding neighbor below half Toman',
    weight: '1.000', rate: '100.49', karat: '18.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'rounding neighbor above half Toman',
    weight: '1.000', rate: '100.51', karat: '18.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'minimum positive value at all decimal typmod scales',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '0.0001',
    profit: '0.0001', commission: '0.0001'
  },
  {
    name: 'maximum weight typmod with minimum rate and karat',
    weight: '999999999.999', rate: '0.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum rate typmod with minimum weight',
    weight: '0.001', rate: '9999999999999999.99', karat: '24.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum permitted karat domain',
    weight: '1.000', rate: '100.00', karat: '24.00',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'minimum permitted karat domain',
    weight: '1.000', rate: '100.00', karat: '0.01',
    laborMode: 'fixed', laborValue: '0.0000',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum fixed labor typmod',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '9999999999.9999',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum per-gram labor typmod at minimum weight',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'per_gram', laborValue: '9999999999.9999',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum percentage labor typmod on minimum base',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'percent', laborValue: '9999999999.9999',
    profit: '0.0000', commission: '0.0000'
  },
  {
    name: 'maximum seller profit percent typmod with bounded base',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '9999999999.9999',
    profit: '9999.9999', commission: '0.0000'
  },
  {
    name: 'maximum commission percent typmod with bounded base',
    weight: '0.001', rate: '0.01', karat: '0.01',
    laborMode: 'fixed', laborValue: '9999999999.9999',
    profit: '0.0000', commission: '9999.9999'
  }
];

// Deterministic generated matrix over the recovered source typmods.
// Integer-only generation keeps every input exact and reproducible across CI runs.
function makeGeneratedVectors(count = 4096) {
  let state = 0x6d6168676f6c64n;
  const modulus = 0x10000000000000000n;
  function next(maxInclusive) {
    state = (state * 6364136223846793005n + 1442695040888963407n) % modulus;
    return Number(state % BigInt(maxInclusive)) + 1;
  }
  const modes = ['percent', 'per_gram', 'fixed'];
  const fixed = (integer, scale) => {
    const whole = Math.floor(integer / scale);
    const fraction = String(integer % scale).padStart(String(scale).length - 1, '0');
    return whole + '.' + fraction;
  };
  const generated = [];
  for (let i = 0; i < count; i += 1) {
    const weightMilli = next(1000000);      // numeric(12,3), 0.001..1000.000
    const rateCents = next(1000000000000);  // numeric(18,2), 0.01..10,000,000,000.00
    const karatHundredths = next(2400);    // numeric(5,2), 0.01..24.00
    const laborTenThousandths = next(5000000);
    const profitTenThousandths = next(2500000);
    const commissionTenThousandths = next(1000000);
    generated.push({
      name: `generated-${String(i + 1).padStart(3, '0')}-${modes[i % modes.length]}`,
      weight: fixed(weightMilli, 1000),
      rate: fixed(rateCents, 100),
      karat: fixed(karatHundredths, 100),
      laborMode: modes[i % modes.length],
      laborValue: fixed(laborTenThousandths, 10000),
      profit: fixed(profitTenThousandths, 10000),
      commission: fixed(commissionTenThousandths, 10000)
    });
  }
  return generated;
}

vectors.push(...makeGeneratedVectors());

const SOURCE_EXPRESSION_SQL = `
WITH base_values AS (
  SELECT
    $1::numeric(12,3) * $2::numeric(18,2) * ($3::numeric(5,2) / 18.0) AS gold_value,
    CASE
      WHEN $4::text = 'per_gram' THEN $1::numeric(12,3) * $5::numeric(14,4)
      WHEN $4::text = 'fixed' THEN $5::numeric(14,4)
      ELSE ($1::numeric(12,3) * $2::numeric(18,2) * ($3::numeric(5,2) / 18.0)) * $5::numeric(14,4) / 100.0
    END AS labor_value,
    $6::numeric(8,4) AS seller_profit_percent,
    $7::numeric(8,4) AS commission_percent
),
profit_values AS (
  SELECT
    gold_value,
    labor_value,
    (gold_value + labor_value) * seller_profit_percent / 100.0 AS profit_value,
    commission_percent
  FROM base_values
),
final_values AS (
  SELECT
    gold_value,
    labor_value,
    profit_value,
    (gold_value + labor_value + profit_value) * commission_percent / 100.0 AS commission_value
  FROM profit_values
)
SELECT
  gold_value::text,
  labor_value::text,
  profit_value::text,
  commission_value::text,
  ((labor_value + profit_value + commission_value) * 10.0 / 100.0)::text AS product_trigger_vat,
  ((labor_value + profit_value + commission_value) * 0.10)::text AS quote_refresh_vat,
  round(
    gold_value + labor_value + profit_value + commission_value
    + ((labor_value + profit_value + commission_value) * 10.0 / 100.0)
  )::text AS product_trigger_price,
  round(
    gold_value + labor_value + profit_value + commission_value
    + ((labor_value + profit_value + commission_value) * 0.10)
  )::text AS quote_refresh_price
FROM final_values
`;

// PostgreSQL NUMERIC division and the API's fixed-scale decimal arithmetic
// can differ in sub-Toman intermediate digits. Require every component to stay
// within half a Toman, and require the final rounded whole-Toman price to match.
function componentWithinHalfToman(jsValue, sqlValue) {
  const delta = Decimal.from(jsValue).sub(sqlValue);
  const magnitude = delta.compare(0) < 0 ? delta.mul(-1) : delta;
  return magnitude.compare('0.5') < 0;
}

let pool;

test.before(() => {
  pool = new Pool({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    database: process.env.PGDATABASE || 'mahgold_ci',
    user: process.env.PGUSER || 'mahgold_ci',
    password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
    max: 2
  });
});

test.after(async () => {
  if (pool) await pool.end();
});

for (const vector of vectors) {
  test(`historical SQL arithmetic parity: ${vector.name}`, async () => {
    const sql = await pool.query(SOURCE_EXPRESSION_SQL, [
      vector.weight, vector.rate, vector.karat, vector.laborMode,
      vector.laborValue, vector.profit, vector.commission
    ]);
    const row = sql.rows[0];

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
    const result = calculateAutoPrice(product, { ...quote, price_toman: vector.rate }, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result));

    // Compare every unrounded financial component, not only the final integer.
    for (const [jsValue, sqlValue, field] of [
      [result.breakdown.gold_value_toman, row.gold_value, 'gold'],
      [result.breakdown.labor_toman, row.labor_value, 'labor'],
      [result.breakdown.seller_profit_toman, row.profit_value, 'profit'],
      [result.breakdown.commission_toman, row.commission_value, 'commission'],
      [result.breakdown.vat_toman, row.product_trigger_vat, 'VAT']
    ]) {
      assert.ok(
        componentWithinHalfToman(jsValue, sqlValue),
        `${field} drift reached half a Toman: JS=${jsValue}; PostgreSQL=${sqlValue}`
      );
    }

    assert.equal(
      Decimal.from(row.product_trigger_vat).compare(row.quote_refresh_vat),
      0,
      'the two historical SQL trigger VAT expressions must be numerically equivalent'
    );
    assert.equal(
      BigInt(row.product_trigger_price),
      BigInt(row.quote_refresh_price),
      'the two historical SQL trigger paths must round to the same whole-Toman price'
    );
    assert.equal(
      BigInt(result.price_toman),
      BigInt(row.product_trigger_price),
      `final price differs: JS=${result.price_toman}; PostgreSQL=${row.product_trigger_price}`
    );
  });
}


test('Stage 43F exact JavaScript safe-integer boundary', async () => {
  const cases = [
    { rate: '9007199254740991.00', expected: '9007199254740991', accepted: true },
    { rate: '9007199254740992.00', expected: '9007199254740992', accepted: false }
  ];

  for (const item of cases) {
    const sql = await pool.query(SOURCE_EXPRESSION_SQL, [
      '1.000', item.rate, '18.00', 'fixed',
      '0.0000', '0.0000', '0.0000'
    ]);
    const row = sql.rows[0];
    assert.equal(row.product_trigger_price, item.expected);

    const result = calculateAutoPrice({
      category: 'انگشتر',
      pricing_mode: 'auto',
      markup_percent: '0',
      vat_percent: '10',
      weight_grams: '1.000',
      karat: '18.00',
      labor_mode: 'fixed',
      labor_value: '0.0000',
      seller_profit_percent: '0.0000',
      commission_percent: '0.0000'
    }, { ...quote, price_toman: item.rate }, { now: NOW });

    if (item.accepted) {
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(String(result.price_toman), item.expected);
    } else {
      assert.deepEqual(result, { ok: false, reason: 'calculated_price_out_of_range' });
    }
  }
});

test('Stage 43F PostgreSQL numeric typmod limits and scale coercion', async () => {
  const maxima = await pool.query(`
    SELECT
      999999999.999::numeric(12,3)::text AS weight_max,
      9999999999999999.99::numeric(18,2)::text AS quote_max,
      24.00::numeric(5,2)::text AS karat_domain_max,
      9999999999.9999::numeric(14,4)::text AS labor_max,
      9999.9999::numeric(8,4)::text AS percentage_max,
      9999.999::numeric(7,3)::text AS markup_max
  `);
  assert.deepEqual(maxima.rows[0], {
    weight_max: '999999999.999',
    quote_max: '9999999999999999.99',
    karat_domain_max: '24.00',
    labor_max: '9999999999.9999',
    percentage_max: '9999.9999',
    markup_max: '9999.999'
  });

  const overflows = [
    'SELECT 1000000000.000::numeric(12,3)',
    'SELECT 10000000000000000.00::numeric(18,2)',
    'SELECT 10000000000.0000::numeric(14,4)',
    'SELECT 10000.0000::numeric(8,4)',
    'SELECT 10000.000::numeric(7,3)'
  ];
  for (const sql of overflows) {
    await assert.rejects(pool.query(sql), error => error.code === '22003');
  }

  // PostgreSQL typmods round excess fractional digits; they do not reject them.
  const coercion = await pool.query(`
    SELECT
      0.0009::numeric(12,3)::text AS weight_rounded_up,
      0.0004::numeric(12,3)::text AS weight_rounded_to_zero,
      0.009::numeric(18,2)::text AS rate_rounded_up,
      0.004::numeric(18,2)::text AS rate_rounded_to_zero,
      0.00009::numeric(14,4)::text AS labor_rounded_up
  `);
  assert.deepEqual(coercion.rows[0], {
    weight_rounded_up: '0.001',
    weight_rounded_to_zero: '0.000',
    rate_rounded_up: '0.01',
    rate_rounded_to_zero: '0.00',
    labor_rounded_up: '0.0001'
  });
});

test('Stage 43F final Toman rounding agrees below, at, and above one-half', async () => {
  const cases = [
    { rate: '100.49', expected: '100' },
    { rate: '100.50', expected: '101' },
    { rate: '100.51', expected: '101' }
  ];

  for (const item of cases) {
    const sql = await pool.query(SOURCE_EXPRESSION_SQL, [
      '1.000', item.rate, '18.00', 'fixed',
      '0.0000', '0.0000', '0.0000'
    ]);
    assert.equal(sql.rows[0].product_trigger_price, item.expected);

    const result = calculateAutoPrice({
      category: 'انگشتر',
      pricing_mode: 'auto',
      markup_percent: '0',
      vat_percent: '10',
      weight_grams: '1.000',
      karat: '18.00',
      labor_mode: 'fixed',
      labor_value: '0.0000',
      seller_profit_percent: '0.0000',
      commission_percent: '0.0000'
    }, { ...quote, price_toman: item.rate }, { now: NOW });
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.equal(String(result.price_toman), item.expected);
  }
});


test('generated matrix is deterministic and covers the recovered labor modes', () => {
  const first = makeGeneratedVectors(4096);
  const second = makeGeneratedVectors(4096);
  assert.deepEqual(first, second, 'the seeded parity matrix must be reproducible');
  assert.equal(first.length, 4096);
  const counts = first.reduce((result, item) => {
    result[item.laborMode] = (result[item.laborMode] || 0) + 1;
    return result;
  }, {});
  assert.deepEqual(counts, { percent: 1366, per_gram: 1365, fixed: 1365 });
  for (const item of first) {
    assert.match(item.weight, /^\\d+\\.\\d{3}$/);
    assert.match(item.rate, /^\\d+\\.\\d{2}$/);
    assert.match(item.karat, /^\\d+\\.\\d{2}$/);
    assert.match(item.laborValue, /^\\d+\\.\\d{4}$/);
    assert.match(item.profit, /^\\d+\\.\\d{4}$/);
    assert.match(item.commission, /^\\d+\\.\\d{4}$/);
  }
});
