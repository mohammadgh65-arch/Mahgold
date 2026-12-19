-- Mahgold Stage 44: immutable audit trail for administrator-driven auto repricing.
-- PostgreSQL 13 compatible. DRAFT ONLY: isolated CI review required before any installation.
-- This migration does not enable automatic pricing or alter existing product/API behavior.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_admin_price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL
    REFERENCES public.products(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL
    REFERENCES public.app_users(id) ON DELETE RESTRICT,
  action text NOT NULL
    CHECK (action IN ('created','updated')),
  pricing_mode text NOT NULL
    CHECK (pricing_mode IN ('manual','auto')),
  previous_price_toman bigint
    CHECK (previous_price_toman IS NULL OR previous_price_toman >= 0),
  new_price_toman bigint NOT NULL CHECK (new_price_toman >= 0),
  quote_history_id bigint
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  calculation_breakdown jsonb,
  pricing_configuration jsonb NOT NULL
    CHECK (jsonb_typeof(pricing_configuration) = 'object'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT product_admin_price_history_auto_evidence_check CHECK (
    (pricing_mode = 'auto'
      AND quote_history_id IS NOT NULL
      AND calculation_breakdown IS NOT NULL
      AND jsonb_typeof(calculation_breakdown) = 'object')
    OR
    (pricing_mode = 'manual'
      AND quote_history_id IS NULL
      AND calculation_breakdown IS NULL)
  ),
  CONSTRAINT product_admin_price_history_changed_check CHECK (
    previous_price_toman IS NULL OR previous_price_toman <> new_price_toman
  )
);

CREATE INDEX IF NOT EXISTS product_admin_price_history_product_created_idx
  ON mahgold_private.product_admin_price_history(product_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS product_admin_price_history_admin_created_idx
  ON mahgold_private.product_admin_price_history(admin_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS product_admin_price_history_quote_idx
  ON mahgold_private.product_admin_price_history(quote_history_id)
  WHERE quote_history_id IS NOT NULL;

ALTER TABLE mahgold_private.product_admin_price_history
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_price_history
  FROM PUBLIC, mahgoldi_mahgold_api;

COMMENT ON TABLE mahgold_private.product_admin_price_history IS
  'Immutable audit evidence for price changes initiated by an authenticated administrator; separate from provider quote batch provenance.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.event_key IS
  'Caller-generated idempotency key for one atomic admin product mutation.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.quote_history_id IS
  'Exact accepted gold_18k quote history row used for automatic calculation; null for manual pricing.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.pricing_configuration IS
  'Private financial inputs captured at the time of the admin price change; never exposed in public catalog responses.';

COMMIT;
