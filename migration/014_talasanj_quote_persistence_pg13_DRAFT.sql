-- Stage 43A: atomic Talasanj quote persistence and append-only history.
-- No product repricing is performed here. PostgreSQL 13 compatible; staging/CI only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.market_quote_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  symbol text NOT NULL,
  price_toman numeric(18,2) NOT NULL CHECK (price_toman > 0),
  source text NOT NULL CHECK (source IN ('talasanj','manual')),
  observed_at timestamptz NOT NULL,
  provider_updated_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_quote_history_symbol_received_idx
  ON mahgold_private.market_quote_history(symbol, received_at DESC);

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
  v_history_id bigint;
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < now() - interval '5 minutes'
     OR p_observed_at > now() + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < now() - interval '5 minutes'
        OR p_provider_updated_at > now() + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.market_quotes(
    symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
  ) VALUES(
    'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',p_observed_at,true,p_provider_updated_at
  )
  ON CONFLICT(symbol) DO UPDATE SET
    title=EXCLUDED.title,
    price_toman=EXCLUDED.price_toman,
    source=EXCLUDED.source,
    observed_at=EXCLUDED.observed_at,
    is_live=true,
    provider_updated_at=EXCLUDED.provider_updated_at
  WHERE EXCLUDED.observed_at >= public.market_quotes.observed_at
  RETURNING * INTO v_quote;

  IF v_quote.id IS NULL THEN
    RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at
  ) RETURNING id INTO v_history_id;

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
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
