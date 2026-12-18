-- Stage 57 product gallery contract regression; disposable PostgreSQL 13 only.
BEGIN;

DO $mahgold$
DECLARE
  v_admin uuid := gen_random_uuid();
  v_product uuid := gen_random_uuid();
  v_category uuid := gen_random_uuid();
  v_media_one bigint;
  v_media_two bigint;
  v_media_three bigint;
  v_digest text := repeat('a',64);
  v_gallery jsonb;
  v_admin_gallery jsonb;
  v_result jsonb;
  v_image_url text;
BEGIN
  INSERT INTO public.app_users(id,email,role,is_active)
  VALUES(v_admin,'gallery-ci@example.invalid','admin',true);
  INSERT INTO public.store_admins(user_id) VALUES(v_admin);
  INSERT INTO mahgold_private.auth_sessions(
    user_id,token_digest,csrf_digest,expires_at
  ) VALUES(v_admin,v_digest,repeat('b',64),now()+interval '1 hour');

  INSERT INTO public.products(
    id,name,category,description,image_url,weight_grams,karat,price_toman,pricing_mode,stock,is_active
  ) VALUES(v_product,'CI gallery product','انگشتر','',NULL,1,18,1,'manual',0,true);

  INSERT INTO mahgold_private.media_upload_audit(
    admin_user_id,object_key,mime_type,width,height,byte_size
  ) VALUES
    (v_admin,'11111111-1111-4111-8111-111111111111.webp','image/webp',800,800,1024)
  RETURNING id INTO v_media_one;

  INSERT INTO mahgold_private.media_upload_audit(
    admin_user_id,object_key,mime_type,width,height,byte_size
  ) VALUES
    (v_admin,'22222222-2222-4222-8222-222222222222.webp','image/webp',900,900,2048)
  RETURNING id INTO v_media_two;

  INSERT INTO mahgold_private.media_upload_audit(
    admin_user_id,object_key,mime_type,width,height,byte_size
  ) VALUES
    (v_admin,'33333333-3333-4333-8333-333333333333.webp','image/webp',640,640,1536)
  RETURNING id INTO v_media_three;

  IF mahgold_private.get_public_media_metadata('33333333-3333-4333-8333-333333333333.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'unassigned_media_must_remain_private';
  END IF;

  INSERT INTO public.categories(id,name,slug,description,icon,sort_order,is_active)
  VALUES(
    v_category,
    'دسته رسانه ' || left(v_category::text,8),
    replace(v_category::text,'-',''),
    '',
    '/media/33333333-3333-4333-8333-333333333333.webp',
    5,
    true
  );
  IF mahgold_private.get_public_media_metadata('33333333-3333-4333-8333-333333333333.webp') IS NULL THEN
    RAISE EXCEPTION 'active_category_image_must_be_public';
  END IF;
  UPDATE public.categories SET is_active=false WHERE id=v_category;
  IF mahgold_private.get_public_media_metadata('33333333-3333-4333-8333-333333333333.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'inactive_category_image_must_remain_private';
  END IF;
  UPDATE public.categories SET is_active=true,icon=NULL WHERE id=v_category;
  IF mahgold_private.get_public_media_metadata('33333333-3333-4333-8333-333333333333.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'detached_category_image_must_remain_private';
  END IF;

  v_result := mahgold_private.admin_set_product_gallery(
    v_digest,v_product,ARRAY[v_media_two,v_media_one]::bigint[]
  );
  IF jsonb_array_length(v_result->'media_ids') <> 2 THEN
    RAISE EXCEPTION 'gallery_set_did_not_return_two_media_ids';
  END IF;

  SELECT image_url INTO v_image_url FROM public.products WHERE id=v_product;
  IF v_image_url <> '/media/22222222-2222-4222-8222-222222222222.webp' THEN
    RAISE EXCEPTION 'legacy_primary_image_url_not_synchronized';
  END IF;

  v_gallery := mahgold_private.get_public_product_gallery(v_product);
  IF jsonb_array_length(v_gallery) <> 2
     OR v_gallery->0->>'key' <> '22222222-2222-4222-8222-222222222222.webp'
     OR v_gallery->1->>'key' <> '11111111-1111-4111-8111-111111111111.webp' THEN
    RAISE EXCEPTION 'public_gallery_order_or_projection_invalid';
  END IF;
  IF mahgold_private.get_public_media_metadata('11111111-1111-4111-8111-111111111111.webp') IS NULL
     OR mahgold_private.get_public_media_metadata('22222222-2222-4222-8222-222222222222.webp') IS NULL
     OR mahgold_private.get_public_media_metadata('33333333-3333-4333-8333-333333333333.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'only_active_product_gallery_media_may_be_public';
  END IF;

  v_admin_gallery := mahgold_private.admin_get_product_gallery(v_digest,v_product);
  IF jsonb_array_length(v_admin_gallery) <> 2
     OR (v_admin_gallery->0->>'media_id')::bigint <> v_media_two
     OR (v_admin_gallery->1->>'media_id')::bigint <> v_media_one THEN
    RAISE EXCEPTION 'admin_gallery_order_or_projection_invalid';
  END IF;

  UPDATE public.products SET is_active=false WHERE id=v_product;
  IF jsonb_array_length(mahgold_private.get_public_product_gallery(v_product)) <> 0
     OR jsonb_array_length(mahgold_private.admin_get_product_gallery(v_digest,v_product)) <> 2 THEN
    RAISE EXCEPTION 'admin_gallery_must_include_inactive_products_only';
  END IF;
  IF mahgold_private.get_public_media_metadata('11111111-1111-4111-8111-111111111111.webp') IS NOT NULL
     OR mahgold_private.get_public_media_metadata('22222222-2222-4222-8222-222222222222.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'inactive_product_media_must_be_private';
  END IF;
  UPDATE public.products SET is_active=true WHERE id=v_product;

  BEGIN
    PERFORM mahgold_private.admin_get_product_gallery(repeat('f',64),v_product);
    RAISE EXCEPTION 'admin_gallery_getter_accepted_invalid_session';
  EXCEPTION WHEN SQLSTATE '28000' THEN NULL;
  END;

  BEGIN
    UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_media_one;
    RAISE EXCEPTION 'linked_gallery_media_was_soft_deleted';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;

  PERFORM mahgold_private.admin_set_product_gallery(v_digest,v_product,ARRAY[]::bigint[]);
  IF jsonb_array_length(mahgold_private.get_public_product_gallery(v_product)) <> 0 THEN
    RAISE EXCEPTION 'gallery_clear_failed';
  END IF;
  SELECT image_url INTO v_image_url FROM public.products WHERE id=v_product;
  IF v_image_url IS NOT NULL THEN
    RAISE EXCEPTION 'legacy_primary_image_not_cleared';
  END IF;
  IF mahgold_private.get_public_media_metadata('11111111-1111-4111-8111-111111111111.webp') IS NOT NULL
     OR mahgold_private.get_public_media_metadata('22222222-2222-4222-8222-222222222222.webp') IS NOT NULL THEN
    RAISE EXCEPTION 'cleared_gallery_media_must_be_private';
  END IF;

  BEGIN
    PERFORM mahgold_private.admin_set_product_gallery(v_digest,v_product,ARRAY[v_media_one,v_media_one]::bigint[]);
    RAISE EXCEPTION 'duplicate_media_id_was_accepted';
  EXCEPTION WHEN SQLSTATE '22023' THEN NULL;
  END;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_media_one;
  BEGIN
    PERFORM mahgold_private.admin_set_product_gallery(v_digest,v_product,ARRAY[v_media_one]::bigint[]);
    RAISE EXCEPTION 'deleted_media_was_accepted';
  EXCEPTION WHEN SQLSTATE '23503' THEN NULL;
  END;

  IF (SELECT count(*) FROM mahgold_private.product_gallery_admin_audit
      WHERE product_id=v_product AND admin_user_id=v_admin) <> 2 THEN
    RAISE EXCEPTION 'gallery_admin_audit_missing';
  END IF;
END
$mahgold$;

ROLLBACK;
