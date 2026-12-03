-- Stage 39: distinguish time-expired reservations from explicitly released ones.
-- Re-runnable staging migration. No production execution.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_update_order_status(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_new_status text,
  p_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_order public.orders%ROWTYPE;
  v_note text;
  v_event_id uuid;
  v_proof_id uuid;
  v_product record;
  v_reservation record;
  v_released integer := 0;
  v_restored bigint := 0;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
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

  -- Shared serialization point with the expiry worker.
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND archived_at IS NULL
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_new_status NOT IN (
    'awaiting_payment','cancelled','payment_failed','processing','shipped','completed'
  ) THEN
    RAISE EXCEPTION 'invalid_order_status' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (v_order.status = 'pending' AND p_new_status IN ('awaiting_payment','cancelled','payment_failed'))
    OR
    (v_order.status = 'awaiting_payment' AND p_new_status IN ('cancelled','payment_failed'))
    OR
    (v_order.status = 'paid' AND p_new_status = 'processing')
    OR
    (v_order.status = 'processing' AND p_new_status = 'shipped')
    OR
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'orders.status'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  -- Cancellation and payment failure are terminal for inventory reservation
  -- purposes. Lock every affected product in canonical UUID order, matching
  -- the expiry worker's order -> product -> reservation lock sequence.
  IF p_new_status IN ('cancelled', 'payment_failed') THEN
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = p_order_id
        AND r.status = 'reserved'
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'released'
      WHERE order_id = p_order_id
        AND status = 'reserved'
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_released := v_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET status = p_new_status
  WHERE id = p_order_id;

  SELECT id INTO v_event_id
  FROM public.order_status_events
  WHERE order_id = p_order_id AND status = p_new_status
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF v_event_id IS NOT NULL AND v_note <> '' THEN
    UPDATE public.order_status_events SET note = v_note WHERE id = v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_new_status,
    'released_reservations', v_released,
    'restored_units', v_restored,
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

-- Reconcile terminal orders created before this migration. The worker remains
-- idempotent and uses the same order -> product -> reservation lock sequence.
CREATE OR REPLACE FUNCTION mahgold_private.release_expired_reservations(
  p_batch_size integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_order record;
  v_product record;
  v_reservation record;
  v_processed integer := 0;
  v_released integer := 0;
  v_restored bigint := 0;
  v_order_released integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500 THEN
    RAISE EXCEPTION 'invalid_reservation_batch_size' USING ERRCODE = '22023';
  END IF;

  FOR v_order IN
    SELECT o.id, o.status
    FROM public.orders o
    WHERE o.status IN ('pending', 'awaiting_payment', 'cancelled', 'payment_failed')
      AND EXISTS (
        SELECT 1
        FROM public.inventory_reservations r
        WHERE r.order_id = o.id
          AND r.status = 'reserved'
          AND (r.expires_at <= now() OR o.status IN ('cancelled', 'payment_failed'))
      )
    ORDER BY o.created_at, o.id
    LIMIT p_batch_size
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = v_order.id
        AND r.status = 'reserved'
        AND (r.expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    v_order_released := 0;
    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = CASE WHEN expires_at <= now() THEN 'expired' ELSE 'released' END
      WHERE order_id = v_order.id
        AND status = 'reserved'
        AND (expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_order_released := v_order_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;

    IF v_order_released > 0 THEN
      v_released := v_released + v_order_released;
      IF v_order.status IN ('pending', 'awaiting_payment') THEN
        UPDATE public.orders SET status = 'cancelled' WHERE id = v_order.id;
      END IF;
    END IF;
    v_processed := v_processed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'processed_orders', v_processed,
    'released_reservations', v_released,
    'restored_units', v_restored
  );
END;
$$;

ALTER FUNCTION mahgold_private.release_expired_reservations(integer) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.release_expired_reservations(integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.release_expired_reservations(integer) TO mahgoldi_mahgold_api;

COMMIT;
