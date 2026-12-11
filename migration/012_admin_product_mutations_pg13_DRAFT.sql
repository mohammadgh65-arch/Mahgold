-- Stage 41: MFA-gated administrator product create/update.
-- PostgreSQL 13 compatible; apply only in the isolated CI/staging database.
-- Auto-pricing is intentionally rejected until source numeric/rounding parity is certified.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_admin_audit_product_created_idx
  ON mahgold_private.product_admin_audit(product_id, created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_product(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_product_id uuid;
  v_action text;
  v_name text;
  v_category text;
  v_description text;
  v_image_url text;
  v_weight numeric(12,3);
  v_karat numeric(5,2);
  v_price bigint;
  v_stock integer;
  v_is_active boolean;
  v_tag text;
  v_attributes jsonb;
  v_allowed text[] := ARRAY[
    'name','category','description','image_url','weight_grams','karat',
    'price_toman','stock','is_active','pricing_mode','tag','attributes'
  ];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR (p_step_up_digest IS NOT NULL AND p_step_up_digest !~ '^[a-f0-9]{64}$')
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at = now()
    WHERE user_id = v_admin
      AND proof_digest = p_step_up_digest
      AND action_scope = 'product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > now()
    RETURNING id INTO v_proof_id;
  
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'انگشتر','گردنبند','دستبند','النگو'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9007199254740991 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
