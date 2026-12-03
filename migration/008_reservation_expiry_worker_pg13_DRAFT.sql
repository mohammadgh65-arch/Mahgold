-- Stage 37: bounded, concurrency-safe release of expired inventory reservations.
-- Staging draft only. Runs only when explicitly invoked by the one-shot worker.
BEGIN;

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

  -- Lock orders first. This is the shared serialization point with administrator
  -- status changes; SKIP LOCKED lets parallel worker invocations split the queue.
  FOR v_order IN
    SELECT o.id, o.status
    FROM public.orders o
    WHERE o.status IN ('pending', 'awaiting_payment', 'cancelled')
      AND EXISTS (
        SELECT 1
        FROM public.inventory_reservations r
        WHERE r.order_id = o.id
          AND r.status = 'reserved'
          AND (r.expires_at <= now() OR o.status = 'cancelled')
      )
    ORDER BY o.created_at, o.id
    LIMIT p_batch_size
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    -- Lock all affected products in canonical UUID order before changing any
    -- reservation. Checkout locks products before it creates reservations.
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = v_order.id
        AND r.status = 'reserved'
        AND (r.expires_at <= now() OR v_order.status = 'cancelled')
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    v_order_released := 0;

    -- The order lock + product locks serialize all release paths. Conditional
    -- UPDATE is the final idempotency guard; stock restoration is in this txn.
    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'expired'
      WHERE order_id = v_order.id
        AND status = 'reserved'
        AND (expires_at <= now() OR v_order.status = 'cancelled')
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
        UPDATE public.orders
        SET status = 'cancelled'
        WHERE id = v_order.id;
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
