-- Forward-only replacement for migration 024 under the approved one-login MFA policy.
-- PostgreSQL 13 compatible; disposable CI only until separately approved.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_set_manual_gold18_quote(
  p_session_digest text,
  p_step_up_digest text,
  p_price_toman numeric,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_session_id uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_quote_found boolean := false;
  v_history_id bigint;
  v_audit_id bigint;
  v_fingerprint text;
  v_action text;
  v_previous_source text;
  v_previous_price numeric(18,2);
  v_repricing jsonb;
  v_eligible_count integer;
  v_changed_count integer;
  v_reason text;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64} IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_manual_quote_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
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

  -- Serialize manual writes with provider ingestion and all quote repricing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  v_quote_found := FOUND;
  IF v_quote_found THEN
    v_previous_source := v_quote.source;
    v_previous_price := v_quote.price_toman;
    v_action := 'updated';
  ELSE
    v_previous_source := NULL;
    v_previous_price := NULL;
    v_action := 'created';
  END IF;

  -- Both the live admin session and a fresh, one-time Step-up proof are mandatory.
  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;
  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  IF v_quote_found THEN
    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='manual',
        observed_at=v_now,
        is_live=false,
        provider_updated_at=NULL
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'manual',v_now,false,NULL
    ) RETURNING * INTO v_quote;
  END IF;

  -- Manual event fingerprints use a distinct namespace and random action ID;
  -- they are not Talasanj provider event identifiers.
  v_fingerprint := encode(
    sha256(convert_to(
      'manual' || chr(31) || 'gold_18k' || chr(31) ||
      v_admin::text || chr(31) || v_now::text || chr(31) ||
      trunc(p_price_toman)::text || chr(31) || gen_random_uuid()::text,
      'UTF8'
    )),
    'hex'
  );

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,'gold_18k',p_price_toman,'manual',v_now,NULL,v_fingerprint
  ) RETURNING id INTO v_history_id;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  INSERT INTO mahgold_private.manual_quote_audit(
    quote_history_id,quote_id,actor_user_id,step_up_id,session_id,action,
    previous_source,previous_price_toman,new_price_toman,reason,
    eligible_product_count,changed_product_count
  ) VALUES(
    v_history_id,v_quote.id,v_admin,v_step_up_id,v_session_id,v_action,
    v_previous_source,v_previous_price,p_price_toman,v_reason,
    v_eligible_count,v_changed_count
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,
    'history_id',v_history_id,
    'audit_id',v_audit_id,
    'symbol','gold_18k',
    'price_toman',v_quote.price_toman,
    'source','manual',
    'is_live',false,
    'action',v_action,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.manual_quote_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.manual_quote_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
ALTER FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.manual_quote_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  TO mahgoldi_mahgold_api;

COMMIT;

COMMIT;

     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64} IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_manual_quote_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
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

  -- Serialize manual writes with provider ingestion and all quote repricing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  v_quote_found := FOUND;
  IF v_quote_found THEN
    v_previous_source := v_quote.source;
    v_previous_price := v_quote.price_toman;
    v_action := 'updated';
  ELSE
    v_previous_source := NULL;
    v_previous_price := NULL;
    v_action := 'created';
  END IF;

  -- The authenticated one-hour admin session authorizes this quote mutation.
  IF v_quote_found THEN
    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='manual',
        observed_at=v_now,
        is_live=false,
        provider_updated_at=NULL
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'manual',v_now,false,NULL
    ) RETURNING * INTO v_quote;
  END IF;

  -- Manual event fingerprints use a distinct namespace and random action ID;
  -- they are not Talasanj provider event identifiers.
  v_fingerprint := encode(
    sha256(convert_to(
      'manual' || chr(31) || 'gold_18k' || chr(31) ||
      v_admin::text || chr(31) || v_now::text || chr(31) ||
      trunc(p_price_toman)::text || chr(31) || gen_random_uuid()::text,
      'UTF8'
    )),
    'hex'
  );

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,'gold_18k',p_price_toman,'manual',v_now,NULL,v_fingerprint
  ) RETURNING id INTO v_history_id;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  INSERT INTO mahgold_private.manual_quote_audit(
    quote_history_id,quote_id,actor_user_id,session_id,action,
    previous_source,previous_price_toman,new_price_toman,reason,
    eligible_product_count,changed_product_count
  ) VALUES(
    v_history_id,v_quote.id,v_admin,v_session_id,v_action,
    v_previous_source,v_previous_price,p_price_toman,v_reason,
    v_eligible_count,v_changed_count
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,
    'history_id',v_history_id,
    'audit_id',v_audit_id,
    'symbol','gold_18k',
    'price_toman',v_quote.price_toman,
    'source','manual',
    'is_live',false,
    'action',v_action,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.manual_quote_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.manual_quote_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
ALTER FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.manual_quote_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  TO mahgoldi_mahgold_api;

COMMIT;

COMMIT;

     OR p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_manual_quote_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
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

  -- Serialize manual writes with provider ingestion and all quote repricing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  v_quote_found := FOUND;
  IF v_quote_found THEN
    v_previous_source := v_quote.source;
    v_previous_price := v_quote.price_toman;
    v_action := 'updated';
  ELSE
    v_previous_source := NULL;
    v_previous_price := NULL;
    v_action := 'created';
  END IF;

  -- The authenticated one-hour admin session authorizes this quote mutation.
  IF v_quote_found THEN
    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='manual',
        observed_at=v_now,
        is_live=false,
        provider_updated_at=NULL
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'manual',v_now,false,NULL
    ) RETURNING * INTO v_quote;
  END IF;

  -- Manual event fingerprints use a distinct namespace and random action ID;
  -- they are not Talasanj provider event identifiers.
  v_fingerprint := encode(
    sha256(convert_to(
      'manual' || chr(31) || 'gold_18k' || chr(31) ||
      v_admin::text || chr(31) || v_now::text || chr(31) ||
      trunc(p_price_toman)::text || chr(31) || gen_random_uuid()::text,
      'UTF8'
    )),
    'hex'
  );

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,'gold_18k',p_price_toman,'manual',v_now,NULL,v_fingerprint
  ) RETURNING id INTO v_history_id;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  INSERT INTO mahgold_private.manual_quote_audit(
    quote_history_id,quote_id,actor_user_id,session_id,action,
    previous_source,previous_price_toman,new_price_toman,reason,
    eligible_product_count,changed_product_count
  ) VALUES(
    v_history_id,v_quote.id,v_admin,v_session_id,v_action,
    v_previous_source,v_previous_price,p_price_toman,v_reason,
    v_eligible_count,v_changed_count
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,
    'history_id',v_history_id,
    'audit_id',v_audit_id,
    'symbol','gold_18k',
    'price_toman',v_quote.price_toman,
    'source','manual',
    'is_live',false,
    'action',v_action,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.manual_quote_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.manual_quote_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
ALTER FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.manual_quote_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  TO mahgoldi_mahgold_api;

COMMIT;

COMMIT;
