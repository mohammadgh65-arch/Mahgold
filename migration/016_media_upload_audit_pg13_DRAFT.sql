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
