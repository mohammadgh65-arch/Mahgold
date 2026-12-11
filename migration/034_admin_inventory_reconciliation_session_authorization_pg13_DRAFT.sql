-- Stage 40R: inventory reconciliation uses the authenticated one-hour admin session.
-- Forward-only; PostgreSQL 13 compatible; isolated CI only until separately approved.
BEGIN;
ALTER TABLE mahgold_private.inventory_reconciliation_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
CREATE OR REPLACE FUNCTION mahgold_private.admin_reconcile_inventory(
  p_session_digest text,
  p_step_up_digest text DEFAULT NULL,
  p_apply boolean DEFAULT false,
  p_batch_size integer DEFAULT 100
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_session_id uuid;
  v_issue_count integer;
  v_worker_result jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500
     OR p_apply IS NULL THEN
    RAISE EXCEPTION 'invalid_inventory_reconciliation_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id,s.id INTO v_admin,v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at > now() AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;
  SELECT count(*)::integer INTO v_issue_count
  FROM mahgold_private.inventory_reconciliation_report;
  IF NOT p_apply THEN
    RETURN jsonb_build_object('applied',false,'issue_count',v_issue_count,
      'report_view','mahgold_private.inventory_reconciliation_report',
      'repair_policy','only expired pending/awaiting and cancelled/payment_failed reservations are auto-released; all other anomalies require manual review');
  END IF;
  v_worker_result := mahgold_private.release_expired_reservations(p_batch_size);
  INSERT INTO mahgold_private.inventory_reconciliation_audit(
    admin_user_id,session_id,applied,batch_size,issue_count_before,worker_result
  ) VALUES(v_admin,v_session_id,true,p_batch_size,v_issue_count,v_worker_result);
  RETURN jsonb_build_object('applied',true,'issue_count_before',v_issue_count,
    'worker_result',v_worker_result,
    'remaining_issue_count',(SELECT count(*)::integer FROM mahgold_private.inventory_reconciliation_report));
END;
$$;
ALTER TABLE mahgold_private.inventory_reconciliation_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.inventory_reconciliation_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) TO mahgoldi_mahgold_api;
COMMIT;
