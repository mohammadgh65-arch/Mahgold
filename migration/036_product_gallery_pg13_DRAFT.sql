-- Stage 57: ordered, audited multi-image product gallery.
-- PostgreSQL 13 compatible; draft only. Apply only through the isolated CI workflow.
-- until a separately approved Stage migration window.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_media (
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  media_id bigint NOT NULL REFERENCES mahgold_private.media_upload_audit(id) ON DELETE RESTRICT,
  sort_order integer NOT NULL CHECK (sort_order >= 0),
  added_by uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (product_id, media_id),
  UNIQUE (product_id, sort_order)
);
CREATE INDEX IF NOT EXISTS product_media_media_id_idx
  ON mahgold_private.product_media(media_id);

CREATE TABLE IF NOT EXISTS mahgold_private.product_gallery_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  before_media_ids bigint[] NOT NULL,
  after_media_ids bigint[] NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS product_gallery_admin_audit_product_created_idx
  ON mahgold_private.product_gallery_admin_audit(product_id, created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.prevent_delete_linked_product_media()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, mahgold_private
AS $$
BEGIN
  IF OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL
     AND EXISTS (
       SELECT 1 FROM mahgold_private.product_media pm
       WHERE pm.media_id=OLD.id
     ) THEN
    RAISE EXCEPTION 'media_in_use_by_product_gallery' USING ERRCODE='23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS product_media_prevent_soft_delete ON mahgold_private.media_upload_audit;
CREATE TRIGGER product_media_prevent_soft_delete
BEFORE UPDATE OF deleted_at ON mahgold_private.media_upload_audit
FOR EACH ROW EXECUTE FUNCTION mahgold_private.prevent_delete_linked_product_media();

CREATE OR REPLACE FUNCTION mahgold_private.admin_set_product_gallery(
  p_session_digest text,
  p_product_id uuid,
  p_media_ids bigint[]
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_before bigint[];
  v_after bigint[];
  v_primary_url text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_product_id IS NULL OR p_media_ids IS NULL
     OR array_position(p_media_ids, NULL) IS NOT NULL
     OR cardinality(p_media_ids) <> (
       SELECT count(DISTINCT x) FROM unnest(p_media_ids) AS x
     ) THEN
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

  PERFORM 1 FROM public.products WHERE id=p_product_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
  END IF;

  SELECT COALESCE(array_agg(pm.media_id ORDER BY pm.sort_order), ARRAY[]::bigint[])
  INTO v_before
  FROM mahgold_private.product_media pm
  WHERE pm.product_id=p_product_id;

  IF cardinality(p_media_ids) > 0 AND (
    SELECT count(*) FROM mahgold_private.media_upload_audit m
    WHERE m.id = ANY(p_media_ids) AND m.deleted_at IS NULL
  ) <> cardinality(p_media_ids) THEN
    RAISE EXCEPTION 'product_gallery_media_unavailable' USING ERRCODE='23503';
  END IF;

  DELETE FROM mahgold_private.product_media WHERE product_id=p_product_id;

  INSERT INTO mahgold_private.product_media(product_id,media_id,sort_order,added_by)
  SELECT p_product_id, x.media_id, (x.ordinality - 1)::integer, v_admin
  FROM unnest(p_media_ids) WITH ORDINALITY AS x(media_id,ordinality);

  v_after := p_media_ids;

  IF cardinality(p_media_ids) > 0 THEN
    SELECT '/media/' || m.object_key INTO v_primary_url
    FROM mahgold_private.media_upload_audit m
    WHERE m.id=p_media_ids[1] AND m.deleted_at IS NULL;
  END IF;

  UPDATE public.products
  SET image_url=v_primary_url, updated_at=now()
  WHERE id=p_product_id;

  INSERT INTO mahgold_private.product_gallery_admin_audit(
    product_id,admin_user_id,before_media_ids,after_media_ids
  ) VALUES(p_product_id,v_admin,v_before,v_after);

  RETURN jsonb_build_object(
    'product_id',p_product_id,
    'media_ids',to_jsonb(v_after),
    'image_url',v_primary_url
  );
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_product_gallery(p_product_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'media_id',m.id,
        'key',m.object_key,
        'url','/media/' || m.object_key,
        'width',m.width,
        'height',m.height,
        'sort_order',pm.sort_order
      ) ORDER BY pm.sort_order, m.id
    ),
    '[]'::jsonb
  )
  FROM mahgold_private.product_media pm
  JOIN mahgold_private.media_upload_audit m
    ON m.id=pm.media_id AND m.deleted_at IS NULL
  JOIN public.products p ON p.id=pm.product_id AND p.is_active=true
  WHERE pm.product_id=p_product_id;
$$;

ALTER TABLE mahgold_private.product_media OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.product_gallery_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.prevent_delete_linked_product_media() OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_set_product_gallery(text,uuid,bigint[]) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_product_gallery(uuid) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_media FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON TABLE mahgold_private.product_gallery_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.prevent_delete_linked_product_media() FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_product_gallery(text,uuid,bigint[]) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_product_gallery(uuid) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_product_gallery(text,uuid,bigint[]) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_product_gallery(uuid) TO mahgoldi_mahgold_api;

COMMIT;
