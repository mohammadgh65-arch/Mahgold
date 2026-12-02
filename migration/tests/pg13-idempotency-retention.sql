-- Stage 29: schema-level idempotency retention contract.
-- Read-only checks against disposable PostgreSQL 13 CI schema.
\set ON_ERROR_STOP on
DO $$
DECLARE
  index_definition text;
BEGIN
  SELECT indexdef INTO index_definition
  FROM pg_indexes
  WHERE schemaname = 'public' AND tablename = 'orders'
    AND indexname = 'orders_idempotency_key_uidx';

  IF index_definition IS NULL
     OR index_definition NOT ILIKE '%UNIQUE INDEX%'
     OR index_definition NOT ILIKE '%(idempotency_key)%'
     OR index_definition NOT ILIKE '%WHERE (idempotency_key IS NOT NULL)%' THEN
    RAISE EXCEPTION 'partial unique idempotency index is missing or changed: %', index_definition;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'idempotency_fingerprint'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'idempotency_response'
  ) THEN
    RAISE EXCEPTION 'durable idempotency fingerprint/response columns are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'archived_at'
  ) OR NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders' AND column_name = 'deleted_at'
  ) THEN
    RAISE EXCEPTION 'order soft archive/delete markers are missing';
  END IF;

  -- No TTL/expiry column or scheduled cleanup is defined for order idempotency.
  -- This is intentional until an approved business/privacy retention period exists.
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'orders'
      AND column_name IN ('idempotency_expires_at','idempotency_purge_at')
  ) THEN
    RAISE EXCEPTION 'unexpected automatic idempotency expiry field introduced without policy review';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public','mahgold_private')
      AND (p.proname ILIKE '%idempotency%cleanup%' OR p.proname ILIKE '%purge%idempotency%')
  ) THEN
    RAISE EXCEPTION 'idempotency cleanup routine exists without an approved retention policy';
  END IF;
END $$;
