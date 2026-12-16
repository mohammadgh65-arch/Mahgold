-- Stage 59: administrator-only product gallery read projection.
-- PostgreSQL 13 compatible; draft only; disposable CI until separately approved.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_get_product_gallery(
  p_session_digest text,
  p_product_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_gallery jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_product_id IS NULL THEN
    RAISE EXCEPTION 'invalid_product_gallery_request' USING ERRCODE='22023';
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

  PERFORM 1 FROM public.products WHERE id=p_product_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'media_id',m.id,
        'key',m.object_key,
        'url','/media/' || m.object_key,
        'width',m.width,
        'height',m.height,
        'sort_order',pm.sort_order
      ) ORDER BY pm.sort_order,m.id
    ),
    '[]'::jsonb
  )
  INTO v_gallery
  FROM mahgold_private.product_media pm
  JOIN mahgold_private.media_upload_audit m
    ON m.id=pm.media_id AND m.deleted_at IS NULL
  WHERE pm.product_id=p_product_id;

  RETURN v_gallery;
END;
$$;

ALTER FUNCTION mahgold_private.admin_get_product_gallery(text,uuid) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_product_gallery(text,uuid) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_product_gallery(text,uuid) TO mahgoldi_mahgold_api;

COMMIT;
