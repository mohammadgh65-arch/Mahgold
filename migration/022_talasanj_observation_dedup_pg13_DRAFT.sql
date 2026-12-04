-- Stage 43B: deterministic observation-level deduplication for Talasanj.
-- PostgreSQL 13 compatible. Draft only; never execute against live/production databases.
-- This does NOT add provider event identity and does NOT reprice products.
BEGIN;

ALTER TABLE mahgold_private.market_quote_history
  ADD COLUMN IF NOT EXISTS observation_fingerprint text;

-- Backfill existing synthetic/stage history deterministically. If historical duplicate
-- observations exist, the unique index below fails closed rather than deleting history.
UPDATE mahgold_private.market_quote_history
SET observation_fingerprint = encode(
  sha256(convert_to(
    source || chr(31) || symbol || chr(31) ||
    floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
    to_char(price_toman, 'FM9999999999999990.00'),
    'UTF8'
  )),
  'hex'
)
WHERE observation_fingerprint IS NULL;

ALTER TABLE mahgold_private.market_quote_history
  ALTER COLUMN observation_fingerprint SET NOT NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='mahgold_private.market_quote_history'::regclass
      AND conname='market_quote_history_fingerprint_format_check'
  ) THEN
    ALTER TABLE mahgold_private.market_quote_history
      ADD CONSTRAINT market_quote_history_fingerprint_format_check
      CHECK (observation_fingerprint ~ '^[0-9a-f]{64}

CREATE UNIQUE INDEX IF NOT EXISTS market_quote_history_observation_uq
  ON mahgold_private.market_quote_history(source, symbol, observation_fingerprint);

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
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < v_now - interval '5 minutes'
     OR p_observed_at > v_now + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < v_now - interval '5 minutes'
        OR p_provider_updated_at > v_now + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  -- Provider + symbol serialization prevents concurrent deliveries from racing.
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

  -- A replay is idempotent even if a newer quote has since become current.
  SELECT * INTO v_existing_history
  FROM mahgold_private.market_quote_history
  WHERE source='talasanj' AND symbol='gold_18k'
    AND observation_fingerprint=v_fingerprint
  ORDER BY id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate',true,
      'quote_id',v_existing_history.quote_id,
      'history_id',v_existing_history.id,
      'symbol','gold_18k',
      'source','talasanj',
      'observed_at',v_existing_history.observed_at
    );
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;

  IF FOUND THEN
    -- Provider sync never performs a source handoff or overwrites a manual quote.
    IF v_quote.source <> 'talasanj' THEN
      RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
    END IF;
    IF p_observed_at < v_quote.observed_at THEN
      RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
    END IF;
    IF p_observed_at = v_quote.observed_at THEN
      IF p_price_toman = v_quote.price_toman THEN
        -- Same timestamp and price, but a legacy row may predate fingerprinting.
        RETURN jsonb_build_object(
          'duplicate',true,'quote_id',v_quote.id,'history_id',NULL,
          'symbol','gold_18k','source','talasanj','observed_at',v_quote.observed_at
        );
      END IF;
      RAISE EXCEPTION 'conflicting_talasanj_observation_at_same_timestamp' USING ERRCODE='22023';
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

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE
    SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
    'duplicate',false,
    'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live
  );
END;
$$;

ALTER TABLE mahgold_private.market_quote_history OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.market_quote_history FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) TO mahgoldi_mahgold_api;

COMMIT;
);
  END IF;
END
$constraint$;

CREATE UNIQUE INDEX IF NOT EXISTS market_quote_history_observation_uq
  ON mahgold_private.market_quote_history(source, symbol, observation_fingerprint);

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
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < v_now - interval '5 minutes'
     OR p_observed_at > v_now + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < v_now - interval '5 minutes'
        OR p_provider_updated_at > v_now + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  -- Provider + symbol serialization prevents concurrent deliveries from racing.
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

  -- A replay is idempotent even if a newer quote has since become current.
  SELECT * INTO v_existing_history
  FROM mahgold_private.market_quote_history
  WHERE source='talasanj' AND symbol='gold_18k'
    AND observation_fingerprint=v_fingerprint
  ORDER BY id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate',true,
      'quote_id',v_existing_history.quote_id,
      'history_id',v_existing_history.id,
      'symbol','gold_18k',
      'source','talasanj',
      'observed_at',v_existing_history.observed_at
    );
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;

  IF FOUND THEN
    -- Provider sync never performs a source handoff or overwrites a manual quote.
    IF v_quote.source <> 'talasanj' THEN
      RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
    END IF;
    IF p_observed_at < v_quote.observed_at THEN
      RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
    END IF;
    IF p_observed_at = v_quote.observed_at THEN
      IF p_price_toman = v_quote.price_toman THEN
        -- Same timestamp and price, but a legacy row may predate fingerprinting.
        RETURN jsonb_build_object(
          'duplicate',true,'quote_id',v_quote.id,'history_id',NULL,
          'symbol','gold_18k','source','talasanj','observed_at',v_quote.observed_at
        );
      END IF;
      RAISE EXCEPTION 'conflicting_talasanj_observation_at_same_timestamp' USING ERRCODE='22023';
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

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE
    SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
    'duplicate',false,
    'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live
  );
END;
$$;

ALTER TABLE mahgold_private.market_quote_history OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.market_quote_history FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) TO mahgoldi_mahgold_api;

COMMIT;
