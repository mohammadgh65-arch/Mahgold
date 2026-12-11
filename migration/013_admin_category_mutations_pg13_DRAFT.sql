-- Stage 42A: MFA-gated jewelry category administration (PostgreSQL 13).
-- Isolated staging/CI only. Categories are soft-deactivated, never hard-deleted.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.category_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_admin_audit_category_created_idx
  ON mahgold_private.category_admin_audit(category_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS categories_slug_uq
  ON public.categories(slug) WHERE slug IS NOT NULL;

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_category(
  p_session_digest text,
  p_step_up_digest text,
  p_category_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof uuid;
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_action text;
  v_name text;
  v_slug text;
  v_description text;
  v_icon text;
  v_sort_order integer;
  v_is_active boolean;
  v_allowed text[] := ARRAY['name','slug','description','icon','sort_order','is_active'];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR (p_step_up_digest IS NOT NULL AND p_step_up_digest !~ '^[a-f0-9]{64}$')
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('انگشتر','گردنبند','دستبند','النگو')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR NOT (
       (v_name = 'انگشتر' AND v_slug = 'rings') OR
       (v_name = 'گردنبند' AND v_slug = 'necklaces') OR
       (v_name = 'دستبند' AND v_slug = 'bracelets') OR
       (v_name = 'النگو' AND v_slug = 'bangles')
     )
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at=now()
    WHERE user_id=v_admin AND proof_digest=p_step_up_digest
      AND action_scope='category.catalog' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('انگشتر','گردنبند','دستبند','النگو')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR NOT (
       (v_name = 'انگشتر' AND v_slug = 'rings') OR
       (v_name = 'گردنبند' AND v_slug = 'necklaces') OR
       (v_name = 'دستبند' AND v_slug = 'bracelets') OR
       (v_name = 'النگو' AND v_slug = 'bangles')
     )
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='category.catalog' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('انگشتر','گردنبند','دستبند','النگو')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR NOT (
       (v_name = 'انگشتر' AND v_slug = 'rings') OR
       (v_name = 'گردنبند' AND v_slug = 'necklaces') OR
       (v_name = 'دستبند' AND v_slug = 'bracelets') OR
       (v_name = 'النگو' AND v_slug = 'bangles')
     )
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at=now()
    WHERE user_id=v_admin AND proof_digest=p_step_up_digest
      AND action_scope='category.catalog' AND consumed_at IS NULL
      AND revoked_at IS NULL AND expires_at>now()
    RETURNING id INTO v_proof;
    IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
)
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('انگشتر','گردنبند','دستبند','النگو')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR NOT (
       (v_name = 'انگشتر' AND v_slug = 'rings') OR
       (v_name = 'گردنبند' AND v_slug = 'necklaces') OR
       (v_name = 'دستبند' AND v_slug = 'bracelets') OR
       (v_name = 'النگو' AND v_slug = 'bangles')
     )
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='category.catalog' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;
