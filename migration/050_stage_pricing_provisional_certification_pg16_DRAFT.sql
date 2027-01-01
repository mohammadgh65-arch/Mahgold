-- Stage-only provisional certification for PostgreSQL 16, using the recovered 2026-12-04 pricing trigger snapshot.
-- Owner approval recorded 2026-12-24. This does NOT certify current Production source semantics.
-- Apply only to mahgoldi_mahgold_stage or disposable mahgold_ci. Manual quote/handoff writes remain MFA-gated.
BEGIN;

DO $pricing_cert_preflight$
DECLARE
  v_required text[] := ARRAY[
    'public.products',
    'public.market_quotes',
    'public.store_settings',
    'mahgold_private.market_quote_history',
    'mahgold_private.quote_pricing_batch_audit',
    'mahgold_private.product_price_provenance',
    'mahgold_private.provider_handoff_authorizations',
    'mahgold_private.provider_handoff_audit',
    'mahgold_private.manual_quote_audit',
    'mahgold_private.product_admin_price_history',
    'mahgold_private.provider_health_state'
  ];
  v_name text;
  v_step_up_not_null boolean;
  v_function_def text;
BEGIN
  IF current_database() NOT IN ('mahgoldi_mahgold_stage','mahgold_ci') THEN
    RAISE EXCEPTION 'STOP: provisional pricing certification is Stage/CI-only';
  END IF;
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'STOP: PostgreSQL 16 is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_stage' AND NOT rolsuper)
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_api' AND NOT rolsuper) THEN
    RAISE EXCEPTION 'STOP: expected restricted Stage roles are missing';
  END IF;

  FOREACH v_name IN ARRAY v_required LOOP
    IF to_regclass(v_name) IS NULL THEN
      RAISE EXCEPTION 'STOP: required pricing relation is missing: %', v_name;
    END IF;
  END LOOP;

  IF to_regprocedure('mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)') IS NULL
     OR to_regprocedure('mahgold_private.reprice_products_for_quote(bigint,bigint)') IS NULL
     OR to_regprocedure('mahgold_private.admin_save_product(text,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)') IS NULL
     OR to_regprocedure('mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: required atomic pricing or MFA-gated mutation function is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
      AND a.attname='session_id' AND a.attnum>0 AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'STOP: provider handoff session binding column is missing';
  END IF;

  SELECT a.attnotnull INTO v_step_up_not_null
  FROM pg_attribute a
  WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
    AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
  IF v_step_up_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOP: provider handoff must retain mandatory MFA step_up_id';
  END IF;

  SELECT a.attnotnull INTO v_step_up_not_null
  FROM pg_attribute a
  WHERE a.attrelid='mahgold_private.manual_quote_audit'::regclass
    AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
  IF v_step_up_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOP: manual quote audit must retain mandatory MFA step_up_id';
  END IF;

  SELECT pg_get_functiondef(
    'mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)'::regprocedure
  ) INTO v_function_def;
  IF position('admin_step_up' IN v_function_def)=0
     OR position('market_quotes.write' IN v_function_def)=0 THEN
    RAISE EXCEPTION 'STOP: manual quote function does not enforce Step-up MFA';
  END IF;

  SELECT pg_get_functiondef(
    'mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)'::regprocedure
  ) INTO v_function_def;
  IF position('admin_step_up' IN v_function_def)=0
     OR position('market_quotes.write' IN v_function_def)=0 THEN
    RAISE EXCEPTION 'STOP: provider handoff function does not enforce Step-up MFA';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.products','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.market_quote_history','SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.product_price_provenance','SELECT') THEN
    RAISE EXCEPTION 'STOP: API runtime role has direct table privileges outside the security-definer contract';
  END IF;

  IF NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)','EXECUTE')
     OR NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.admin_save_product(text,text,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'STOP: API runtime role lacks required security-definer function execution';
  END IF;
END
$pricing_cert_preflight$;

CREATE TABLE IF NOT EXISTS mahgold_private.pricing_reconciliation_certifications (
  certificate_key text PRIMARY KEY
    CHECK (certificate_key='talasanj-gold18-stage-20261204-provisional'),
  provider text NOT NULL CHECK (provider='talasanj'),
  symbol text NOT NULL CHECK (symbol='gold_18k'),
  status text NOT NULL
    CHECK (status IN ('provisional_owner_approved','revoked')),
  source_snapshot_date date NOT NULL,
  backup_restore_workflow_run_id bigint NOT NULL,
  selected_backup_run_id bigint NOT NULL,
  source_functions_blob_sha1 text NOT NULL CHECK (source_functions_blob_sha1 ~ '^[0-9a-f]{40}$'),
  parity_test_blob_sha1 text NOT NULL CHECK (parity_test_blob_sha1 ~ '^[0-9a-f]{40}$'),
  parity_workflow_run_id bigint NOT NULL,
  pg13_workflow_run_id bigint NOT NULL,
  quote_trigger_vectors integer NOT NULL CHECK (quote_trigger_vectors=512),
  product_trigger_vectors integer NOT NULL CHECK (product_trigger_vectors=512),
  mismatch_count integer NOT NULL CHECK (mismatch_count=0),
  approval_scope text NOT NULL CHECK (approval_scope='stage_only'),
  approval_basis text NOT NULL CHECK (length(btrim(approval_basis)) >= 40),
  approved_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  revoked_at timestamptz,
  CHECK ((status='revoked') = (revoked_at IS NOT NULL))
);

ALTER TABLE mahgold_private.pricing_reconciliation_certifications
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.pricing_reconciliation_certifications
  FROM PUBLIC,mahgoldi_mahgold_api;

-- This row records the project owner's explicit, temporary Stage-only approval.
-- ON CONFLICT DO NOTHING is intentional: rerunning this migration never reactivates a revoked certificate.
INSERT INTO mahgold_private.pricing_reconciliation_certifications (
  certificate_key,provider,symbol,status,source_snapshot_date,
  backup_restore_workflow_run_id,selected_backup_run_id,
  source_functions_blob_sha1,parity_test_blob_sha1,
  parity_workflow_run_id,pg13_workflow_run_id,
  quote_trigger_vectors,product_trigger_vectors,mismatch_count,
  approval_scope,approval_basis
) VALUES (
  'talasanj-gold18-stage-20261204-provisional',
  'talasanj','gold_18k','provisional_owner_approved',DATE '2026-12-04',
  47326331032,47269095546,
  '2cefc472923659365c4902839dc2b20f55099527',
  'ad43c54bfdcd4f63163ec568905fa31e7f854474',
  51540641600,51540641642,
  512,512,0,
  'stage_only',
  'Project owner explicitly approved the 2026-12-04 recovered backup snapshot as a temporary and limited basis for Stage pricing activation on 2026-12-24.'
) ON CONFLICT (certificate_key) DO NOTHING;

CREATE OR REPLACE FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, mahgold_private
AS $function$
  SELECT current_database() = 'mahgoldi_mahgold_stage'
     AND EXISTS (
       SELECT 1
       FROM mahgold_private.pricing_reconciliation_certifications c
       WHERE c.certificate_key='talasanj-gold18-stage-20261204-provisional'
         AND c.provider='talasanj'
         AND c.symbol='gold_18k'
         AND c.status='provisional_owner_approved'
         AND c.source_snapshot_date=DATE '2026-12-04'
         AND c.backup_restore_workflow_run_id=47326331032
         AND c.selected_backup_run_id=47269095546
         AND c.source_functions_blob_sha1='2cefc472923659365c4902839dc2b20f55099527'
         AND c.parity_test_blob_sha1='ad43c54bfdcd4f63163ec568905fa31e7f854474'
         AND c.parity_workflow_run_id=51540641600
         AND c.pg13_workflow_run_id=51540641642
         AND c.quote_trigger_vectors=512
         AND c.product_trigger_vectors=512
         AND c.mismatch_count=0
         AND c.approval_scope='stage_only'
         AND c.revoked_at IS NULL
     );
$function$;

ALTER FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  TO mahgoldi_mahgold_api;

COMMENT ON TABLE mahgold_private.pricing_reconciliation_certifications IS
  'Owner-approved, auditable pricing parity certificates. Provisional certificates are Stage-only and can be revoked by the database owner.';

COMMIT;
