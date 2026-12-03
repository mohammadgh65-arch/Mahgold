'use strict';

// Stage 39: end-to-end reservation state/accounting matrix on disposable PostgreSQL 13.
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID } = require('node:crypto');
const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const c = () => new Client({ ...cfg, ssl: false });

async function main() {
  const a = c();
  await a.connect();
  const ids = {
    products: Array.from({ length: 7 }, () => randomUUID()),
    orders: Array.from({ length: 6 }, () => randomUUID())
  };
  const [multiExpired, cancelledFuture, failedFuture, processingExpired, consumedExpired, releasedExpired] = ids.orders;
  const [pA, pB, pCancel, pFailed, pProcessing, pConsumed, pReleased] = ids.products;
  const phone = () => '+1' + String(Math.floor(Math.random() * 1e14)).padStart(14, '0');
  try {
    await a.query('BEGIN');
    await a.query(
      "INSERT INTO public.products(id,name,category,stock,price_toman) VALUES " +
      "($1,'Stage39 A','انگشتر',10,1000),($2,'Stage39 B','انگشتر',10,1000)," +
      "($3,'Stage39 cancel','انگشتر',10,1000),($4,'Stage39 failed','انگشتر',10,1000)," +
      "($5,'Stage39 processing','انگشتر',10,1000),($6,'Stage39 consumed','انگشتر',10,1000),($7,'Stage39 released','انگشتر',10,1000)",
      ids.products
    );
    await a.query(
      "INSERT INTO public.orders(id,customer_name,customer_phone,subtotal_toman,total_toman,status) VALUES " +
      "($1,'Stage39 expired multi',$7,5000,5000,'pending')," +
      "($2,'Stage39 cancelled',$8,1000,1000,'pending')," +
      "($3,'Stage39 failed',$9,1000,1000,'pending')," +
      "($4,'Stage39 processing',$10,1000,1000,'pending')," +
      "($5,'Stage39 consumed',$11,1000,1000,'pending')," +
      "($6,'Stage39 released',$12,1000,1000,'pending')",
      [...ids.orders, ...Array.from({ length: 6 }, phone)]
    );
    await a.query("UPDATE public.orders SET status='cancelled' WHERE id=$1", [cancelledFuture]);
    await a.query("UPDATE public.orders SET status='payment_failed' WHERE id=$1", [failedFuture]);
    // The production state machine intentionally does not permit manufacturing
    // a paid/processing order while payment is disabled. Bypass only this guard
    // for a synthetic read-only worker-exclusion fixture; keep the history trigger active.
    await a.query('ALTER TABLE public.orders DISABLE TRIGGER mahgold_orders_payment_and_transition_guard');
    await a.query("UPDATE public.orders SET status='processing' WHERE id=$1", [processingExpired]);
    await a.query('ALTER TABLE public.orders ENABLE TRIGGER mahgold_orders_payment_and_transition_guard');

    // Reserve inventory by decrementing available stock first.
    await a.query('UPDATE public.products SET stock=stock-3 WHERE id=$1', [pA]);
    await a.query('UPDATE public.products SET stock=stock-2 WHERE id=$1', [pB]);
    await a.query('UPDATE public.products SET stock=stock-1 WHERE id IN ($1,$2,$3,$4)', [pCancel,pFailed,pProcessing,pConsumed]);

    // Multi-product pending order: expired reservation should restore exact quantities.
    await a.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,created_at,expires_at) VALUES " +
      "($1,$2,3,'reserved',now()-interval '2 minutes',now()-interval '1 minute')," +
      "($1,$3,2,'reserved',now()-interval '2 minutes',now()-interval '1 minute')",
      [multiExpired,pA,pB]
    );
    // Terminal orders with future expiry must be released immediately, not mislabeled expired.
    await a.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,expires_at) VALUES " +
      "($1,$2,1,'reserved',now()+interval '10 minutes')," +
      "($3,$4,1,'reserved',now()+interval '10 minutes')",
      [cancelledFuture,pCancel,failedFuture,pFailed]
    );
    // Non-terminal processing order is outside the expiry cancellation policy.
    await a.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,created_at,expires_at) VALUES " +
      "($1,$2,1,'reserved',now()-interval '2 minutes',now()-interval '1 minute')",
      [processingExpired,pProcessing]
    );
    // Already terminal reservations must never be restored a second time.
    await a.query(
      "INSERT INTO public.inventory_reservations(order_id,product_id,quantity,status,created_at,expires_at) VALUES " +
      "($1,$2,1,'consumed',now()-interval '2 minutes',now()-interval '1 minute')," +
      "($3,$4,1,'released',now()-interval '2 minutes',now()-interval '1 minute')",
      [consumedExpired,pConsumed,releasedExpired,pReleased]
    );
    await a.query('COMMIT');

    await a.query('SET ROLE mahgoldi_mahgold_api');
    let totalProcessed = 0, totalReleased = 0, totalRestored = 0;
    for (let i=0;i<10;i++) {
      const result = await a.query('SELECT mahgold_private.release_expired_reservations(1) AS data');
      const data = result.rows[0].data;
      if (data.processed_orders > 1) throw new Error('worker exceeded requested batch size');
      totalProcessed += data.processed_orders;
      totalReleased += data.released_reservations;
      totalRestored += data.restored_units;
      if (data.processed_orders === 0) break;
    }
    await a.query('RESET ROLE');

    if (totalProcessed !== 3 || totalReleased !== 4 || totalRestored !== 7) {
      throw new Error('unexpected worker totals: ' + JSON.stringify({totalProcessed,totalReleased,totalRestored}));
    }
    let q = await a.query('SELECT stock FROM public.products WHERE id=ANY($1::uuid[]) ORDER BY id', [ids.products]);
    const stockById = new Map(q.rows.map(x => [x.id, x.stock]));
    for (const [id, expected] of [[pA,10],[pB,10],[pCancel,10],[pFailed,10],[pProcessing,9],[pConsumed,9],[pReleased,10]]) {
      const value = await a.query('SELECT stock FROM public.products WHERE id=$1',[id]);
      if (value.rows[0].stock !== expected) throw new Error('stock mismatch for '+id+': '+value.rows[0].stock+' expected '+expected);
    }

    q = await a.query('SELECT status FROM public.orders WHERE id=$1',[multiExpired]);
    if(q.rows[0].status!=='cancelled')throw new Error('expired pending order was not cancelled');
    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[multiExpired]);
    if(q.rows.length!==2||q.rows.some(x=>x.status!=='expired'))throw new Error('expired reservations must be marked expired');

    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[cancelledFuture]);
    if(q.rows[0].status!=='released')throw new Error('cancelled future reservation must be released, not expired');
    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[failedFuture]);
    if(q.rows[0].status!=='released')throw new Error('payment_failed future reservation must be released, not expired');

    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[processingExpired]);
    if(q.rows[0].status!=='reserved')throw new Error('worker unexpectedly released a processing order reservation');
    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[consumedExpired]);
    if(q.rows[0].status!=='consumed')throw new Error('worker changed a consumed reservation');
    q = await a.query('SELECT status FROM public.inventory_reservations WHERE order_id=$1',[releasedExpired]);
    if(q.rows[0].status!=='released')throw new Error('worker changed an already released reservation');

    q = await a.query("SELECT count(*)::int AS n FROM public.order_status_events WHERE order_id=$1 AND status='cancelled'",[multiExpired]);
    if(q.rows[0].n!==1)throw new Error('worker cancellation must create exactly one status event');

    console.log('PASS: Stage39 lifecycle matrix; multi-product expiry; explicit cancellation/payment-failure release; processing exclusion; consumed/released idempotency; bounded batches; exact stock accounting');
  } finally {
    await a.query('RESET ROLE').catch(()=>{});
    await a.query('DELETE FROM public.orders WHERE id=ANY($1::uuid[])',[ids.orders]).catch(()=>{});
    await a.query('DELETE FROM public.products WHERE id=ANY($1::uuid[])',[ids.products]).catch(()=>{});
    await a.end();
  }
}
main().catch(error=>{console.error(error);process.exitCode=1;});
