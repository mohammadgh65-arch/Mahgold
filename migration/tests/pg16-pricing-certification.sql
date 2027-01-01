-- PostgreSQL 16 certification migration regression.
-- Runs only against disposable mahgold_ci; never opens the Stage pricing gate.
DO $pg16_pricing_certificate_test$
DECLARE
  v_owner text;
BEGIN
  IF current_database() <> 'mahgold_ci' THEN
    RAISE EXCEPTION 'test must run only in disposable mahgold_ci';
  END IF;
  IF current_setting('server_version_num')::integer < 160000
     OR current_setting('server_version_num')::integer >= 170000 THEN
    RAISE EXCEPTION 'test requires PostgreSQL 16';
  END IF;

  IF to_regclass('mahgold_private.pricing_reconciliation_certifications') IS NULL
     OR to_regprocedure('mahgold_private.talasanj_pricing_reconciliation_is_certified()') IS NULL THEN
    RAISE EXCEPTION 'PG16 certification objects are missing';
  END IF;

  SELECT pg_get_userbyid(c.relowner)
    INTO v_owner
  FROM pg_class c
  WHERE c.oid='mahgold_private.pricing_reconciliation_certifications'::regclass;
  IF v_owner <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'certificate table owner mismatch: %', v_owner;
  END IF;

  SELECT pg_get_userbyid(p.proowner)
    INTO v_owner
  FROM pg_proc p
  WHERE p.oid='mahgold_private.talasanj_pricing_reconciliation_is_certified()'::regprocedure;
  IF v_owner <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'certificate predicate owner mismatch: %', v_owner;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM mahgold_private.pricing_reconciliation_certifications
    WHERE certificate_key='talasanj-gold18-stage-20261204-provisional'
      AND status='provisional_owner_approved'
      AND source_snapshot_date=DATE '2026-12-04'
      AND backup_restore_workflow_run_id=47326331032
      AND selected_backup_run_id=47269095546
      AND source_functions_blob_sha1='2cefc472923659365c4902839dc2b20f55099527'
      AND parity_test_blob_sha1='ad43c54bfdcd4f63163ec568905fa31e7f854474'
      AND parity_workflow_run_id=51540641600
      AND pg13_workflow_run_id=51540641642
      AND quote_trigger_vectors=512
      AND product_trigger_vectors=512
      AND mismatch_count=0
      AND approval_scope='stage_only'
      AND revoked_at IS NULL
  ) THEN
    RAISE EXCEPTION 'expected provisional Stage-only certificate row is missing';
  END IF;

  IF mahgold_private.talasanj_pricing_reconciliation_is_certified() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'PG16 disposable CI database unexpectedly opened the Stage pricing gate';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api',
       'mahgold_private.pricing_reconciliation_certifications','SELECT') THEN
    RAISE EXCEPTION 'API role can read the private certification table directly';
  END IF;
  IF NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.talasanj_pricing_reconciliation_is_certified()','EXECUTE') THEN
    RAISE EXCEPTION 'API role cannot execute the safe certification predicate';
  END IF;
END
$pg16_pricing_certificate_test$;

SET ROLE mahgoldi_mahgold_api;
DO $api_gate_test$
BEGIN
  IF mahgold_private.talasanj_pricing_reconciliation_is_certified() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'API role observed an open pricing gate in disposable CI';
  END IF;
END
$api_gate_test$;
RESET ROLE;
