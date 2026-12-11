-- Stage 46A: bounded, MFA-gated site content JSON with append-only audit.
-- PostgreSQL 13 compatible; staging/CI only. Rich HTML is intentionally not accepted.
BEGIN;
CREATE TABLE IF NOT EXISTS mahgold_private.site_content_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  before_content jsonb,
  after_content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_content_admin_audit_created_idx
  ON mahgold_private.site_content_admin_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_site_content(
  p_session_digest text, p_step_up_digest text, p_content jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_before jsonb; v_after jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR (p_step_up_digest IS NOT NULL AND p_step_up_digest !~ '^[a-f0-9]{64}$')
     OR p_content IS NULL OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content::text ~* '<[[:space:]]*/?[[:alpha:]][^>]*>'
     OR p_content::text ~* 'javascript[[:space:]]*:'
     OR p_content::text ~* 'data[[:space:]]*:[[:space:]]*text/html'
     OR p_content::text ~* 'on[a-z]+[[:space:]]*=' THEN
    RAISE EXCEPTION 'invalid_site_content' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up SET consumed_at=now()
    WHERE user_id=v_admin AND proof_digest=p_step_up_digest
      AND action_scope='store_content.write' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  SELECT content INTO v_before FROM public.site_content WHERE id=1 FOR UPDATE;
  INSERT INTO public.site_content(id,content,updated_at,updated_by)
  VALUES(1,p_content,now(),v_admin)
  ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=v_admin
  RETURNING content INTO v_after;
  INSERT INTO mahgold_private.site_content_admin_audit(admin_user_id,before_content,after_content)
  VALUES(v_admin,v_before,v_after);
  RETURN jsonb_build_object('updated',true,'updated_at',now(),'content_bytes',octet_length(v_after::text));
END;
$$;
ALTER TABLE mahgold_private.site_content_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.site_content_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) TO mahgoldi_mahgold_api;
COMMIT;
)
     OR p_content IS NULL OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content::text ~* '<[[:space:]]*/?[[:alpha:]][^>]*>'
     OR p_content::text ~* 'javascript[[:space:]]*:'
     OR p_content::text ~* 'data[[:space:]]*:[[:space:]]*text/html'
     OR p_content::text ~* 'on[a-z]+[[:space:]]*=' THEN
    RAISE EXCEPTION 'invalid_site_content' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='store_content.write' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT content INTO v_before FROM public.site_content WHERE id=1 FOR UPDATE;
  INSERT INTO public.site_content(id,content,updated_at,updated_by)
  VALUES(1,p_content,now(),v_admin)
  ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=v_admin
  RETURNING content INTO v_after;
  INSERT INTO mahgold_private.site_content_admin_audit(admin_user_id,before_content,after_content)
  VALUES(v_admin,v_before,v_after);
  RETURN jsonb_build_object('updated',true,'updated_at',now(),'content_bytes',octet_length(v_after::text));
END;
$$;
ALTER TABLE mahgold_private.site_content_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.site_content_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) TO mahgoldi_mahgold_api;
COMMIT;

     OR p_content IS NULL OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content::text ~* '<[[:space:]]*/?[[:alpha:]][^>]*>'
     OR p_content::text ~* 'javascript[[:space:]]*:'
     OR p_content::text ~* 'data[[:space:]]*:[[:space:]]*text/html'
     OR p_content::text ~* 'on[a-z]+[[:space:]]*=' THEN
    RAISE EXCEPTION 'invalid_site_content' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up SET consumed_at=now()
    WHERE user_id=v_admin AND proof_digest=p_step_up_digest
      AND action_scope='store_content.write' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  SELECT content INTO v_before FROM public.site_content WHERE id=1 FOR UPDATE;
  INSERT INTO public.site_content(id,content,updated_at,updated_by)
  VALUES(1,p_content,now(),v_admin)
  ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=v_admin
  RETURNING content INTO v_after;
  INSERT INTO mahgold_private.site_content_admin_audit(admin_user_id,before_content,after_content)
  VALUES(v_admin,v_before,v_after);
  RETURN jsonb_build_object('updated',true,'updated_at',now(),'content_bytes',octet_length(v_after::text));
END;
$$;
ALTER TABLE mahgold_private.site_content_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.site_content_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) TO mahgoldi_mahgold_api;
COMMIT;
)
     OR p_content IS NULL OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content::text ~* '<[[:space:]]*/?[[:alpha:]][^>]*>'
     OR p_content::text ~* 'javascript[[:space:]]*:'
     OR p_content::text ~* 'data[[:space:]]*:[[:space:]]*text/html'
     OR p_content::text ~* 'on[a-z]+[[:space:]]*=' THEN
    RAISE EXCEPTION 'invalid_site_content' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='store_content.write' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT content INTO v_before FROM public.site_content WHERE id=1 FOR UPDATE;
  INSERT INTO public.site_content(id,content,updated_at,updated_by)
  VALUES(1,p_content,now(),v_admin)
  ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=v_admin
  RETURNING content INTO v_after;
  INSERT INTO mahgold_private.site_content_admin_audit(admin_user_id,before_content,after_content)
  VALUES(v_admin,v_before,v_after);
  RETURN jsonb_build_object('updated',true,'updated_at',now(),'content_bytes',octet_length(v_after::text));
END;
$$;
ALTER TABLE mahgold_private.site_content_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.site_content_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) TO mahgoldi_mahgold_api;
COMMIT;
