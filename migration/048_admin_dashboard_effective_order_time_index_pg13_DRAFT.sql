-- DRAFT ONLY: administrator dashboard effective-order-time index.
-- Target: mahgoldi_mahgold_stage only. Never run on production.
-- This file is intentionally NOT included in the protected Stage installer.
-- Run as the owner of public.orders, outside an explicit transaction:
--   psql -v ON_ERROR_STOP=1 -f migration/048_admin_dashboard_effective_order_time_index_pg13_DRAFT.sql
--
-- Concurrent build avoids holding a long ACCESS EXCLUSIVE lock on the live orders table.
-- Rollback (also outside a transaction):
--   DROP INDEX CONCURRENTLY IF EXISTS public.orders_active_admin_effective_at_idx;
--
-- The index predicate and expression must remain aligned with
-- /admin/dashboard/summary in migration/api-v2/admin-business.js.

DO $mahgold_preflight$
DECLARE
  v_owner text;
BEGIN
  IF current_database() <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'STOP: wrong database %, expected mahgoldi_mahgold_stage', current_database();
  END IF;

  SELECT pg_catalog.pg_get_userbyid(c.relowner)
    INTO v_owner
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'orders' AND c.relkind IN ('r','p');

  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'STOP: public.orders does not exist';
  END IF;
  IF current_user <> v_owner THEN
    RAISE EXCEPTION 'STOP: connect/set role as orders owner %, current_user is %', v_owner, current_user;
  END IF;
END
$mahgold_preflight$;

CREATE INDEX CONCURRENTLY IF NOT EXISTS orders_active_admin_effective_at_idx
ON public.orders ((COALESCE(paid_at, created_at)))
WHERE archived_at IS NULL
  AND deleted_at IS NULL
  AND status IN ('paid','processing','shipped','completed');

DO $mahgold_verify$
DECLARE
  v_valid boolean;
  v_ready boolean;
  v_definition text;
BEGIN
  SELECT i.indisvalid, i.indisready, pg_catalog.pg_get_indexdef(i.indexrelid)
    INTO v_valid, v_ready, v_definition
  FROM pg_catalog.pg_index i
  JOIN pg_catalog.pg_class idx ON idx.oid = i.indexrelid
  JOIN pg_catalog.pg_namespace n ON n.oid = idx.relnamespace
  WHERE n.nspname = 'public'
    AND idx.relname = 'orders_active_admin_effective_at_idx';

  IF NOT FOUND OR NOT v_valid OR NOT v_ready
     OR v_definition NOT ILIKE '%COALESCE(paid_at, created_at)%'
     OR v_definition NOT ILIKE '%archived_at IS NULL%'
     OR v_definition NOT ILIKE '%deleted_at IS NULL%'
     OR v_definition NOT ILIKE '%status%'
  THEN
    RAISE EXCEPTION 'STOP: dashboard effective-time index is missing, invalid, or has an unexpected definition: %', v_definition;
  END IF;
END
$mahgold_verify$;
