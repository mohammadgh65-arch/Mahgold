-- ===== 015_admin_site_content_pg13_DRAFT =====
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
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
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


-- ===== 016_media_upload_audit_pg13_DRAFT =====
-- Stage 45C: private media upload audit and session-bound recording.
-- PostgreSQL 13 compatible; isolated CI/staging only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.media_upload_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  object_key text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 6000),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 6000),
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (width::bigint * height::bigint <= 24000000),
  CHECK (
    (mime_type='image/jpeg' AND object_key ~ '^[0-9a-f-]{36}[.]jpg$') OR
    (mime_type='image/png' AND object_key ~ '^[0-9a-f-]{36}[.]png$') OR
    (mime_type='image/webp' AND object_key ~ '^[0-9a-f-]{36}[.]webp$')
  )
);
CREATE INDEX IF NOT EXISTS media_upload_audit_created_idx
  ON mahgold_private.media_upload_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.record_media_upload(
  p_session_digest text,
  p_object_key text,
  p_mime_type text,
  p_width integer,
  p_height integer,
  p_byte_size bigint
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_id bigint;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_object_key IS NULL OR p_mime_type IS NULL OR p_mime_type NOT IN ('image/jpeg','image/png','image/webp')
     OR p_width IS NULL OR p_width < 1 OR p_width > 6000
     OR p_height IS NULL OR p_height < 1 OR p_height > 6000
     OR p_width::bigint * p_height::bigint > 24000000
     OR p_byte_size IS NULL OR p_byte_size < 1 OR p_byte_size > 8388608
     OR NOT (
       (p_mime_type='image/jpeg' AND p_object_key ~ '^[0-9a-f-]{36}[.]jpg$') OR
       (p_mime_type='image/png' AND p_object_key ~ '^[0-9a-f-]{36}[.]png$') OR
       (p_mime_type='image/webp' AND p_object_key ~ '^[0-9a-f-]{36}[.]webp$')
     ) THEN
    RAISE EXCEPTION 'invalid_media_metadata' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  INSERT INTO mahgold_private.media_upload_audit(
    admin_user_id,object_key,mime_type,width,height,byte_size
  ) VALUES(v_admin,p_object_key,p_mime_type,p_width,p_height,p_byte_size)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id',v_id,'key',p_object_key,'mime_type',p_mime_type,
    'width',p_width,'height',p_height,'bytes',p_byte_size
  );
END;
$$;

ALTER TABLE mahgold_private.media_upload_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.media_upload_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 017_admin_public_store_settings_pg13_DRAFT =====
-- Stage 46C: non-financial public store settings with scoped MFA and audit.
-- PostgreSQL 13 compatible; isolated CI/staging only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.store_settings_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  before_store_name text NOT NULL,
  after_store_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_settings_admin_audit_created_idx
  ON mahgold_private.store_settings_admin_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_public_store_name(
  p_session_digest text,
  p_step_up_digest text,
  p_store_name text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_before text; v_after text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_store_name IS NULL OR length(btrim(p_store_name)) < 2
     OR length(p_store_name) > 120
     OR p_store_name ~ '[<>[:cntrl:]]'
     OR p_store_name ~* 'javascript[[:space:]]*:' THEN
    RAISE EXCEPTION 'invalid_public_store_settings' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='store_settings.public' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  SELECT store_name INTO v_before FROM public.store_settings WHERE id=1 FOR UPDATE;
  INSERT INTO public.store_settings(id,store_name)
  VALUES(1,p_store_name)
  ON CONFLICT(id) DO UPDATE SET store_name=EXCLUDED.store_name,updated_at=now()
  RETURNING store_name INTO v_after;

  INSERT INTO mahgold_private.store_settings_admin_audit(
    admin_user_id,before_store_name,after_store_name
  ) VALUES(v_admin,COALESCE(v_before,''),v_after);

  RETURN jsonb_build_object('updated',true,'store_name',v_after,'updated_at',now());
END;
$$;

ALTER TABLE mahgold_private.store_settings_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.store_settings_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 018_public_media_read_pg13_DRAFT =====
-- Stage 45D: public read projection for audited media only.
-- PostgreSQL 13 compatible; isolated development/CI only.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'key', object_key,
    'mime_type', mime_type,
    'width', width,
    'height', height,
    'bytes', byte_size
  )
  INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key = p_object_key;

  RETURN v_data;
END;
$$;

ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 019_media_admin_lifecycle_pg13_DRAFT =====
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
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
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


-- ===== 020_admin_order_list_pg13_DRAFT =====
-- Stage 47: least-privilege administrator order queue projection.
-- PostgreSQL 13 compatible; staging/CI only. Read-only and session revalidated in DB.
BEGIN;
CREATE OR REPLACE FUNCTION mahgold_private.admin_list_orders(
 p_session_digest text,p_limit integer DEFAULT 25,p_status text DEFAULT NULL,
 p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,mahgold_private AS $$
DECLARE v_admin uuid; v_items jsonb; v_has_more boolean;
BEGIN
 IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
 OR p_limit IS NULL OR p_limit<1 OR p_limit>100
 OR (p_status IS NOT NULL AND p_status NOT IN ('pending','awaiting_payment','paid','processing','shipped','completed','cancelled','payment_failed'))
 OR ((p_before_created_at IS NULL) <> (p_before_id IS NULL)) THEN
 RAISE EXCEPTION 'invalid_admin_order_list_request' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO v_admin FROM mahgold_private.auth_sessions s
 JOIN public.app_users u ON u.id=s.user_id JOIN public.store_admins a ON a.user_id=u.id
 WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
 AND u.is_active=true AND u.role='admin';
 IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
 WITH page AS (
  SELECT o.* FROM public.orders o WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND (p_status IS NULL OR o.status=p_status)
  AND (p_before_created_at IS NULL OR (o.created_at,o.id)<(p_before_created_at,p_before_id))
  ORDER BY o.created_at DESC,o.id DESC LIMIT p_limit+1
 ), numbered AS (
  SELECT page.*,row_number() OVER(ORDER BY created_at DESC,id DESC) rn FROM page
 )
 SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'id',n.id,'order_number',n.order_number,'customer_name',n.customer_name,
  'customer_phone',n.customer_phone,'customer_email',n.customer_email,
  'shipping_address',n.shipping_address,'customer_note',n.customer_note,'status',n.status,
  'currency',n.currency,'subtotal_toman',n.subtotal_toman,'shipping_toman',n.shipping_toman,
  'total_toman',n.total_toman,'created_at',n.created_at,'updated_at',n.updated_at,
  'items',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'product_name',oi.product_name,'category',oi.category,'weight_grams',oi.weight_grams,
   'karat',oi.karat,'quantity',oi.quantity,'unit_price_toman',oi.unit_price_toman,
   'line_total_toman',oi.line_total_toman) ORDER BY oi.created_at,oi.id),'[]'::jsonb)
   FROM public.order_items oi WHERE oi.order_id=n.id)
 ) ORDER BY n.created_at DESC,n.id DESC) FILTER(WHERE n.rn<=p_limit),'[]'::jsonb),
 COALESCE(bool_or(n.rn>p_limit),false) INTO v_items,v_has_more FROM numbered n;
 RETURN jsonb_build_object('items',v_items,'has_more',v_has_more);
END; $$;
ALTER FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) TO mahgoldi_mahgold_api;
COMMIT;


-- ===== 021_admin_login_credentials_pg13_DRAFT =====
-- Stage 48: isolated administrator username/password credential storage.
-- PostgreSQL 13 compatible. REVIEW ONLY; no credentials or administrator accounts are seeded.
-- Passwords are stored only as versioned scrypt verifiers; plaintext is never persisted.
-- The existing email-OTP + TOTP login remains unchanged until the new flow is separately tested.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.admin_login_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  username text NOT NULL,
  password_hash text NOT NULL,
  failed_attempts smallint NOT NULL DEFAULT 0
    CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_login_username_normalized
    CHECK (username = lower(btrim(username))
      AND username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  CONSTRAINT admin_login_scrypt_verifier_format
    CHECK (password_hash ~ '^[$]scrypt[$]16384[$]8[$]1[$][A-Za-z0-9_-]{22}[$][A-Za-z0-9_-]{86}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_login_username_uq
  ON mahgold_private.admin_login_credentials(username);

ALTER TABLE mahgold_private.admin_login_credentials OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.admin_login_credentials FROM PUBLIC, mahgoldi_mahgold_api;
GRANT SELECT, UPDATE ON TABLE mahgold_private.admin_login_credentials TO mahgoldi_mahgold_api;

COMMIT;
