-- Stage 58: include secondary product-gallery media in admin usage guards.
-- PostgreSQL 13 compatible; draft only. Requires migration 036.
BEGIN;

DO $migration$
DECLARE
  v_def text;
  v_old text;
  v_new text;
BEGIN
  -- Preserve the existing authentication, projection, audit and privilege logic.
  -- Patch only the media-reference predicate in the three established functions.
  v_def := pg_get_functiondef('mahgold_private.admin_list_media(text,integer,bigint)'::regprocedure);
  v_old := 'EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0)';
  v_new := 'EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0) OR EXISTS (SELECT 1 FROM mahgold_private.product_media pm WHERE pm.media_id=m.id)';
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'admin_list_media product usage predicate not found'; END IF;
  EXECUTE replace(v_def,v_old,v_new);

  v_def := pg_get_functiondef('mahgold_private.admin_get_media(text,text)'::regprocedure);
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'admin_get_media product usage predicate not found'; END IF;
  EXECUTE replace(v_def,v_old,v_new);

  v_def := pg_get_functiondef('mahgold_private.admin_delete_media(text,text,text)'::regprocedure);
  v_old := 'EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)';
  v_new := 'EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0) OR EXISTS (SELECT 1 FROM mahgold_private.product_media pm WHERE pm.media_id=v_id)';
  IF position(v_old IN v_def)=0 THEN RAISE EXCEPTION 'admin_delete_media product usage predicate not found'; END IF;
  EXECUTE replace(v_def,v_old,v_new);
END;
$migration$;

COMMIT;
