-- Stage 36: atomic administrator order status change with one-use MFA step-up.
-- Session, administrator allow-list, scoped proof consumption, order update and status event
-- are validated/committed inside one SECURITY DEFINER function.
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
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR (p_step_up_digest IS NOT NULL AND p_step_up_digest !~ '^[a-f0-9]{64}$')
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

  -- Consume the scoped, unexpired MFA proof only after validating order existence
  -- and transition; consumption and status mutation share this SQL transaction.
  IF p_step_up_digest IS NOT NULL THEN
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
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

COMMIT;
)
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

  -- Consume the scoped, unexpired MFA proof only after validating order existence
  -- and transition; consumption and status mutation share this SQL transaction.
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
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

COMMIT;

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

  -- Consume the scoped, unexpired MFA proof only after validating order existence
  -- and transition; consumption and status mutation share this SQL transaction.
  IF p_step_up_digest IS NOT NULL THEN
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
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

COMMIT;
)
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

  -- Consume the scoped, unexpired MFA proof only after validating order existence
  -- and transition; consumption and status mutation share this SQL transaction.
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
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

COMMIT;
