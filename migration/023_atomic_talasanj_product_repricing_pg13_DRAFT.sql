-- Stage 43C: atomic Talasanj quote + all eligible auto-product repricing + provenance.
-- PostgreSQL 13 compatible. Draft only; CI uses synthetic rows in a disposable database.
-- This migration is NOT included in the guarded Stage installer and is NOT deployed.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.quote_pricing_batch_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  observation_fingerprint text NOT NULL UNIQUE
    CHECK (observation_fingerprint ~ '^[0-9a-f]{64}$'),
  provider text NOT NULL CHECK (provider = 'talasanj'),
  symbol text NOT NULL CHECK (symbol = 'gold_18k'),
  formula_version smallint NOT NULL CHECK (formula_version = 1),
  eligible_product_count integer NOT NULL CHECK (eligible_product_count >= 0),
  changed_product_count integer NOT NULL CHECK (
    changed_product_count >= 0 AND changed_product_count <= eligible_product_count
  ),
  evaluated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS quote_pricing_batch_audit_evaluated_idx
  ON mahgold_private.quote_pricing_batch_audit(evaluated_at DESC);

CREATE TABLE IF NOT EXISTS mahgold_private.product_price_provenance (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quote_history_id bigint NOT NULL
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  formula_version smallint NOT NULL CHECK (formula_version = 1),
  previous_price_toman bigint NOT NULL CHECK (previous_price_toman >= 0),
  new_price_toman bigint NOT NULL CHECK (new_price_toman >= 0),
  calculation_breakdown jsonb NOT NULL
    CHECK (jsonb_typeof(calculation_breakdown) = 'object'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE(product_id, quote_history_id),
  CHECK (previous_price_toman <> new_price_toman)
);
CREATE INDEX IF NOT EXISTS product_price_provenance_product_created_idx
  ON mahgold_private.product_price_provenance(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_price_provenance_quote_idx
  ON mahgold_private.product_price_provenance(quote_history_id);

CREATE OR REPLACE FUNCTION mahgold_private.reprice_products_for_quote(
  p_quote_id bigint,
  p_history_id bigint
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_eligible_count integer := 0;
  v_changed_count integer := 0;
  v_base numeric;
  v_labor numeric;
  v_profit numeric;
  v_commission numeric;
  v_vat numeric;
  v_total numeric;
  v_rounded_price numeric;
  v_new_price bigint;
BEGIN
  IF p_quote_id IS NULL OR p_history_id IS NULL THEN
    RAISE EXCEPTION 'quote_repricing_context_required' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE id=p_quote_id
  FOR SHARE;
  IF NOT FOUND OR v_quote.symbol <> 'gold_18k' OR v_quote.price_toman <= 0
     OR NOT ((v_quote.source='talasanj' AND v_quote.is_live=true)
          OR (v_quote.source='manual' AND v_quote.is_live=false))
     OR NOT EXISTS (
       SELECT 1 FROM mahgold_private.market_quote_history h
       WHERE h.id=p_history_id AND h.quote_id=p_quote_id
         AND h.symbol='gold_18k' AND h.source=v_quote.source
         AND h.price_toman=v_quote.price_toman
     ) THEN
    RAISE EXCEPTION 'quote_repricing_context_invalid' USING ERRCODE='22023';
  END IF;

  -- The category allow-list mirrors the verified source pricing function.
  -- Inactive products are deliberately included. Lock rows in UUID order.
  FOR v_product IN
    SELECT p.*
    FROM public.products p
    WHERE p.pricing_mode='auto'
      AND p.category IN (
        'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
        'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
      )
    ORDER BY p.id
    FOR UPDATE OF p
  LOOP
    v_eligible_count := v_eligible_count + 1;

    -- Fail closed instead of silently publishing a price under an unreconciled setup.
    IF v_product.weight_grams IS NULL OR v_product.weight_grams <= 0
       OR v_product.karat IS NULL OR v_product.karat <= 0 OR v_product.karat > 24
       OR v_product.labor_mode NOT IN ('percent','per_gram','fixed')
       OR v_product.labor_value IS NULL OR v_product.labor_value < 0
       OR v_product.seller_profit_percent IS NULL OR v_product.seller_profit_percent < 0
       OR v_product.commission_percent IS NULL OR v_product.commission_percent < 0
       OR v_product.markup_percent IS DISTINCT FROM 0::numeric
       OR v_product.vat_percent IS DISTINCT FROM 10::numeric THEN
      RAISE EXCEPTION 'invalid_auto_product_pricing_configuration:%', v_product.id
        USING ERRCODE='22023';
    END IF;

    -- Native PostgreSQL NUMERIC evaluation matches the recovered source formula:
    -- retain full intermediate precision and round exactly once at the final Toman.
    v_base := v_product.weight_grams * v_quote.price_toman
      * (v_product.karat / 18.0);
    IF v_product.labor_mode='per_gram' THEN
      v_labor := v_product.weight_grams * v_product.labor_value;
    ELSIF v_product.labor_mode='fixed' THEN
      v_labor := v_product.labor_value;
    ELSE
      v_labor := v_base * v_product.labor_value / 100.0;
    END IF;
    v_profit := (v_base + v_labor) * v_product.seller_profit_percent / 100.0;
    v_commission := (v_base + v_labor + v_profit)
      * v_product.commission_percent / 100.0;
    v_vat := (v_labor + v_profit + v_commission) * 10.0 / 100.0;
    v_total := v_base + v_labor + v_profit + v_commission + v_vat;
    v_rounded_price := round(v_total);

    -- The API calculator intentionally returns a JavaScript safe integer.
    -- Reject before bigint casting so SQL and API cannot diverge or overflow.
    IF v_rounded_price < 0 OR v_rounded_price > 9007199254740991 THEN
      RAISE EXCEPTION 'calculated_price_out_of_range:%', v_product.id
        USING ERRCODE='22003';
    END IF;
    v_new_price := v_rounded_price::bigint;

    IF v_product.price_toman IS DISTINCT FROM v_new_price THEN
      UPDATE public.products
      SET price_toman=v_new_price
      WHERE id=v_product.id;

      INSERT INTO mahgold_private.product_price_provenance(
        product_id,quote_history_id,formula_version,
        previous_price_toman,new_price_toman,calculation_breakdown
      ) VALUES (
        v_product.id,p_history_id,1,
        v_product.price_toman,v_new_price,
        jsonb_build_object(
          'gold_rate_toman',v_quote.price_toman,
          'gold_value_toman',v_base,
          'labor_toman',v_labor,
          'seller_profit_toman',v_profit,
          'commission_toman',v_commission,
          'vat_toman',v_vat,
          'pricing_breakdown',jsonb_build_object(
            'formula_version',1,
            'weight_grams',v_product.weight_grams,
            'karat',v_product.karat,
            'labor_mode',v_product.labor_mode,
            'labor_value',v_product.labor_value,
            'seller_profit_percent',v_product.seller_profit_percent,
            'commission_percent',v_product.commission_percent,
            'vat_percent',v_product.vat_percent
          )
        )
      );
      v_changed_count := v_changed_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.ingest_talasanj_gold18_quote(
  p_price_toman numeric,
  p_observed_at timestamptz,
  p_provider_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_existing_history mahgold_private.market_quote_history%ROWTYPE;
  v_history_id bigint;
  v_fingerprint text;
  v_now timestamptz := transaction_timestamp();
  v_eligible_count integer := 0;
  v_changed_count integer := 0;
  v_repricing jsonb;
  v_handoff_id uuid;
  v_handoff_actor uuid;
  v_handoff_reason text;
  v_previous_manual_price numeric(18,2);
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_observed_at IS NULL
     OR p_observed_at < v_now - interval '5 minutes'
     OR p_observed_at > v_now + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < v_now - interval '5 minutes'
        OR p_provider_updated_at > v_now + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  -- One serialization domain for this provider/symbol; the lock is transaction-scoped.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  v_fingerprint := encode(
    sha256(convert_to(
      'talasanj' || chr(31) || 'gold_18k' || chr(31) ||
      floor(extract(epoch FROM p_observed_at) * 1000)::bigint::text || chr(31) ||
      to_char(p_price_toman, 'FM9999999999999990.00'),
      'UTF8'
    )),
    'hex'
  );

  -- Replays return the original result and do not repeat pricing side effects.
  SELECT * INTO v_existing_history
  FROM mahgold_private.market_quote_history
  WHERE source='talasanj' AND symbol='gold_18k'
    AND observation_fingerprint=v_fingerprint
  ORDER BY id
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate',true,'quote_id',v_existing_history.quote_id,
      'history_id',v_existing_history.id,'symbol','gold_18k',
      'source','talasanj','observed_at',v_existing_history.observed_at,
      'repriced_products',0
    );
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;

  IF FOUND THEN
    IF p_observed_at < v_quote.observed_at THEN
      RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
    END IF;
    IF p_observed_at = v_quote.observed_at THEN
      IF v_quote.source='talasanj' AND p_price_toman = v_quote.price_toman THEN
        RETURN jsonb_build_object(
          'duplicate',true,'quote_id',v_quote.id,'history_id',NULL,
          'symbol','gold_18k','source','talasanj',
          'observed_at',v_quote.observed_at,'repriced_products',0
        );
      END IF;
      RAISE EXCEPTION 'conflicting_talasanj_observation_at_same_timestamp' USING ERRCODE='22023';
    END IF;

    IF v_quote.source='manual' AND v_quote.is_live=false THEN
      v_previous_manual_price := v_quote.price_toman;
      SELECT id,actor_user_id,reason
      INTO v_handoff_id,v_handoff_actor,v_handoff_reason
      FROM mahgold_private.provider_handoff_authorizations
      WHERE symbol='gold_18k' AND quote_id=v_quote.id
        AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > v_now
      FOR UPDATE;
      IF v_handoff_id IS NULL THEN
        RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
      END IF;
      UPDATE mahgold_private.provider_handoff_authorizations
      SET consumed_at=v_now
      WHERE id=v_handoff_id AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > v_now;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
      END IF;
    ELSIF v_quote.source <> 'talasanj' OR v_quote.is_live <> true THEN
      RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
    END IF;

    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='talasanj',
        observed_at=p_observed_at,
        is_live=true,
        provider_updated_at=p_provider_updated_at
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',
      p_observed_at,true,p_provider_updated_at
    ) RETURNING * INTO v_quote;
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at,v_fingerprint
  ) RETURNING id INTO v_history_id;

  IF v_handoff_id IS NOT NULL THEN
    INSERT INTO mahgold_private.provider_handoff_audit(
      authorization_id,quote_history_id,quote_id,actor_user_id,
      previous_manual_price_toman,accepted_provider_price_toman,reason
    ) VALUES(
      v_handoff_id,v_history_id,v_quote.id,v_handoff_actor,
      v_previous_manual_price,v_quote.price_toman,v_handoff_reason
    );
  END IF;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  -- Required accepted-evaluation audit. Any failure aborts quote, history and product writes.
  INSERT INTO mahgold_private.quote_pricing_batch_audit(
    quote_history_id,observation_fingerprint,provider,symbol,
    formula_version,eligible_product_count,changed_product_count
  ) VALUES (
    v_history_id,v_fingerprint,'talasanj','gold_18k',
    1,v_eligible_count,v_changed_count
  );

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE
    SET price_provider_status='connected',updated_at=v_now;

  RETURN jsonb_build_object(
    'duplicate',false,'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.quote_pricing_batch_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.product_price_provenance OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.reprice_products_for_quote(bigint,bigint)
  OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.quote_pricing_batch_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON TABLE mahgold_private.product_price_provenance FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.reprice_products_for_quote(bigint,bigint)
  FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  TO mahgoldi_mahgold_api;

COMMIT;
