-- Synthetic-only EXPLAIN ANALYZE comparison for the admin dashboard.
-- Temporary tables live only for this session; no project schema is changed.
\echo '=== Dashboard sales query: baseline plan (existing created_at/status indexes are not modeled here) ==='
BEGIN;
CREATE TEMP TABLE dashboard_bench_orders (
  id uuid PRIMARY KEY,
  paid_at timestamptz,
  created_at timestamptz NOT NULL,
  status text NOT NULL,
  archived_at timestamptz,
  deleted_at timestamptz,
  total_toman bigint NOT NULL
) ON COMMIT DROP;
CREATE TEMP TABLE dashboard_bench_order_items (
  order_id uuid NOT NULL,
  weight_grams numeric(12,3) NOT NULL,
  quantity integer NOT NULL
) ON COMMIT DROP;

INSERT INTO dashboard_bench_orders
SELECT md5(g::text)::uuid,
       CASE WHEN g % 5 = 0 THEN NULL
            ELSE (now() - ((g % 730)::text || ' days')::interval) + interval '1 hour' END,
       now() - ((g % 730)::text || ' days')::interval,
       CASE WHEN g % 10 < 6 THEN 'paid'
            WHEN g % 10 < 8 THEN 'processing'
            WHEN g % 10 = 8 THEN 'pending'
            ELSE 'cancelled' END,
       CASE WHEN g % 97 = 0 THEN now() ELSE NULL END,
       CASE WHEN g % 131 = 0 THEN now() ELSE NULL END,
       100000 + (g % 900000)
FROM generate_series(1, 240000) AS g;

INSERT INTO dashboard_bench_order_items
SELECT id,
       (row_number() OVER (ORDER BY id) % 25 + 1)::numeric(12,3),
       (row_number() OVER (ORDER BY id) % 3 + 1)::integer
FROM dashboard_bench_orders;

-- Model the relevant existing order indexes from the schema-only migration.
CREATE INDEX dashboard_bench_created_at_idx ON dashboard_bench_orders(created_at DESC);
CREATE INDEX dashboard_bench_status_idx ON dashboard_bench_orders(status);
CREATE INDEX dashboard_bench_active_admin_created_idx
  ON dashboard_bench_orders(created_at DESC)
  WHERE archived_at IS NULL AND deleted_at IS NULL;
-- Match the existing production-schema order_items(order_id) index.
CREATE INDEX dashboard_bench_order_items_order_id_idx
  ON dashboard_bench_order_items(order_id);

ANALYZE dashboard_bench_orders;
ANALYZE dashboard_bench_order_items;

\echo '=== Baseline: amount aggregate ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
SELECT COALESCE(SUM(o.total_toman) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_sales_toman,
       COALESCE(SUM(o.total_toman) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
       ), 0)::text AS month_sales_toman
FROM dashboard_bench_orders o
WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND o.status IN ('paid','processing','shipped','completed')
  AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
  AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

\echo '=== Baseline: weight aggregate ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
SELECT COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_weight_grams,
       COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
       ), 0)::text AS month_weight_grams
FROM dashboard_bench_orders o
JOIN dashboard_bench_order_items oi ON oi.order_id = o.id
WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND o.status IN ('paid','processing','shipped','completed')
  AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
  AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

\\echo '=== Query alternative: materialized eligible orders then join items ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
WITH eligible_orders AS MATERIALIZED (
  SELECT o.id, COALESCE(o.paid_at, o.created_at) AS effective_at
  FROM dashboard_bench_orders o
  WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
    AND o.status IN ('paid','processing','shipped','completed')
    AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
    AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
),
per_order_weight AS (
  SELECT eo.id, eo.effective_at,
         SUM(oi.weight_grams * oi.quantity) AS order_weight_grams
  FROM eligible_orders eo
  JOIN dashboard_bench_order_items oi ON oi.order_id = eo.id
  GROUP BY eo.id, eo.effective_at
)
SELECT COALESCE(SUM(order_weight_grams) FILTER (
         WHERE effective_at >= date_trunc('day', now())
           AND effective_at < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_weight_grams,
       COALESCE(SUM(order_weight_grams), 0)::text AS month_weight_grams
FROM per_order_weight;

\\echo '=== Query alternative: eligible orders with indexed LATERAL item aggregate ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
WITH eligible_orders AS MATERIALIZED (
  SELECT o.id, COALESCE(o.paid_at, o.created_at) AS effective_at
  FROM dashboard_bench_orders o
  WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
    AND o.status IN ('paid','processing','shipped','completed')
    AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
    AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
)
SELECT COALESCE(SUM(item_weight.order_weight_grams) FILTER (
         WHERE eo.effective_at >= date_trunc('day', now())
           AND eo.effective_at < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_weight_grams,
       COALESCE(SUM(item_weight.order_weight_grams), 0)::text AS month_weight_grams
FROM eligible_orders eo
CROSS JOIN LATERAL (
  SELECT SUM(oi.weight_grams * oi.quantity) AS order_weight_grams
  FROM dashboard_bench_order_items oi
  WHERE oi.order_id = eo.id
) AS item_weight;

\echo '=== Candidate partial expression index on effective paid/created timestamp ==='
CREATE INDEX dashboard_bench_effective_at_idx
ON dashboard_bench_orders ((COALESCE(paid_at, created_at)))
WHERE archived_at IS NULL
  AND deleted_at IS NULL
  AND status IN ('paid','processing','shipped','completed');
-- Candidate covering index for the weight aggregate; replace the plain FK index.
DROP INDEX dashboard_bench_order_items_order_id_idx;
CREATE INDEX dashboard_bench_order_items_weight_cover_idx
  ON dashboard_bench_order_items(order_id) INCLUDE (weight_grams, quantity);
ANALYZE dashboard_bench_orders;
ANALYZE dashboard_bench_order_items;

\echo '=== Candidate index: amount aggregate ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
SELECT COALESCE(SUM(o.total_toman) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_sales_toman,
       COALESCE(SUM(o.total_toman) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
       ), 0)::text AS month_sales_toman
FROM dashboard_bench_orders o
WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND o.status IN ('paid','processing','shipped','completed')
  AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
  AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

\echo '=== Candidate index: weight aggregate ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
SELECT COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
       ), 0)::text AS today_weight_grams,
       COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
         WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
           AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month'
       ), 0)::text AS month_weight_grams
FROM dashboard_bench_orders o
JOIN dashboard_bench_order_items oi ON oi.order_id = o.id
WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND o.status IN ('paid','processing','shipped','completed')
  AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
  AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

ROLLBACK;
