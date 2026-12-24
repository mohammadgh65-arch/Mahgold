-- Certification gate regression. Runs on disposable mahgold_ci and Stage.
DO $pricing_certificate_test$
BEGIN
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
    RAISE EXCEPTION 'expected provisional owner-approved certificate row is missing';
  END IF;

  IF current_database()='mahgoldi_mahgold_stage' THEN
    IF mahgold_private.talasanj_pricing_reconciliation_is_certified() IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'Stage database did not recognize the active provisional certificate';
    END IF;
  ELSE
    IF mahgold_private.talasanj_pricing_reconciliation_is_certified() IS DISTINCT FROM false THEN
      RAISE EXCEPTION 'non-Stage database unexpectedly opened the pricing gate';
    END IF;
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
$pricing_certificate_test$;

BEGIN;
UPDATE mahgold_private.pricing_reconciliation_certifications
SET status='revoked',revoked_at=clock_timestamp()
WHERE certificate_key='talasanj-gold18-stage-20261204-provisional';
DO $revocation_test$
BEGIN
  IF mahgold_private.talasanj_pricing_reconciliation_is_certified() IS DISTINCT FROM false THEN
    RAISE EXCEPTION 'revoked provisional certificate did not close the pricing gate';
  END IF;
END
$revocation_test$;
ROLLBACK;
