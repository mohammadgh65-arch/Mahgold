'use strict';

// Real two-connection race regression against the disposable PostgreSQL 13 CI service.
// This tests the atomic stock predicate pattern only; it is NOT an order endpoint.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID } = require('node:crypto');

const connectionString = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const pgConfig = connectionString ? { connectionString } : {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE,
};
if (!pgConfig.host && !pgConfig.connectionString) {
  throw new Error('Provide PG_TEST_URL/DATABASE_URL or standard PG* connection variables');
}

function client() {
  return new Client({ ...pgConfig, ssl: false });
}

async function transactionReserve(c, productId, orderId, quantity) {
  await c.query('BEGIN');
  try {
    const changed = await c.query(
      'UPDATE public.products SET stock = stock - $2 WHERE id = $1 AND is_active = true AND stock >= $2 RETURNING stock',
      [productId, quantity]
    );
    if (changed.rowCount !== 1) {
      await c.query('ROLLBACK');
      return { reserved: false };
    }
    await c.query(
      "INSERT INTO public.inventory_reservations(order_id, product_id, quantity, status) VALUES ($1,$2,$3,'reserved')",
      [orderId, productId, quantity]
    );
    await c.query('COMMIT');
    return { reserved: true, stock: changed.rows[0].stock };
  } catch (error) {
    await c.query('ROLLBACK');
    throw error;
  }
}

async function main() {
  const a = client(), b = client();
  await Promise.all([a.connect(), b.connect()]);
  const productId = randomUUID(), orderA = randomUUID(), orderB = randomUUID();
  try {
    await a.query('BEGIN');
    await a.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES ($1,'Concurrency fixture','انگشتر',5,1000)",
      [productId]
    );
    await a.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman) VALUES ($1,'CI','+10000000000',1000,1000),($2,'CI','+10000000001',1000,1000)",
      [orderA, orderB]
    );
    await a.query('COMMIT');

    // Ensure both sessions begin their reservation attempts together.
    let ready = 0, release;
    const gate = new Promise(resolve => { release = resolve; });
    async function attempt(c, orderId) {
      ready++;
      if (ready === 2) release();
      await gate;
      return transactionReserve(c, productId, orderId, 4);
    }
    const results = await Promise.all([attempt(a, orderA), attempt(b, orderB)]);
    const winners = results.filter(x => x.reserved).length;
    const state = await a.query(
      'SELECT stock, (SELECT COALESCE(sum(quantity),0) FROM public.inventory_reservations WHERE product_id=$1 AND status=\'reserved\') AS reserved FROM public.products WHERE id=$1',
      [productId]
    );
    if (winners !== 1) throw new Error(`expected exactly one reservation winner, got ${winners}`);
    if (state.rows[0].stock !== 1 || Number(state.rows[0].reserved) !== 4) {
      throw new Error(`stock/reservation invariant failed: ${JSON.stringify(state.rows[0])}`);
    }
    console.log('PASS: concurrent conditional stock reservation prevents overselling');
  } finally {
    // Cleanup test fixtures, including any successful reservation, in CI only.
    await a.query('DELETE FROM public.inventory_reservations WHERE product_id=$1', [productId]).catch(()=>{});
    await a.query('DELETE FROM public.orders WHERE id = ANY($1::uuid[])', [[orderA,orderB]]).catch(()=>{});
    await a.query('DELETE FROM public.products WHERE id=$1', [productId]).catch(()=>{});
    await Promise.all([a.end(), b.end()]);
  }
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
