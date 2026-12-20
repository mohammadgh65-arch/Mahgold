-- Mahgold Stage 45: session-authorized manual/automatic product pricing.
-- PostgreSQL 13 compatible. Draft only; isolated CI installation required.
-- Preserves inventory ledger guard, admin session checks and product audit trail.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_product(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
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
  v_previous_price bigint;
  v_stock integer;
  v_is_active boolean;
  v_tag text;
  v_attributes jsonb;
  v_pricing_mode text;
  v_labor_mode text;
  v_labor_value numeric(14,4);
  v_seller_profit_percent numeric(8,4);
  v_commission_percent numeric(8,4);
  v_vat_percent numeric(8,4);
  v_quote public.market_quotes%ROWTYPE;
  v_quote_history_id bigint;
  v_now timestamptz := transaction_timestamp();
  v_recalculate_auto boolean := true;
  v_gold_value numeric;
  v_labor numeric;
  v_profit numeric;
  v_commission numeric;
  v_vat numeric;
  v_total numeric;
  v_breakdown jsonb;
  v_pricing_configuration jsonb;
  v_allowed text[] := ARRAY[
    'name','category','description','image_url','weight_grams','karat',
    'price_toman','stock','is_active','pricing_mode','tag','attributes',
    'labor_mode','labor_value','seller_profit_percent','commission_percent','vat_percent'
  ];
  v_financial_fields text[] := ARRAY[
    'labor_mode','labor_value','seller_profit_percent','commission_percent','vat_percent'
  ];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE='22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_proof_id;
  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  IF jsonb_typeof(p_payload->'pricing_mode') IS DISTINCT FROM 'string'
     OR p_payload->>'pricing_mode' NOT IN ('manual','auto') THEN
    RAISE EXCEPTION 'invalid_product_pricing_mode' USING ERRCODE='22023';
  END IF;
  v_pricing_mode := p_payload->>'pricing_mode';

  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'category')) NOT BETWEEN 2 AND 80
     OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.name=p_payload->>'category')
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(p_payload->>'description') > 5000 THEN
    RAISE EXCEPTION 'invalid_product_fields' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') IS DISTINCT FROM 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') IS DISTINCT FROM 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') IS DISTINCT FROM 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE='22023';
  END IF;

  IF v_pricing_mode='manual' THEN
    IF NOT (p_payload ? 'price_toman')
       OR jsonb_typeof(p_payload->'price_toman') IS DISTINCT FROM 'number'
       OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
       OR (p_payload->>'price_toman')::numeric > 9007199254740991
       OR p_payload ?| v_financial_fields THEN
      RAISE EXCEPTION 'invalid_manual_product_price' USING ERRCODE='22023';
    END IF;
    v_price := (p_payload->>'price_toman')::bigint;
    v_pricing_configuration := '{}'::jsonb;
  ELSE
    IF p_payload ? 'price_toman'
       OR NOT (p_payload ?& v_financial_fields)
       OR p_payload->>'category' NOT IN (
         'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
         'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
       )
       OR jsonb_typeof(p_payload->'labor_mode') IS DISTINCT FROM 'string'
       OR p_payload->>'labor_mode' NOT IN ('percent','per_gram','fixed')
       OR jsonb_typeof(p_payload->'labor_value') IS DISTINCT FROM 'string'
       OR (p_payload->>'labor_value') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'seller_profit_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'seller_profit_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'commission_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'commission_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'vat_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'vat_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR (p_payload->>'weight_grams')::numeric <= 0 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_labor_mode := p_payload->>'labor_mode';
    v_labor_value := (p_payload->>'labor_value')::numeric(14,4);
    v_seller_profit_percent := (p_payload->>'seller_profit_percent')::numeric(8,4);
    v_commission_percent := (p_payload->>'commission_percent')::numeric(8,4);
    v_vat_percent := (p_payload->>'vat_percent')::numeric(8,4);

    IF v_labor_value < 0 OR v_seller_profit_percent < 0
       OR v_commission_percent < 0 OR v_vat_percent <> 10 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_pricing_configuration := jsonb_build_object(
      'labor_mode',v_labor_mode,'labor_value',v_labor_value::text,
      'seller_profit_percent',v_seller_profit_percent::text,
      'commission_percent',v_commission_percent::text,
      'vat_percent',v_vat_percent::text
    );

  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') IS DISTINCT FROM 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') IS DISTINCT FROM 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes')='object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url'='null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric(12,3);
  v_karat := (p_payload->>'karat')::numeric(5,2);
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag'='null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes','{}'::jsonb);

  -- Serialize automatic saves with Talasanj ingest before either path locks a product or quote.
  IF v_pricing_mode='auto' THEN
    PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));
  END IF;

  -- Lock and inspect the product before any quote read. Non-pricing edits to
  -- an auto-priced product must not fail just because the market quote is stale.
  IF p_product_id IS NULL THEN
    v_action := 'created';
    v_previous_price := NULL;
  ELSE
    SELECT to_jsonb(p),p.price_toman INTO v_before,v_previous_price
    FROM public.products p
    WHERE p.id=p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
    END IF;
    IF (v_before->>'stock')::integer IS DISTINCT FROM (p_payload->>'stock')::integer THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    v_action := 'updated';
  END IF;

  IF v_pricing_mode='auto' THEN
    v_recalculate_auto := p_product_id IS NULL
      OR v_before->>'pricing_mode' IS DISTINCT FROM 'auto'
      OR v_before->>'category' IS DISTINCT FROM p_payload->>'category'
      OR (v_before->>'weight_grams')::numeric IS DISTINCT FROM (p_payload->>'weight_grams')::numeric
      OR (v_before->>'karat')::numeric IS DISTINCT FROM (p_payload->>'karat')::numeric
      OR v_before->>'labor_mode' IS DISTINCT FROM v_labor_mode
      OR (v_before->>'labor_value')::numeric IS DISTINCT FROM v_labor_value
      OR (v_before->>'seller_profit_percent')::numeric IS DISTINCT FROM v_seller_profit_percent
      OR (v_before->>'commission_percent')::numeric IS DISTINCT FROM v_commission_percent
      OR (v_before->>'vat_percent')::numeric IS DISTINCT FROM v_vat_percent
      OR (v_before->>'markup_percent')::numeric IS DISTINCT FROM 0::numeric;

    IF v_recalculate_auto THEN
      SELECT * INTO v_quote
      FROM public.market_quotes
      WHERE symbol='gold_18k'
      FOR SHARE;

      IF NOT FOUND OR v_quote.price_toman <= 0
         OR v_quote.observed_at < v_now - interval '5 minutes'
         OR v_quote.observed_at > v_now + interval '1 minute'
         OR NOT ((v_quote.source='talasanj' AND v_quote.is_live=true)
              OR (v_quote.source='manual' AND v_quote.is_live=false)) THEN
        RAISE EXCEPTION 'gold_quote_stale_or_invalid' USING ERRCODE='22023';
      END IF;

      SELECT h.id INTO v_quote_history_id
      FROM mahgold_private.market_quote_history h
      WHERE h.quote_id=v_quote.id
        AND h.symbol='gold_18k'
        AND h.price_toman=v_quote.price_toman
        AND h.source=v_quote.source
        AND h.observed_at=v_quote.observed_at
      ORDER BY h.id DESC
      LIMIT 1;

      IF v_quote_history_id IS NULL THEN
        RAISE EXCEPTION 'gold_quote_history_missing' USING ERRCODE='22023';
      END IF;

      v_weight := (p_payload->>'weight_grams')::numeric(12,3);
      v_karat := (p_payload->>'karat')::numeric(5,2);
      v_gold_value := v_weight * v_quote.price_toman * (v_karat / 18.0);

      IF v_labor_mode='per_gram' THEN
        v_labor := v_weight * v_labor_value;
      ELSIF v_labor_mode='fixed' THEN
        v_labor := v_labor_value;
      ELSE
        v_labor := v_gold_value * v_labor_value / 100.0;
      END IF;

      v_profit := (v_gold_value + v_labor) * v_seller_profit_percent / 100.0;
      v_commission := (v_gold_value + v_labor + v_profit)
        * v_commission_percent / 100.0;
      v_vat := (v_labor + v_profit + v_commission) * v_vat_percent / 100.0;
      v_total := round(v_gold_value + v_labor + v_profit + v_commission + v_vat);

      IF v_total < 0 OR v_total > 9007199254740991 THEN
        RAISE EXCEPTION 'calculated_price_out_of_range' USING ERRCODE='22003';
      END IF;
      v_price := v_total::bigint;

      v_breakdown := jsonb_build_object(
        'formula_version',1,
        'gold_rate_toman',v_quote.price_toman,
        'gold_value_toman',v_gold_value,
        'labor_toman',v_labor,
        'seller_profit_toman',v_profit,
        'commission_toman',v_commission,
        'vat_toman',v_vat,
        'quote_id',v_quote.id,
        'quote_history_id',v_quote_history_id,
        'quote_source',v_quote.source,
        'quote_observed_at',v_quote.observed_at,
        'pricing_inputs',jsonb_build_object(
          'weight_grams',v_weight,'karat',v_karat,'labor_mode',v_labor_mode,
          'labor_value',v_labor_value,
          'seller_profit_percent',v_seller_profit_percent,
          'commission_percent',v_commission_percent,'vat_percent',v_vat_percent
        )
      );
    ELSE
      v_price := v_previous_price;
    END IF;
  END IF;

  IF p_product_id IS NULL THEN
    IF v_stock <> 0 THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    INSERT INTO public.products(
      name,category,description,image_url,weight_grams,karat,price_toman,
      pricing_mode,stock,is_active,tag,attributes,
      labor_mode,labor_value,seller_profit_percent,commission_percent,vat_percent,markup_percent
    ) VALUES (
      v_name,v_category,v_description,v_image_url,v_weight,v_karat,v_price,
      v_pricing_mode,v_stock,v_is_active,v_tag,v_attributes,
      COALESCE(v_labor_mode,'percent'),COALESCE(v_labor_value,0),
      COALESCE(v_seller_profit_percent,7),COALESCE(v_commission_percent,0),
      COALESCE(v_vat_percent,10),0
    ) RETURNING id INTO v_product_id;
  ELSE
    UPDATE public.products SET
      name=v_name,category=v_category,description=v_description,
      image_url=v_image_url,weight_grams=v_weight,karat=v_karat,
      price_toman=v_price,pricing_mode=v_pricing_mode,stock=v_stock,
      is_active=v_is_active,tag=v_tag,attributes=v_attributes,
      labor_mode=CASE WHEN v_pricing_mode='auto' THEN v_labor_mode ELSE labor_mode END,
      labor_value=CASE WHEN v_pricing_mode='auto' THEN v_labor_value ELSE labor_value END,
      seller_profit_percent=CASE WHEN v_pricing_mode='auto' THEN v_seller_profit_percent ELSE seller_profit_percent END,
      commission_percent=CASE WHEN v_pricing_mode='auto' THEN v_commission_percent ELSE commission_percent END,
      vat_percent=CASE WHEN v_pricing_mode='auto' THEN v_vat_percent ELSE vat_percent END,
      markup_percent=CASE WHEN v_pricing_mode='auto' THEN 0 ELSE markup_percent END
    WHERE id=p_product_id;
    v_product_id := p_product_id;
    v_stock := (v_before->>'stock')::integer;
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id=v_product_id;

  IF v_previous_price IS DISTINCT FROM v_price THEN
    INSERT INTO mahgold_private.product_admin_price_history(
      product_id,admin_user_id,action,pricing_mode,previous_price_toman,
      new_price_toman,quote_history_id,calculation_breakdown,pricing_configuration
    ) VALUES (
      v_product_id,v_admin,v_action,v_pricing_mode,v_previous_price,
      v_price,CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END,
      CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_breakdown ELSE NULL END,
      v_pricing_configuration
    );
  END IF;

  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id,product_id,action,before_data,after_data
  ) VALUES(v_admin,v_product_id,v_action,v_before,v_after);

  RETURN jsonb_build_object(
    'product_id',v_product_id,'action',v_action,'name',v_name,
    'category',v_category,'price_toman',v_price,'pricing_mode',v_pricing_mode,
    'stock',v_stock,'is_active',v_is_active,
    'quote_history_id',CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  TO mahgoldi_mahgold_api;

COMMIT;

     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE='22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  IF p_step_up_digest IS NOT NULL THEN
    UPDATE mahgold_private.admin_step_up
    SET consumed_at=v_now
    WHERE user_id=v_admin AND proof_digest=p_step_up_digest
      AND action_scope='product.catalog'
      AND consumed_at IS NULL AND revoked_at IS NULL
      AND expires_at > v_now
    RETURNING id INTO v_proof_id;
    IF v_proof_id IS NULL THEN
      RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
    END IF;
  END IF;

  IF jsonb_typeof(p_payload->'pricing_mode') IS DISTINCT FROM 'string'
     OR p_payload->>'pricing_mode' NOT IN ('manual','auto') THEN
    RAISE EXCEPTION 'invalid_product_pricing_mode' USING ERRCODE='22023';
  END IF;
  v_pricing_mode := p_payload->>'pricing_mode';

  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'category')) NOT BETWEEN 2 AND 80
     OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.name=p_payload->>'category')
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(p_payload->>'description') > 5000 THEN
    RAISE EXCEPTION 'invalid_product_fields' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') IS DISTINCT FROM 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') IS DISTINCT FROM 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') IS DISTINCT FROM 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE='22023';
  END IF;

  IF v_pricing_mode='manual' THEN
    IF NOT (p_payload ? 'price_toman')
       OR jsonb_typeof(p_payload->'price_toman') IS DISTINCT FROM 'number'
       OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
       OR (p_payload->>'price_toman')::numeric > 9007199254740991
       OR p_payload ?| v_financial_fields THEN
      RAISE EXCEPTION 'invalid_manual_product_price' USING ERRCODE='22023';
    END IF;
    v_price := (p_payload->>'price_toman')::bigint;
    v_pricing_configuration := '{}'::jsonb;
  ELSE
    IF p_payload ? 'price_toman'
       OR NOT (p_payload ?& v_financial_fields)
       OR p_payload->>'category' NOT IN (
         'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
         'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
       )
       OR jsonb_typeof(p_payload->'labor_mode') IS DISTINCT FROM 'string'
       OR p_payload->>'labor_mode' NOT IN ('percent','per_gram','fixed')
       OR jsonb_typeof(p_payload->'labor_value') IS DISTINCT FROM 'string'
       OR (p_payload->>'labor_value') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'seller_profit_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'seller_profit_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'commission_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'commission_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'vat_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'vat_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR (p_payload->>'weight_grams')::numeric <= 0 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_labor_mode := p_payload->>'labor_mode';
    v_labor_value := (p_payload->>'labor_value')::numeric(14,4);
    v_seller_profit_percent := (p_payload->>'seller_profit_percent')::numeric(8,4);
    v_commission_percent := (p_payload->>'commission_percent')::numeric(8,4);
    v_vat_percent := (p_payload->>'vat_percent')::numeric(8,4);

    IF v_labor_value < 0 OR v_seller_profit_percent < 0
       OR v_commission_percent < 0 OR v_vat_percent <> 10 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_pricing_configuration := jsonb_build_object(
      'labor_mode',v_labor_mode,'labor_value',v_labor_value::text,
      'seller_profit_percent',v_seller_profit_percent::text,
      'commission_percent',v_commission_percent::text,
      'vat_percent',v_vat_percent::text
    );

  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') IS DISTINCT FROM 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') IS DISTINCT FROM 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes')='object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url'='null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric(12,3);
  v_karat := (p_payload->>'karat')::numeric(5,2);
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag'='null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes','{}'::jsonb);

  -- Serialize automatic saves with Talasanj ingest before either path locks a product or quote.
  IF v_pricing_mode='auto' THEN
    PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));
  END IF;

  -- Lock and inspect the product before any quote read. Non-pricing edits to
  -- an auto-priced product must not fail just because the market quote is stale.
  IF p_product_id IS NULL THEN
    v_action := 'created';
    v_previous_price := NULL;
  ELSE
    SELECT to_jsonb(p),p.price_toman INTO v_before,v_previous_price
    FROM public.products p
    WHERE p.id=p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
    END IF;
    IF (v_before->>'stock')::integer IS DISTINCT FROM (p_payload->>'stock')::integer THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    v_action := 'updated';
  END IF;

  IF v_pricing_mode='auto' THEN
    v_recalculate_auto := p_product_id IS NULL
      OR v_before->>'pricing_mode' IS DISTINCT FROM 'auto'
      OR v_before->>'category' IS DISTINCT FROM p_payload->>'category'
      OR (v_before->>'weight_grams')::numeric IS DISTINCT FROM (p_payload->>'weight_grams')::numeric
      OR (v_before->>'karat')::numeric IS DISTINCT FROM (p_payload->>'karat')::numeric
      OR v_before->>'labor_mode' IS DISTINCT FROM v_labor_mode
      OR (v_before->>'labor_value')::numeric IS DISTINCT FROM v_labor_value
      OR (v_before->>'seller_profit_percent')::numeric IS DISTINCT FROM v_seller_profit_percent
      OR (v_before->>'commission_percent')::numeric IS DISTINCT FROM v_commission_percent
      OR (v_before->>'vat_percent')::numeric IS DISTINCT FROM v_vat_percent
      OR (v_before->>'markup_percent')::numeric IS DISTINCT FROM 0::numeric;

    IF v_recalculate_auto THEN
      SELECT * INTO v_quote
      FROM public.market_quotes
      WHERE symbol='gold_18k'
      FOR SHARE;

      IF NOT FOUND OR v_quote.price_toman <= 0
         OR v_quote.observed_at < v_now - interval '5 minutes'
         OR v_quote.observed_at > v_now + interval '1 minute'
         OR NOT ((v_quote.source='talasanj' AND v_quote.is_live=true)
              OR (v_quote.source='manual' AND v_quote.is_live=false)) THEN
        RAISE EXCEPTION 'gold_quote_stale_or_invalid' USING ERRCODE='22023';
      END IF;

      SELECT h.id INTO v_quote_history_id
      FROM mahgold_private.market_quote_history h
      WHERE h.quote_id=v_quote.id
        AND h.symbol='gold_18k'
        AND h.price_toman=v_quote.price_toman
        AND h.source=v_quote.source
        AND h.observed_at=v_quote.observed_at
      ORDER BY h.id DESC
      LIMIT 1;

      IF v_quote_history_id IS NULL THEN
        RAISE EXCEPTION 'gold_quote_history_missing' USING ERRCODE='22023';
      END IF;

      v_weight := (p_payload->>'weight_grams')::numeric(12,3);
      v_karat := (p_payload->>'karat')::numeric(5,2);
      v_gold_value := v_weight * v_quote.price_toman * (v_karat / 18.0);

      IF v_labor_mode='per_gram' THEN
        v_labor := v_weight * v_labor_value;
      ELSIF v_labor_mode='fixed' THEN
        v_labor := v_labor_value;
      ELSE
        v_labor := v_gold_value * v_labor_value / 100.0;
      END IF;

      v_profit := (v_gold_value + v_labor) * v_seller_profit_percent / 100.0;
      v_commission := (v_gold_value + v_labor + v_profit)
        * v_commission_percent / 100.0;
      v_vat := (v_labor + v_profit + v_commission) * v_vat_percent / 100.0;
      v_total := round(v_gold_value + v_labor + v_profit + v_commission + v_vat);

      IF v_total < 0 OR v_total > 9007199254740991 THEN
        RAISE EXCEPTION 'calculated_price_out_of_range' USING ERRCODE='22003';
      END IF;
      v_price := v_total::bigint;

      v_breakdown := jsonb_build_object(
        'formula_version',1,
        'gold_rate_toman',v_quote.price_toman,
        'gold_value_toman',v_gold_value,
        'labor_toman',v_labor,
        'seller_profit_toman',v_profit,
        'commission_toman',v_commission,
        'vat_toman',v_vat,
        'quote_id',v_quote.id,
        'quote_history_id',v_quote_history_id,
        'quote_source',v_quote.source,
        'quote_observed_at',v_quote.observed_at,
        'pricing_inputs',jsonb_build_object(
          'weight_grams',v_weight,'karat',v_karat,'labor_mode',v_labor_mode,
          'labor_value',v_labor_value,
          'seller_profit_percent',v_seller_profit_percent,
          'commission_percent',v_commission_percent,'vat_percent',v_vat_percent
        )
      );
    ELSE
      v_price := v_previous_price;
    END IF;
  END IF;

  IF p_product_id IS NULL THEN
    IF v_stock <> 0 THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    INSERT INTO public.products(
      name,category,description,image_url,weight_grams,karat,price_toman,
      pricing_mode,stock,is_active,tag,attributes,
      labor_mode,labor_value,seller_profit_percent,commission_percent,vat_percent,markup_percent
    ) VALUES (
      v_name,v_category,v_description,v_image_url,v_weight,v_karat,v_price,
      v_pricing_mode,v_stock,v_is_active,v_tag,v_attributes,
      COALESCE(v_labor_mode,'percent'),COALESCE(v_labor_value,0),
      COALESCE(v_seller_profit_percent,7),COALESCE(v_commission_percent,0),
      COALESCE(v_vat_percent,10),0
    ) RETURNING id INTO v_product_id;
  ELSE
    UPDATE public.products SET
      name=v_name,category=v_category,description=v_description,
      image_url=v_image_url,weight_grams=v_weight,karat=v_karat,
      price_toman=v_price,pricing_mode=v_pricing_mode,stock=v_stock,
      is_active=v_is_active,tag=v_tag,attributes=v_attributes,
      labor_mode=CASE WHEN v_pricing_mode='auto' THEN v_labor_mode ELSE labor_mode END,
      labor_value=CASE WHEN v_pricing_mode='auto' THEN v_labor_value ELSE labor_value END,
      seller_profit_percent=CASE WHEN v_pricing_mode='auto' THEN v_seller_profit_percent ELSE seller_profit_percent END,
      commission_percent=CASE WHEN v_pricing_mode='auto' THEN v_commission_percent ELSE commission_percent END,
      vat_percent=CASE WHEN v_pricing_mode='auto' THEN v_vat_percent ELSE vat_percent END,
      markup_percent=CASE WHEN v_pricing_mode='auto' THEN 0 ELSE markup_percent END
    WHERE id=p_product_id;
    v_product_id := p_product_id;
    v_stock := (v_before->>'stock')::integer;
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id=v_product_id;

  IF v_previous_price IS DISTINCT FROM v_price THEN
    INSERT INTO mahgold_private.product_admin_price_history(
      product_id,admin_user_id,action,pricing_mode,previous_price_toman,
      new_price_toman,quote_history_id,calculation_breakdown,pricing_configuration
    ) VALUES (
      v_product_id,v_admin,v_action,v_pricing_mode,v_previous_price,
      v_price,CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END,
      CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_breakdown ELSE NULL END,
      v_pricing_configuration
    );
  END IF;

  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id,product_id,action,before_data,after_data
  ) VALUES(v_admin,v_product_id,v_action,v_before,v_after);

  RETURN jsonb_build_object(
    'product_id',v_product_id,'action',v_action,'name',v_name,
    'category',v_category,'price_toman',v_price,'pricing_mode',v_pricing_mode,
    'stock',v_stock,'is_active',v_is_active,
    'quote_history_id',CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  TO mahgoldi_mahgold_api;

COMMIT;
