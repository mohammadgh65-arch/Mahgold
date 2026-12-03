-- Stage 40: inventory reconciliation report and MFA-gated safe repair.
-- PostgreSQL 13 compatible. Apply only in the isolated staging pipeline.
-- Stock is decremented when a reservation is created. Therefore products.stock is
-- AVAILABLE stock, not physical/on-hand stock; reservation sums must never be
-- blindly added to stock or compared as if they were a complete stock ledger.
BEGIN;

CREATE OR REPLACE VIEW mahgold_private.inventory_reconciliation_report AS
SELECT
  r.id AS reservation_id,
  r.order_id,
  r.product_id,
  o.status AS order_status,
  r.status AS reservation_status,
  r.quantity,
  r.expires_at,
  CASE
    WHEN o.id IS NULL THEN 'orphan_order'
    WHEN p.id IS NULL THEN 'orphan_product'
    WHEN r.status = 'reserved'
      AND o.status IN ('cancelled','payment_failed') THEN 'reserved_on_terminal_order'
    WHEN r.status = 'reserved'
      AND o.status IN ('paid','processing','shipped','completed') THEN 'reserved_on_finalized_order'
    WHEN r.status = 'reserved'
      AND r.expires_at <= now()
      AND o.status IN ('pending','awaiting_payment') THEN 'overdue_reservation'
    WHEN r.status = 'expired'
      AND o.status IN ('pending','awaiting_payment') THEN 'expired_order_not_cancelled'
    WHEN r.status = 'consumed'
      AND o.status NOT IN ('paid','processing','shipped','completed') THEN 'consumed_on_nonfinal_order'
    ELSE NULL
  END AS issue_code,
  CASE
    WHEN o.id IS NULL OR p.id IS NULL THEN 'manual_review'
    WHEN r.status = 'reserved'
      AND o.status IN ('cancelled','payment_failed') THEN 'safe_release'
    WHEN r.status = 'reserved'
      AND o.status IN ('pending','awaiting_payment')
      AND r.expires_at <= now() THEN 'safe_expiry_release'
    WHEN r.status = 'expired'
      AND o.status IN ('pending','awaiting_payment') THEN 'manual_review'
    ELSE 'manual_review'
  END AS recommended_action
FROM public.inventory_reservations r
LEFT JOIN public.orders o ON o.id = r.order_id
LEFT JOIN public.products p ON p.id = r.product_id
WHERE
  o.id IS NULL
  OR p.id IS NULL
  OR (r.status = 'reserved' AND o.status IN ('cancelled','payment_failed','paid','processing','shipped','completed'))
  OR (r.status = 'reserved' AND r.expires_at <= now() AND o.status IN ('pending','awaiting_payment'))
  OR (r.status = 'expired' AND o.status IN ('pending','awaiting_payment'))
  OR (r.status = 'consumed' AND o.status NOT IN ('paid','processing','shipped','completed'));

CREATE TABLE IF NOT EXISTS mahgold_private.inventory_reconciliation_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  applied boolean NOT NULL,
  batch_size integer NOT NULL CHECK (batch_size BETWEEN 1 AND 500),
  issue_count_before integer NOT NULL CHECK (issue_count_before >= 0),
  worker_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION mahgold_private.admin_reconcile_inventory(
  p_session_digest text,
  p_step_up_digest text DEFAULT NULL,
  p_apply boolean DEFAULT false,
  p_batch_size integer DEFAULT 100
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof_id uuid;
  v_issue_count integer;
  v_worker_result jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500
     OR p_apply IS NULL THEN
    RAISE EXCEPTION 'invalid_inventory_reconciliation_request' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT count(*)::integer INTO v_issue_count
  FROM mahgold_private.inventory_reconciliation_report;

  IF NOT p_apply THEN
    RETURN jsonb_build_object(
      'applied', false,
      'issue_count', v_issue_count,
      'report_view', 'mahgold_private.inventory_reconciliation_report',
      'repair_policy', 'only expired pending/awaiting and cancelled/payment_failed reservations are auto-released; all other anomalies require manual review'
    );
  END IF;

  IF p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'inventory.reconcile'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  -- Existing worker takes order -> product (UUID order) -> reservation locks,
  -- and updates stock only when a reserved row makes its one-way terminal transition.
  v_worker_result := mahgold_private.release_expired_reservations(p_batch_size);

  INSERT INTO mahgold_private.inventory_reconciliation_audit(
    admin_user_id, applied, batch_size, issue_count_before, worker_result
  ) VALUES (v_admin, true, p_batch_size, v_issue_count, v_worker_result);

  RETURN jsonb_build_object(
    'applied', true,
    'issue_count_before', v_issue_count,
    'worker_result', v_worker_result,
    'remaining_issue_count', (SELECT count(*)::integer FROM mahgold_private.inventory_reconciliation_report)
  );
END;
$$;

ALTER VIEW mahgold_private.inventory_reconciliation_report OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.inventory_reconciliation_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.inventory_reconciliation_report FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON TABLE mahgold_private.inventory_reconciliation_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) TO mahgoldi_mahgold_api;

COMMIT;
