-- Stage 34: authenticated customer checkout, manual-price only until source parity is proven.
-- Atomic order + item snapshots + inventory decrement/reservation + idempotency response.
-- Apply only after migrations 001-004 on disposable PostgreSQL 13 CI.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.customer_checkout(
  p_token_digest text,
  p_idempotency_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_customer_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_user uuid;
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
BEGIN
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE = '22023';
  END IF;

  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000';
  END IF;

  -- All cart writers and checkout take this per-customer lock first.
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));

  v_name := btrim(COALESCE(p_customer_name, ''));
  v_phone := btrim(COALESCE(p_customer_phone, ''));
  v_address := btrim(COALESCE(p_shipping_address, ''));
  v_note := btrim(COALESCE(p_customer_note, ''));

  IF length(v_name) < 2 OR length(v_name) > 120
     OR v_phone !~ '^\+[1-9][0-9]{7,14}$'
     OR length(v_address) < 8 OR length(v_address) > 1000
     OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_checkout_contact' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key requests before looking up or claiming the globally unique key.
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0));

  v_fingerprint := encode(digest(convert_to(jsonb_build_object(
    'customer_name', v_name,
    'customer_phone', v_phone,
    'shipping_address', v_address,
    'customer_note', v_note,
    'shipping_toman', 0,
    'contract_version', 1
  )::text, 'UTF8'), 'sha256'), 'hex');

  SELECT * INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.customer_id IS DISTINCT FROM v_user
       OR v_existing.idempotency_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_existing.idempotency_response || jsonb_build_object('replayed', true);
  END IF;

  -- Cart mutations use the same per-customer advisory lock. Lock products first
  -- in canonical UUID order (matching customer_cart_set), then lock cart rows.
  PERFORM 1
  FROM public.customer_cart_items c
  JOIN public.products p ON p.id = c.product_id
  WHERE c.user_id = v_user
  ORDER BY p.id
  FOR UPDATE OF p;

  PERFORM 1 FROM public.customer_cart_items c
  WHERE c.user_id = v_user
  ORDER BY c.product_id
  FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.customer_cart_items WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'cart_empty' USING ERRCODE = 'P0002';
  END IF;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, p.is_active, c.quantity
    FROM public.customer_cart_items c
    JOIN public.products p ON p.id = c.product_id
    WHERE c.user_id = v_user
    ORDER BY p.id
    FOR UPDATE OF p
  LOOP
    IF v_product.pricing_mode <> 'manual' THEN
      RAISE EXCEPTION 'auto_pricing_parity_unverified' USING ERRCODE = '0A000';
    END IF;
    IF v_product.stock < v_product.quantity THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;
    IF v_product.is_active IS FALSE OR v_product.price_toman <= 0 THEN
      RAISE EXCEPTION 'product_unavailable_or_unpriced' USING ERRCODE = 'P0002';
    END IF;
    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;
    IF v_line <= 0 OR v_line > 9223372036854775807::bigint
       OR v_subtotal > 9223372036854775807::bigint - v_line THEN
      RAISE EXCEPTION 'checkout_amount_overflow' USING ERRCODE = '22003';
    END IF;
    v_subtotal := v_subtotal + v_line;
    v_item_count := v_item_count + 1;
    IF v_item_count > 50 THEN
      RAISE EXCEPTION 'checkout_item_limit_exceeded' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_item_count = 0 OR v_subtotal <= 0 THEN
    RAISE EXCEPTION 'cart_empty_or_invalid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.orders(
    customer_id, customer_name, customer_phone, customer_email,
    shipping_address, customer_note, status, currency,
    subtotal_toman, shipping_toman, total_toman,
    idempotency_key, idempotency_fingerprint
  )
  SELECT v_user, v_name, v_phone, u.email, v_address, v_note, 'pending', 'تومان',
         v_subtotal, 0, v_subtotal, p_idempotency_key, v_fingerprint
  FROM public.app_users u WHERE u.id = v_user
  RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, c.quantity
    FROM public.customer_cart_items c
    JOIN public.products p ON p.id = c.product_id
    WHERE c.user_id = v_user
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

  DELETE FROM public.customer_cart_items WHERE user_id = v_user;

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

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;
