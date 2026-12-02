'use strict';

const { Pool } = require('pg');

function positiveInteger(value, fallback, maximum) {
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 && parsed <= maximum ? parsed : fallback;
}

async function runReservationWorker(pool, options = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool.query is required');
  const batchSize = positiveInteger(options.batchSize, 50, 500);
  const maxBatches = positiveInteger(options.maxBatches, 10, 100);
  const totals = { batches: 0, processed_orders: 0, released_reservations: 0, restored_units: 0 };
  for (let i = 0; i < maxBatches; i += 1) {
    const result = await pool.query(
      'SELECT mahgold_private.release_expired_reservations($1) AS data',
      [batchSize]
    );
    const data = result.rows[0] && result.rows[0].data;
    if (!data || !Number.isInteger(data.processed_orders) ||
        !Number.isInteger(data.released_reservations) ||
        !Number.isInteger(data.restored_units)) {
      throw new Error('invalid_reservation_worker_response');
    }
    totals.batches += 1;
    totals.processed_orders += data.processed_orders;
    totals.released_reservations += data.released_reservations;
    totals.restored_units += data.restored_units;
    if (data.processed_orders < batchSize) break;
  }
  return totals;
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    max: 2,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
    ssl: false
  });
  try {
    const result = await runReservationWorker(pool, {
      batchSize: positiveInteger(process.env.RESERVATION_WORKER_BATCH_SIZE, 50, 500),
      maxBatches: positiveInteger(process.env.RESERVATION_WORKER_MAX_BATCHES, 10, 100)
    });
    process.stdout.write(JSON.stringify({ ok: true, ...result }) + '\n');
  } finally {
    await pool.end();
  }
}

if (require.main === module) {
  main().catch(error => {
    process.stderr.write('Reservation worker failed: ' + error.message + '\n');
    process.exitCode = 1;
  });
}

module.exports = { runReservationWorker };
