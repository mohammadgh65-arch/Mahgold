-- Stage 62: public media is available only while referenced by public storefront content.
-- PostgreSQL 13 compatible; draft only. Requires migrations 036-038.
-- Keeps unassigned uploads and media of inactive products/categories private.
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
  IF p_object_key IS NULL OR
     p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'key', m.object_key,
    'mime_type', m.mime_type,
    'width', m.width,
    'height', m.height,
    'bytes', m.byte_size
  )
  INTO v_data
  FROM mahgold_private.media_upload_audit m
  WHERE m.object_key = p_object_key
    AND m.deleted_at IS NULL
    AND (
      EXISTS (
        SELECT 1
        FROM public.products p
        WHERE p.is_active = true
          AND p.image_url = '/media/' || m.object_key
      )
      OR EXISTS (
        SELECT 1
        FROM mahgold_private.product_media pm
        JOIN public.products p ON p.id = pm.product_id
        WHERE pm.media_id = m.id
          AND p.is_active = true
      )
      OR EXISTS (
        SELECT 1
        FROM public.site_content c
        WHERE position('/media/' || m.object_key in c.content::text) > 0
      )
      OR EXISTS (
        SELECT 1
        FROM public.categories c
        WHERE c.is_active = true
          AND c.icon = '/media/' || m.object_key
      )
    );

  RETURN v_data;
END;
$$;

ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;
