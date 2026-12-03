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
