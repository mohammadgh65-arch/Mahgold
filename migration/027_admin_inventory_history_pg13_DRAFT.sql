-- Stage 45: administrator read-only inventory adjustment history.
-- PostgreSQL 13 compatible. Draft only; apply exclusively to disposable PostgreSQL CI.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_list_inventory_adjustments(
  p_session_digest text,
  p_product_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 50,
  p_offset integer DEFAULT 0
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_now timestamptz := transaction_timestamp();
  v_total bigint;
  v_items jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_limit IS NULL OR p_limit NOT BETWEEN 1 AND 100
     OR p_offset IS NULL OR p_offset NOT BETWEEN 0 AND 100000 THEN
    RAISE EXCEPTION 'invalid_inventory_history_request' USING ERRCODE='22023';
  END IF;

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

  SELECT count(*) INTO v_total
  FROM mahgold_private.inventory_adjustment_audit x
  WHERE p_product_id IS NULL OR x.product_id=p_product_id;

  SELECT COALESCE(jsonb_agg(to_jsonb(q) ORDER BY q.created_at DESC,q.adjustment_id DESC),'[]'::jsonb)
  INTO v_items
  FROM (
    SELECT x.id AS adjustment_id,x.product_id,p.name AS product_name,
      x.admin_user_id,u.email AS admin_email,x.delta_units,
      x.stock_before,x.stock_after,x.reason,x.created_at
    FROM mahgold_private.inventory_adjustment_audit x
    JOIN public.products p ON p.id=x.product_id
    JOIN public.app_users u ON u.id=x.admin_user_id
    WHERE p_product_id IS NULL OR x.product_id=p_product_id
    ORDER BY x.created_at DESC,x.id DESC
    LIMIT p_limit OFFSET p_offset
  ) q;

  RETURN jsonb_build_object(
    'items',v_items,'total',v_total,'limit',p_limit,'offset',p_offset,
    'has_more',(p_offset::bigint+p_limit::bigint)<v_total
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_list_inventory_adjustments(text,uuid,integer,integer)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_inventory_adjustments(text,uuid,integer,integer)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_inventory_adjustments(text,uuid,integer,integer)
  TO mahgoldi_mahgold_api;

COMMIT;
