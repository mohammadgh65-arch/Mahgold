-- Stage 46CR: public store settings authorized by the active one-hour admin session.
-- Forward-only; PostgreSQL 13 compatible; isolated CI only until separately approved.
BEGIN;
ALTER TABLE mahgold_private.store_settings_admin_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
CREATE OR REPLACE FUNCTION mahgold_private.admin_save_public_store_name(
  p_session_digest text,
  p_step_up_digest text,
  p_store_name text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_session_id uuid; v_before text; v_after text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_store_name IS NULL OR length(btrim(p_store_name)) < 2
     OR length(p_store_name) > 120
     OR p_store_name ~ '[<>[:cntrl:]]'
     OR p_store_name ~* 'javascript[[:space:]]*:' THEN
    RAISE EXCEPTION 'invalid_public_store_settings' USING ERRCODE='22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;


  SELECT store_name INTO v_before FROM public.store_settings WHERE id=1 FOR UPDATE;
  INSERT INTO public.store_settings(id,store_name)
  VALUES(1,p_store_name)
  ON CONFLICT(id) DO UPDATE SET store_name=EXCLUDED.store_name,updated_at=now()
  RETURNING store_name INTO v_after;

  INSERT INTO mahgold_private.store_settings_admin_audit(
    admin_user_id,session_id,before_store_name,after_store_name
  ) VALUES(v_admin,v_session_id,COALESCE(v_before,''),v_after);

  RETURN jsonb_build_object('updated',true,'store_name',v_after,'updated_at',now());
END;
$$;

ALTER TABLE mahgold_private.store_settings_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.store_settings_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) TO mahgoldi_mahgold_api;
COMMIT;

     OR p_store_name IS NULL OR length(btrim(p_store_name)) < 2
     OR length(p_store_name) > 120
     OR p_store_name ~ '[<>[:cntrl:]]'
     OR p_store_name ~* 'javascript[[:space:]]*:' THEN
    RAISE EXCEPTION 'invalid_public_store_settings' USING ERRCODE='22023';
  END IF;

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;


  SELECT store_name INTO v_before FROM public.store_settings WHERE id=1 FOR UPDATE;
  INSERT INTO public.store_settings(id,store_name)
  VALUES(1,p_store_name)
  ON CONFLICT(id) DO UPDATE SET store_name=EXCLUDED.store_name,updated_at=now()
  RETURNING store_name INTO v_after;

  INSERT INTO mahgold_private.store_settings_admin_audit(
    admin_user_id,session_id,before_store_name,after_store_name
  ) VALUES(v_admin,v_session_id,COALESCE(v_before,''),v_after);

  RETURN jsonb_build_object('updated',true,'store_name',v_after,'updated_at',now());
END;
$$;

ALTER TABLE mahgold_private.store_settings_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.store_settings_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) TO mahgoldi_mahgold_api;
COMMIT;
