-- ===== 008_reservation_expiry_worker_pg13_DRAFT =====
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


-- ===== 009_admin_reservation_release_pg13_DRAFT =====
-- Stage 38: release reserved inventory atomically when an administrator
-- cancels an order or marks payment as failed. Also reconcile older terminal rows.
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
      SET status = 'expired'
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
      SET status = 'expired'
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


-- ===== 010_reservation_terminal_semantics_pg13_DRAFT =====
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


-- ===== 011_inventory_reconciliation_pg13_DRAFT =====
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


-- ===== 012_admin_product_mutations_pg13_DRAFT =====
-- Stage 41: MFA-gated administrator product create/update.
-- PostgreSQL 13 compatible; apply only in the isolated CI/staging database.
-- Auto-pricing is intentionally rejected until source numeric/rounding parity is certified.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_admin_audit_product_created_idx
  ON mahgold_private.product_admin_audit(product_id, created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_product(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_product_id uuid;
  v_action text;
  v_name text;
  v_category text;
  v_description text;
  v_image_url text;
  v_weight numeric(12,3);
  v_karat numeric(5,2);
  v_price bigint;
  v_stock integer;
  v_is_active boolean;
  v_tag text;
  v_attributes jsonb;
  v_allowed text[] := ARRAY[
    'name','category','description','image_url','weight_grams','karat',
    'price_toman','stock','is_active','pricing_mode','tag','attributes'
  ];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
       'آویز و پلاک','زنجیر','پابند','سرویس طلا','نیم ست','سایر زیورآلات'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9223372036854775807 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 013_admin_category_mutations_pg13_DRAFT =====
-- Stage 42A: MFA-gated jewelry category administration (PostgreSQL 13).
-- Isolated staging/CI only. Categories are soft-deactivated, never hard-deleted.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.category_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_admin_audit_category_created_idx
  ON mahgold_private.category_admin_audit(category_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS categories_slug_uq
  ON public.categories(slug) WHERE slug IS NOT NULL;

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_category(
  p_session_digest text,
  p_step_up_digest text,
  p_category_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof uuid;
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_action text;
  v_name text;
  v_slug text;
  v_description text;
  v_icon text;
  v_sort_order integer;
  v_is_active boolean;
  v_allowed text[] := ARRAY['name','slug','description','icon','sort_order','is_active'];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','نیم ست','سایر زیورآلات')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(v_slug)>80
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='category.catalog' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 014_talasanj_quote_persistence_pg13_DRAFT =====
-- Stage 43A: atomic Talasanj quote persistence and append-only history.
-- No product repricing is performed here. PostgreSQL 13 compatible; staging/CI only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.market_quote_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  symbol text NOT NULL,
  price_toman numeric(18,2) NOT NULL CHECK (price_toman > 0),
  source text NOT NULL CHECK (source = 'talasanj'),
  observed_at timestamptz NOT NULL,
  provider_updated_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_quote_history_symbol_received_idx
  ON mahgold_private.market_quote_history(symbol, received_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.ingest_talasanj_gold18_quote(
  p_price_toman numeric,
  p_observed_at timestamptz,
  p_provider_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_history_id bigint;
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < now() - interval '5 minutes'
     OR p_observed_at > now() + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < now() - interval '5 minutes'
        OR p_provider_updated_at > now() + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.market_quotes(
    symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
  ) VALUES(
    'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',p_observed_at,true,p_provider_updated_at
  )
  ON CONFLICT(symbol) DO UPDATE SET
    title=EXCLUDED.title,
    price_toman=EXCLUDED.price_toman,
    source=EXCLUDED.source,
    observed_at=EXCLUDED.observed_at,
    is_live=true,
    provider_updated_at=EXCLUDED.provider_updated_at
  WHERE EXCLUDED.observed_at >= public.market_quotes.observed_at
  RETURNING * INTO v_quote;

  IF v_quote.id IS NULL THEN
    RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at
  ) RETURNING id INTO v_history_id;

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live
  );
END;
$$;

ALTER TABLE mahgold_private.market_quote_history OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.market_quote_history FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) TO mahgoldi_mahgold_api;

COMMIT;
