-- Isolated PostgreSQL 13 regression for the dashboard effective-order-time index.
-- Synthetic data only. Verifies aggregate parity, measures write overhead,
-- and proves transactional rollback removes the candidate index.
\echo '=== Dashboard effective-time index: synthetic parity and write-cost test ==='
BEGIN;

CREATE TEMP TABLE dashboard_index_orders_before (
  bench_seq bigint NOT NULL UNIQUE,
  id uuid PRIMARY KEY,
  paid_at timestamptz,
  created_at timestamptz NOT NULL,
  status text NOT NULL,
  archived_at timestamptz,
  deleted_at timestamptz,
  total_toman bigint NOT NULL
) ON COMMIT DROP;

CREATE TEMP TABLE dashboard_index_orders_after
  (LIKE dashboard_index_orders_before INCLUDING ALL) ON COMMIT DROP;

CREATE TEMP TABLE dashboard_index_order_items (
  order_id uuid NOT NULL,
  weight_grams numeric(12,3) NOT NULL,
  quantity integer NOT NULL
) ON COMMIT DROP;

INSERT INTO dashboard_index_orders_before
SELECT g,
       md5(g::text)::uuid,
       CASE WHEN g % 5 = 0 THEN NULL
            ELSE now() - ((g % 100)::text || ' days')::interval + interval '1 hour' END,
       now() - ((g % 100)::text || ' days')::interval,
       CASE WHEN g % 12 < 6 THEN 'paid'
            WHEN g % 12 < 8 THEN 'processing'
            WHEN g % 12 = 8 THEN 'shipped'
            WHEN g % 12 = 9 THEN 'completed'
            WHEN g % 12 = 10 THEN 'pending'
            ELSE 'cancelled' END,
       CASE WHEN g % 97 = 0 THEN now() ELSE NULL END,
       CASE WHEN g % 131 = 0 THEN now() ELSE NULL END,
       100000 + (g % 900000)
FROM generate_series(1, 50000) AS g;

INSERT INTO dashboard_index_orders_after
SELECT * FROM dashboard_index_orders_before;

INSERT INTO dashboard_index_order_items
SELECT id, (bench_seq % 25 + 1)::numeric(12,3), (bench_seq % 3 + 1)::integer
FROM dashboard_index_orders_before;

CREATE INDEX dashboard_index_orders_effective_at_idx
ON dashboard_index_orders_after ((COALESCE(paid_at, created_at)))
WHERE archived_at IS NULL
  AND deleted_at IS NULL
  AND status IN ('paid','processing','shipped','completed');

ANALYZE dashboard_index_orders_before;
ANALYZE dashboard_index_orders_after;
ANALYZE dashboard_index_order_items;

DO $mahgold_parity$
DECLARE
  before_today_sales numeric;
  after_today_sales numeric;
  before_month_sales numeric;
  after_month_sales numeric;
  before_today_weight numeric;
  after_today_weight numeric;
  before_month_weight numeric;
  after_month_weight numeric;
BEGIN
  SELECT
    COALESCE(SUM(total_toman) FILTER (
      WHERE COALESCE(paid_at, created_at) >= date_trunc('day', now())
        AND COALESCE(paid_at, created_at) < date_trunc('day', now()) + interval '1 day'
    ), 0),
    COALESCE(SUM(total_toman), 0)
  INTO before_today_sales, before_month_sales
  FROM dashboard_index_orders_before
  WHERE archived_at IS NULL AND deleted_at IS NULL
    AND status IN ('paid','processing','shipped','completed')
    AND COALESCE(paid_at, created_at) >= date_trunc('month', now())
    AND COALESCE(paid_at, created_at) < date_trunc('month', now()) + interval '1 month';

  SELECT
    COALESCE(SUM(total_toman) FILTER (
      WHERE COALESCE(paid_at, created_at) >= date_trunc('day', now())
        AND COALESCE(paid_at, created_at) < date_trunc('day', now()) + interval '1 day'
    ), 0),
    COALESCE(SUM(total_toman), 0)
  INTO after_today_sales, after_month_sales
  FROM dashboard_index_orders_after
  WHERE archived_at IS NULL AND deleted_at IS NULL
    AND status IN ('paid','processing','shipped','completed')
    AND COALESCE(paid_at, created_at) >= date_trunc('month', now())
    AND COALESCE(paid_at, created_at) < date_trunc('month', now()) + interval '1 month';

  SELECT
    COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
      WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
        AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
    ), 0),
    COALESCE(SUM(oi.weight_grams * oi.quantity), 0)
  INTO before_today_weight, before_month_weight
  FROM dashboard_index_orders_before o
  JOIN dashboard_index_order_items oi ON oi.order_id = o.id
  WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
    AND o.status IN ('paid','processing','shipped','completed')
    AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
    AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

  SELECT
    COALESCE(SUM(oi.weight_grams * oi.quantity) FILTER (
      WHERE COALESCE(o.paid_at, o.created_at) >= date_trunc('day', now())
        AND COALESCE(o.paid_at, o.created_at) < date_trunc('day', now()) + interval '1 day'
    ), 0),
    COALESCE(SUM(oi.weight_grams * oi.quantity), 0)
  INTO after_today_weight, after_month_weight
  FROM dashboard_index_orders_after o
  JOIN dashboard_index_order_items oi ON oi.order_id = o.id
  WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
    AND o.status IN ('paid','processing','shipped','completed')
    AND COALESCE(o.paid_at, o.created_at) >= date_trunc('month', now())
    AND COALESCE(o.paid_at, o.created_at) < date_trunc('month', now()) + interval '1 month';

  IF before_today_sales IS DISTINCT FROM after_today_sales
     OR before_month_sales IS DISTINCT FROM after_month_sales
     OR before_today_weight IS DISTINCT FROM after_today_weight
     OR before_month_weight IS DISTINCT FROM after_month_weight THEN
    RAISE EXCEPTION 'dashboard aggregate parity mismatch: sales today %/% month %/%; weight today %/% month %/%',
      before_today_sales, after_today_sales, before_month_sales, after_month_sales,
      before_today_weight, after_today_weight, before_month_weight, after_month_weight;
  END IF;
END
$mahgold_parity$;

\echo '=== Write overhead baseline: INSERT without effective-time index ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
INSERT INTO dashboard_index_orders_before
SELECT g, md5(g::text)::uuid,
       now() - interval '1 day',
       now() - interval '2 days',
       'paid', NULL, NULL, 250000
FROM generate_series(50001, 52000) AS g;

\echo '=== Write overhead candidate: INSERT with effective-time index ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
INSERT INTO dashboard_index_orders_after
SELECT g, md5(g::text)::uuid,
       now() - interval '1 day',
       now() - interval '2 days',
       'paid', NULL, NULL, 250000
FROM generate_series(50001, 52000) AS g;

\echo '=== Write overhead baseline: UPDATE without effective-time index ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
UPDATE dashboard_index_orders_before
SET paid_at = paid_at + interval '1 minute'
WHERE bench_seq BETWEEN 50001 AND 52000;

\echo '=== Write overhead candidate: UPDATE with effective-time index ==='
EXPLAIN (ANALYZE, BUFFERS, SUMMARY, COSTS)
UPDATE dashboard_index_orders_after
SET paid_at = paid_at + interval '1 minute'
WHERE bench_seq BETWEEN 50001 AND 52000;

\echo '=== Rollback proof: candidate index exists before rollback ==='
DO $mahgold_index_exists$
BEGIN
  IF to_regclass('pg_temp.dashboard_index_orders_effective_at_idx') IS NULL THEN
    RAISE EXCEPTION 'candidate index was not created';
  END IF;
END
$mahgold_index_exists$;

ROLLBACK;

\echo '=== Rollback proof: candidate index no longer exists ==='
DO $mahgold_index_removed$
BEGIN
  IF to_regclass('pg_temp.dashboard_index_orders_effective_at_idx') IS NOT NULL THEN
    RAISE EXCEPTION 'candidate index survived transaction rollback';
  END IF;
END
$mahgold_index_removed$;
