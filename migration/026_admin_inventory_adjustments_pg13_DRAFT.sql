-- Stage 44: MFA-gated atomic administrator stock adjustments with an immutable ledger.
-- PostgreSQL 13 compatible. Draft only; apply exclusively to disposable PostgreSQL CI.
-- products.stock is AVAILABLE stock: reservation creation already decrements it.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.inventory_adjustment_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE
    REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  delta_units integer NOT NULL CHECK (delta_units <> 0),
  stock_before integer NOT NULL CHECK (stock_before >= 0),
  stock_after integer NOT NULL CHECK (stock_after >= 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (stock_after::bigint = stock_before::bigint + delta_units::bigint)
);

CREATE INDEX IF NOT EXISTS inventory_adjustment_audit_product_created_idx
  ON mahgold_private.inventory_adjustment_audit(product_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS inventory_adjustment_audit_admin_created_idx
  ON mahgold_private.inventory_adjustment_audit(admin_user_id, created_at DESC, id DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_adjust_inventory(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_delta_units integer,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_step_up_id uuid;
  v_stock_before integer;
  v_stock_after bigint;
  v_reason text;
  v_audit_id bigint;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_product_id IS NULL OR p_delta_units IS NULL OR p_delta_units = 0
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_inventory_adjustment_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Serialize against reservations and other stock changes on this product.
  SELECT stock INTO v_stock_before
  FROM public.products
  WHERE id=p_product_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
  END IF;

  v_stock_after := v_stock_before::bigint + p_delta_units::bigint;
  IF v_stock_after < 0 OR v_stock_after > 2147483647 THEN
    RAISE EXCEPTION 'inventory_adjustment_out_of_range' USING ERRCODE='22023';
  END IF;

  -- A proof is consumed once, in the same transaction as the stock and ledger writes.
  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin
    AND proof_digest=p_step_up_digest
    AND action_scope='inventory.adjust'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;

  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  UPDATE public.products
  SET stock=v_stock_after::integer
  WHERE id=p_product_id;

  INSERT INTO mahgold_private.inventory_adjustment_audit(
    admin_user_id,product_id,step_up_id,delta_units,
    stock_before,stock_after,reason,created_at
  ) VALUES (
    v_admin,p_product_id,v_step_up_id,p_delta_units,
    v_stock_before,v_stock_after::integer,v_reason,v_now
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'adjustment_id',v_audit_id,
    'product_id',p_product_id,
    'delta_units',p_delta_units,
    'stock_before',v_stock_before,
    'stock_after',v_stock_after,
    'reason',v_reason,
    'created_at',v_now
  );
END;
$$;

ALTER TABLE mahgold_private.inventory_adjustment_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_adjust_inventory(text,text,uuid,integer,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.inventory_adjustment_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON SEQUENCE mahgold_private.inventory_adjustment_audit_id_seq
  FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_adjust_inventory(text,text,uuid,integer,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_adjust_inventory(text,text,uuid,integer,text)
  TO mahgoldi_mahgold_api;

COMMIT;
