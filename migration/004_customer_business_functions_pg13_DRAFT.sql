-- Stage 32-33: customer-scoped business read/write functions.
-- SECURITY DEFINER functions keep mahgoldi_mahgold_api away from direct cart/order table DML.
-- Apply only after 001-003 on the disposable PostgreSQL 13 staging database.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.resolve_customer_session(p_token_digest text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
  SELECT u.id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'customer'
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_snapshot(p_token_digest text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_cart jsonb;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'productId', c.product_id, 'quantity', c.quantity,
    'product', jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category,
      'imageUrl', p.image_url, 'weightGrams', p.weight_grams, 'karat', p.karat,
      'priceToman', p.price_toman, 'isActive', p.is_active)
  ) ORDER BY c.created_at), '[]'::jsonb)
  INTO v_cart
  FROM public.customer_cart_items c
  JOIN public.products p ON p.id = c.product_id
  WHERE c.user_id = v_user;
  RETURN v_cart;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_set(
  p_token_digest text, p_product_id uuid, p_quantity integer
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_product public.products%ROWTYPE;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99 THEN
    RAISE EXCEPTION 'invalid_cart_quantity' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND is_active = true FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.customer_cart_items(user_id, product_id, quantity)
  VALUES(v_user, p_product_id, p_quantity)
  ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now();
  RETURN mahgold_private.customer_cart_snapshot(p_token_digest);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_remove(
  p_token_digest text, p_product_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));
  DELETE FROM public.customer_cart_items WHERE user_id = v_user AND product_id = p_product_id;
  RETURN mahgold_private.customer_cart_snapshot(p_token_digest);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_orders_snapshot(p_token_digest text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_orders jsonb;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  SELECT COALESCE(jsonb_agg(order_doc ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT o.created_at,
      jsonb_build_object(
        'id', o.id, 'orderNumber', o.order_number, 'status', o.status,
        'customerName', o.customer_name, 'customerPhone', o.customer_phone,
        'shippingAddress', o.shipping_address, 'customerNote', o.customer_note,
        'currency', o.currency, 'subtotalToman', o.subtotal_toman,
        'shippingToman', o.shipping_toman, 'totalToman', o.total_toman,
        'createdAt', o.created_at, 'updatedAt', o.updated_at,
        'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'productName', i.product_name, 'category', i.category,
          'weightGrams', i.weight_grams, 'karat', i.karat,
          'quantity', i.quantity, 'unitPriceToman', i.unit_price_toman,
          'lineTotalToman', i.line_total_toman
        ) ORDER BY i.created_at) FROM public.order_items i WHERE i.order_id = o.id), '[]'::jsonb),
        'statusHistory', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'status', e.status, 'note', e.note, 'createdAt', e.created_at
        ) ORDER BY e.created_at) FROM public.order_status_events e WHERE e.order_id = o.id), '[]'::jsonb)
      ) AS order_doc
    FROM public.orders o
    WHERE o.customer_id = v_user AND o.guest_scope_id IS NULL
      AND o.archived_at IS NULL AND o.deleted_at IS NULL
  ) owned;
  RETURN v_orders;
END;
$$;

ALTER FUNCTION mahgold_private.resolve_customer_session(text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_snapshot(text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_remove(text,uuid) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_orders_snapshot(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON FUNCTION mahgold_private.resolve_customer_session(text) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_snapshot(text) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_remove(text,uuid) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_orders_snapshot(text) FROM PUBLIC, mahgoldi_mahgold_api;

GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_snapshot(text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_remove(text,uuid) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_orders_snapshot(text) TO mahgoldi_mahgold_api;

COMMIT;
