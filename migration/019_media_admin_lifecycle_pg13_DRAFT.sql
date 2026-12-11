-- Stage 45F/45G: authenticated media inventory and reference-safe soft deletion.
-- PostgreSQL 13 compatible; staging/CI only.
BEGIN;

ALTER TABLE mahgold_private.media_upload_audit
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS media_upload_audit_active_idx
  ON mahgold_private.media_upload_audit(id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS mahgold_private.media_delete_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  media_id bigint NOT NULL UNIQUE REFERENCES mahgold_private.media_upload_audit(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_delete_audit_created_idx
  ON mahgold_private.media_delete_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_list_media(
  p_session_digest text, p_limit integer DEFAULT 50, p_before_id bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_data jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
     OR (p_before_id IS NOT NULL AND p_before_id < 1) THEN
    RAISE EXCEPTION 'invalid_media_list_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin';
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  SELECT COALESCE(jsonb_agg(x.item ORDER BY x.id DESC),'[]'::jsonb) INTO v_data
  FROM (
    SELECT m.id, jsonb_build_object(
      'id',m.id,'key',m.object_key,'mime_type',m.mime_type,
      'width',m.width,'height',m.height,'bytes',m.byte_size,
      'created_at',m.created_at,'url','/media/'||m.object_key,
      'in_use',(
        EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0)
        OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(m.object_key in c.content::text)>0)
        OR EXISTS (SELECT 1 FROM public.categories c WHERE position(m.object_key in to_jsonb(c)::text)>0)
      )
    ) AS item
    FROM mahgold_private.media_upload_audit m
    WHERE m.deleted_at IS NULL AND (p_before_id IS NULL OR m.id<p_before_id)
    ORDER BY m.id DESC LIMIT p_limit
  ) x;
  RETURN v_data;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.admin_get_media(
  p_session_digest text, p_object_key text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_data jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin';
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  SELECT jsonb_build_object(
    'id',m.id,'key',m.object_key,'mime_type',m.mime_type,
    'width',m.width,'height',m.height,'bytes',m.byte_size,
    'created_at',m.created_at,'url','/media/'||m.object_key,
    'in_use',(
      EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0)
      OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(m.object_key in c.content::text)>0)
        OR EXISTS (SELECT 1 FROM public.categories c WHERE position(m.object_key in to_jsonb(c)::text)>0)
    )
  ) INTO v_data
  FROM mahgold_private.media_upload_audit m
  WHERE m.object_key=p_object_key AND m.deleted_at IS NULL;
  RETURN v_data;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.admin_delete_media(
  p_session_digest text, p_step_up_digest text, p_object_key text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_id bigint; v_in_use boolean;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR (p_step_up_digest IS NOT NULL AND p_step_up_digest !~ '^[a-f0-9]{64}$')
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_delete_request' USING ERRCODE='22023';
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
      AND action_scope='media.delete' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  SELECT id INTO v_id FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'media_not_found' USING ERRCODE='P0002'; END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)
    OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(p_object_key in c.content::text)>0)
    OR EXISTS (SELECT 1 FROM public.categories c WHERE position(p_object_key in to_jsonb(c)::text)>0)
  ) INTO v_in_use;
  IF v_in_use THEN RAISE EXCEPTION 'media_in_use' USING ERRCODE='23503'; END IF;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_id;
  INSERT INTO mahgold_private.media_delete_audit(media_id,admin_user_id,object_key)
  VALUES(v_id,v_admin,p_object_key);
  RETURN jsonb_build_object('deleted',true,'key',p_object_key,'audit_id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'key',object_key,'mime_type',mime_type,'width',width,
    'height',height,'bytes',byte_size
  ) INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL;
  RETURN v_data;
END;
$$;

ALTER TABLE mahgold_private.media_delete_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_list_media(text,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_get_media(text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_delete_media(text,text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.media_delete_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_media(text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_delete_media(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_media(text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_delete_media(text,text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_delete_request' USING ERRCODE='22023';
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
    AND action_scope='media.delete' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT id INTO v_id FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'media_not_found' USING ERRCODE='P0002'; END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)
    OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(p_object_key in c.content::text)>0)
    OR EXISTS (SELECT 1 FROM public.categories c WHERE position(p_object_key in to_jsonb(c)::text)>0)
  ) INTO v_in_use;
  IF v_in_use THEN RAISE EXCEPTION 'media_in_use' USING ERRCODE='23503'; END IF;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_id;
  INSERT INTO mahgold_private.media_delete_audit(media_id,admin_user_id,object_key)
  VALUES(v_id,v_admin,p_object_key);
  RETURN jsonb_build_object('deleted',true,'key',p_object_key,'audit_id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'key',object_key,'mime_type',mime_type,'width',width,
    'height',height,'bytes',byte_size
  ) INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL;
  RETURN v_data;
END;
$$;

ALTER TABLE mahgold_private.media_delete_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_list_media(text,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_get_media(text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_delete_media(text,text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.media_delete_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_media(text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_delete_media(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_media(text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_delete_media(text,text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_delete_request' USING ERRCODE='22023';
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
      AND action_scope='media.delete' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  SELECT id INTO v_id FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'media_not_found' USING ERRCODE='P0002'; END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)
    OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(p_object_key in c.content::text)>0)
    OR EXISTS (SELECT 1 FROM public.categories c WHERE position(p_object_key in to_jsonb(c)::text)>0)
  ) INTO v_in_use;
  IF v_in_use THEN RAISE EXCEPTION 'media_in_use' USING ERRCODE='23503'; END IF;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_id;
  INSERT INTO mahgold_private.media_delete_audit(media_id,admin_user_id,object_key)
  VALUES(v_id,v_admin,p_object_key);
  RETURN jsonb_build_object('deleted',true,'key',p_object_key,'audit_id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'key',object_key,'mime_type',mime_type,'width',width,
    'height',height,'bytes',byte_size
  ) INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL;
  RETURN v_data;
END;
$$;

ALTER TABLE mahgold_private.media_delete_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_list_media(text,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_get_media(text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_delete_media(text,text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.media_delete_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_media(text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_delete_media(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_media(text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_delete_media(text,text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_delete_request' USING ERRCODE='22023';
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
    AND action_scope='media.delete' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT id INTO v_id FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'media_not_found' USING ERRCODE='P0002'; END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)
    OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(p_object_key in c.content::text)>0)
    OR EXISTS (SELECT 1 FROM public.categories c WHERE position(p_object_key in to_jsonb(c)::text)>0)
  ) INTO v_in_use;
  IF v_in_use THEN RAISE EXCEPTION 'media_in_use' USING ERRCODE='23503'; END IF;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_id;
  INSERT INTO mahgold_private.media_delete_audit(media_id,admin_user_id,object_key)
  VALUES(v_id,v_admin,p_object_key);
  RETURN jsonb_build_object('deleted',true,'key',p_object_key,'audit_id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'key',object_key,'mime_type',mime_type,'width',width,
    'height',height,'bytes',byte_size
  ) INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL;
  RETURN v_data;
END;
$$;

ALTER TABLE mahgold_private.media_delete_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_list_media(text,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_get_media(text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_delete_media(text,text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.media_delete_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_media(text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_delete_media(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_media(text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_delete_media(text,text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;
