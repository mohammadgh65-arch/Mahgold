-- Stage 52R: bind order mutations and shipment audit to the authenticated one-hour admin session.
-- PostgreSQL 13 compatible. Draft only; disposable CI first. Never apply to production.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.order_shipments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE RESTRICT,
  carrier text NOT NULL CHECK (length(btrim(carrier)) BETWEEN 2 AND 80),
  tracking_code text NOT NULL CHECK (length(btrim(tracking_code)) BETWEEN 4 AND 100),
  shipped_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  note text NOT NULL DEFAULT '' CHECK (length(note) <= 500),
  created_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (carrier = btrim(carrier)),
  CHECK (tracking_code = btrim(tracking_code)),
  CHECK (note = btrim(note))
);
ALTER TABLE mahgold_private.order_shipments ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
ALTER TABLE mahgold_private.order_shipments ALTER COLUMN step_up_id DROP NOT NULL;
CREATE INDEX IF NOT EXISTS order_shipments_created_at_idx
  ON mahgold_private.order_shipments(shipped_at DESC, id DESC);
ALTER TABLE mahgold_private.order_shipments OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON mahgold_private.order_shipments FROM PUBLIC, mahgoldi_mahgold_api;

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
  v_product record;
  v_reservation record;
  v_released integer := 0;
  v_restored bigint := 0;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$' OR p_order_id IS NULL THEN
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
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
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



CREATE OR REPLACE FUNCTION mahgold_private.admin_create_order_shipment(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_carrier text,
  p_tracking_code text,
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
  v_session_id uuid;
  v_shipment_id uuid;
  v_carrier text := btrim(COALESCE(p_carrier,''));
  v_tracking text := btrim(COALESCE(p_tracking_code,''));
  v_note text := btrim(COALESCE(p_note,''));
  v_event_id uuid;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL
     OR length(v_carrier) NOT BETWEEN 2 AND 80
     OR length(v_tracking) NOT BETWEEN 4 AND 100
     OR length(v_note) > 500
     OR v_carrier ~ '[[:cntrl:]]' OR v_tracking ~ '[[:cntrl:]]'
     OR v_note ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_order_shipment_request' USING ERRCODE='22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>v_now AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Lock the order after validating the live administrator session.
  SELECT * INTO v_order FROM public.orders
  WHERE id=p_order_id AND archived_at IS NULL AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='P0002'; END IF;
  IF v_order.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE='23514';
  END IF;

  INSERT INTO mahgold_private.order_shipments(
    order_id,carrier,tracking_code,shipped_at,note,created_by,session_id
  ) VALUES (
    p_order_id,v_carrier,v_tracking,v_now,v_note,v_admin,v_session_id
  ) RETURNING id INTO v_shipment_id;

  UPDATE public.orders SET status='shipped' WHERE id=p_order_id;
  SELECT id INTO v_event_id FROM public.order_status_events
  WHERE order_id=p_order_id AND status='shipped'
  ORDER BY created_at DESC,id DESC LIMIT 1;
  IF v_event_id IS NOT NULL AND v_note<>'' THEN
    UPDATE public.order_status_events SET note=v_note WHERE id=v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'shipment_id',v_shipment_id,'order_id',p_order_id,
    'order_number',v_order.order_number,'status','shipped',
    'carrier',v_carrier,'tracking_code',v_tracking,'shipped_at',v_now,
    'status_event_id',v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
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
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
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



CREATE OR REPLACE FUNCTION mahgold_private.admin_create_order_shipment(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_carrier text,
  p_tracking_code text,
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
  v_session_id uuid;
  v_shipment_id uuid;
  v_carrier text := btrim(COALESCE(p_carrier,''));
  v_tracking text := btrim(COALESCE(p_tracking_code,''));
  v_note text := btrim(COALESCE(p_note,''));
  v_event_id uuid;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL
     OR length(v_carrier) NOT BETWEEN 2 AND 80
     OR length(v_tracking) NOT BETWEEN 4 AND 100
     OR length(v_note) > 500
     OR v_carrier ~ '[[:cntrl:]]' OR v_tracking ~ '[[:cntrl:]]'
     OR v_note ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_order_shipment_request' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>v_now AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Lock the order after validating the live administrator session.
  SELECT * INTO v_order FROM public.orders
  WHERE id=p_order_id AND archived_at IS NULL AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='P0002'; END IF;
  IF v_order.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE='23514';
  END IF;

  INSERT INTO mahgold_private.order_shipments(
    order_id,carrier,tracking_code,shipped_at,note,created_by,session_id
  ) VALUES (
    p_order_id,v_carrier,v_tracking,v_now,v_note,v_admin,v_session_id
  ) RETURNING id INTO v_shipment_id;

  UPDATE public.orders SET status='shipped' WHERE id=p_order_id;
  SELECT id INTO v_event_id FROM public.order_status_events
  WHERE order_id=p_order_id AND status='shipped'
  ORDER BY created_at DESC,id DESC LIMIT 1;
  IF v_event_id IS NOT NULL AND v_note<>'' THEN
    UPDATE public.order_status_events SET note=v_note WHERE id=v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'shipment_id',v_shipment_id,'order_id',p_order_id,
    'order_number',v_order.order_number,'status','shipped',
    'carrier',v_carrier,'tracking_code',v_tracking,'shipped_at',v_now,
    'status_event_id',v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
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
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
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



CREATE OR REPLACE FUNCTION mahgold_private.admin_create_order_shipment(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_carrier text,
  p_tracking_code text,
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
  v_session_id uuid;
  v_shipment_id uuid;
  v_carrier text := btrim(COALESCE(p_carrier,''));
  v_tracking text := btrim(COALESCE(p_tracking_code,''));
  v_note text := btrim(COALESCE(p_note,''));
  v_event_id uuid;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL
     OR length(v_carrier) NOT BETWEEN 2 AND 80
     OR length(v_tracking) NOT BETWEEN 4 AND 100
     OR length(v_note) > 500
     OR v_carrier ~ '[[:cntrl:]]' OR v_tracking ~ '[[:cntrl:]]'
     OR v_note ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_order_shipment_request' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>v_now AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Lock the order after validating the live administrator session.
  SELECT * INTO v_order FROM public.orders
  WHERE id=p_order_id AND archived_at IS NULL AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='P0002'; END IF;
  IF v_order.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE='23514';
  END IF;

  INSERT INTO mahgold_private.order_shipments(
    order_id,carrier,tracking_code,shipped_at,note,created_by,session_id
  ) VALUES (
    p_order_id,v_carrier,v_tracking,v_now,v_note,v_admin,v_session_id
  ) RETURNING id INTO v_shipment_id;

  UPDATE public.orders SET status='shipped' WHERE id=p_order_id;
  SELECT id INTO v_event_id FROM public.order_status_events
  WHERE order_id=p_order_id AND status='shipped'
  ORDER BY created_at DESC,id DESC LIMIT 1;
  IF v_event_id IS NOT NULL AND v_note<>'' THEN
    UPDATE public.order_status_events SET note=v_note WHERE id=v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'shipment_id',v_shipment_id,'order_id',p_order_id,
    'order_number',v_order.order_number,'status','shipped',
    'carrier',v_carrier,'tracking_code',v_tracking,'shipped_at',v_now,
    'status_event_id',v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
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
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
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



CREATE OR REPLACE FUNCTION mahgold_private.admin_create_order_shipment(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_carrier text,
  p_tracking_code text,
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
  v_session_id uuid;
  v_shipment_id uuid;
  v_carrier text := btrim(COALESCE(p_carrier,''));
  v_tracking text := btrim(COALESCE(p_tracking_code,''));
  v_note text := btrim(COALESCE(p_note,''));
  v_event_id uuid;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL
     OR length(v_carrier) NOT BETWEEN 2 AND 80
     OR length(v_tracking) NOT BETWEEN 4 AND 100
     OR length(v_note) > 500
     OR v_carrier ~ '[[:cntrl:]]' OR v_tracking ~ '[[:cntrl:]]'
     OR v_note ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_order_shipment_request' USING ERRCODE='22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>v_now AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Lock the order after validating the live administrator session.
  SELECT * INTO v_order FROM public.orders
  WHERE id=p_order_id AND archived_at IS NULL AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'order_not_found' USING ERRCODE='P0002'; END IF;
  IF v_order.status <> 'processing' THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE='23514';
  END IF;

  INSERT INTO mahgold_private.order_shipments(
    order_id,carrier,tracking_code,shipped_at,note,created_by,session_id
  ) VALUES (
    p_order_id,v_carrier,v_tracking,v_now,v_note,v_admin,v_session_id
  ) RETURNING id INTO v_shipment_id;

  UPDATE public.orders SET status='shipped' WHERE id=p_order_id;
  SELECT id INTO v_event_id FROM public.order_status_events
  WHERE order_id=p_order_id AND status='shipped'
  ORDER BY created_at DESC,id DESC LIMIT 1;
  IF v_event_id IS NOT NULL AND v_note<>'' THEN
    UPDATE public.order_status_events SET note=v_note WHERE id=v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'shipment_id',v_shipment_id,'order_id',p_order_id,
    'order_number',v_order.order_number,'status','shipped',
    'carrier',v_carrier,'tracking_code',v_tracking,'shipped_at',v_now,
    'status_event_id',v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_create_order_shipment(text,text,uuid,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;
