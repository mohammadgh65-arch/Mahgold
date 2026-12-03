-- Stage 35: anonymous guest checkout bound to an active server-issued guest scope.
-- Raw guest tokens never enter PostgreSQL; only a 32-byte HMAC digest is accepted.
-- Manual-price products only until exact source pricing parity is approved.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.guest_checkout(
  p_token_digest bytea,
  p_idempotency_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_customer_note text,
  p_items jsonb
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_scope uuid;
  v_existing public.orders%ROWTYPE;
  v_fingerprint text;
  v_name text;
  v_phone text;
  v_address text;
  v_note text;
  v_order_id uuid;
  v_order_number bigint;
  v_subtotal bigint := 0;
  v_line bigint;
  v_product record;
  v_response jsonb;
  v_item_count integer := 0;
  v_locked_count integer := 0;
  v_distinct_count integer := 0;
  v_valid_quantities boolean := false;
  v_canonical_items jsonb;
BEGIN
  IF p_idempotency_key IS NULL OR p_token_digest IS NULL
     OR octet_length(p_token_digest) <> 32 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_identity' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_scope
  FROM mahgold_private.guest_scopes
  WHERE token_digest = p_token_digest
    AND key_version = 1
    AND revoked_at IS NULL
    AND expires_at > now()
  FOR SHARE;

  IF v_scope IS NULL THEN
    RAISE EXCEPTION 'guest_scope_required' USING ERRCODE = '28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-guest:' || v_scope::text, 0));

  v_name := btrim(COALESCE(p_customer_name, ''));
  v_phone := btrim(COALESCE(p_customer_phone, ''));
  v_address := btrim(COALESCE(p_shipping_address, ''));
  v_note := btrim(COALESCE(p_customer_note, ''));

  IF length(v_name) < 2 OR length(v_name) > 120
     OR v_phone !~ '^\+[1-9][0-9]{7,14}$'
     OR length(v_address) < 8 OR length(v_address) > 1000
     OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_contact' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS e(value)
    WHERE CASE
      WHEN jsonb_typeof(e.value) <> 'object' THEN true
      WHEN (SELECT count(*) FROM jsonb_object_keys(e.value)) <> 2 THEN true
      WHEN NOT (e.value ? 'productId') THEN true
      WHEN NOT (e.value ? 'quantity') THEN true
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer,
         count(DISTINCT x."productId")::integer,
         COALESCE(bool_and(COALESCE(x.quantity = trunc(x.quantity)
                    AND x.quantity BETWEEN 1 AND 99, false)), false)
  INTO v_item_count, v_distinct_count, v_valid_quantities
  FROM jsonb_to_recordset(p_items) AS x("productId" uuid, quantity numeric);

  IF v_item_count < 1 OR v_item_count > 50
     OR v_distinct_count <> v_item_count
     OR NOT v_valid_quantities THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object('productId', x."productId", 'quantity', x.quantity::integer)
    ORDER BY x."productId"
  )
  INTO v_canonical_items
  FROM jsonb_to_recordset(p_items) AS x("productId" uuid, quantity numeric);

  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0));

  v_fingerprint := encode(digest(convert_to(jsonb_build_object(
    'customer_name', v_name,
    'customer_phone', v_phone,
    'shipping_address', v_address,
    'customer_note', v_note,
    'shipping_toman', 0,
    'items', v_canonical_items,
    'contract_version', 1
  )::text, 'UTF8'), 'sha256'), 'hex');

  SELECT * INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.customer_id IS NOT NULL
       OR v_existing.guest_scope_id IS DISTINCT FROM v_scope
       OR v_existing.idempotency_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_existing.idempotency_response || jsonb_build_object('replayed', true);
  END IF;

  -- Product locks are always acquired in canonical UUID order before any stock write.
  PERFORM 1
  FROM public.products p
  JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
    ON x."productId" = p.id
  ORDER BY p.id
  FOR UPDATE OF p;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, p.is_active, x.quantity
    FROM public.products p
    JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
      ON x."productId" = p.id
    ORDER BY p.id
  LOOP
    IF v_product.pricing_mode <> 'manual' THEN
      RAISE EXCEPTION 'auto_pricing_parity_unverified' USING ERRCODE = '0A000';
    END IF;
    IF v_product.is_active IS FALSE OR v_product.price_toman <= 0 THEN
      RAISE EXCEPTION 'product_unavailable_or_unpriced' USING ERRCODE = 'P0002';
    END IF;
    IF v_product.stock < v_product.quantity THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;

    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;
    IF v_line <= 0 OR v_subtotal > 9223372036854775807::bigint - v_line THEN
      RAISE EXCEPTION 'checkout_amount_overflow' USING ERRCODE = '22003';
    END IF;
    v_subtotal := v_subtotal + v_line;
    v_locked_count := v_locked_count + 1;
  END LOOP;

  IF v_locked_count <> v_item_count THEN
    RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.orders(
    customer_id, guest_scope_id, customer_name, customer_phone, customer_email,
    shipping_address, customer_note, status, currency,
    subtotal_toman, shipping_toman, total_toman,
    idempotency_key, idempotency_fingerprint
  ) VALUES (
    NULL, v_scope, v_name, v_phone, NULL,
    v_address, v_note, 'pending', 'تومان',
    v_subtotal, 0, v_subtotal,
    p_idempotency_key, v_fingerprint
  )
  RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, x.quantity
    FROM public.products p
    JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
      ON x."productId" = p.id
    ORDER BY p.id
  LOOP
    UPDATE public.products
      SET stock = stock - v_product.quantity
      WHERE id = v_product.id AND stock >= v_product.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;

    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;

    INSERT INTO public.order_items(
      order_id, product_id, product_name, category, weight_grams, karat,
      quantity, unit_price_toman, line_total_toman, pricing_mode,
      gold_rate_toman, gold_value_toman, labor_toman,
      seller_profit_toman, commission_toman, vat_toman, pricing_breakdown
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.category,
      v_product.weight_grams, v_product.karat, v_product.quantity,
      v_product.price_toman, v_line, 'manual',
      NULL, NULL, NULL, NULL, NULL, NULL,
      jsonb_build_object('pricing_mode','manual','source_price_toman',v_product.price_toman)
    );

    INSERT INTO public.inventory_reservations(
      order_id, product_id, quantity, status, expires_at
    ) VALUES (
      v_order_id, v_product.id, v_product.quantity, 'reserved', now() + interval '15 minutes'
    );
  END LOOP;

  v_response := jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'currency', 'تومان',
    'subtotal_toman', v_subtotal,
    'shipping_toman', 0,
    'total_toman', v_subtotal,
    'replayed', false
  );
  UPDATE public.orders SET idempotency_response = v_response WHERE id = v_order_id;
  RETURN v_response;
END;
$$;

ALTER FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
