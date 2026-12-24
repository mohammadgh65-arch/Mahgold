-- Talasanj provider health state (implementation draft; approval required).
-- DRAFT ONLY: do not execute on Stage or Production without separate owner approval.
-- This relation records operational health only; it does not change pricing or quote data.

BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_health_state (
  provider text NOT NULL CHECK (provider = 'talasanj'),
  symbol text NOT NULL CHECK (symbol = 'gold_18k'),
  active_attempt_id uuid NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  last_provider_success_at timestamptz,
  last_sync_success_at timestamptz,
  last_sync_success_observed_at timestamptz,
  last_error_at timestamptz,
  last_error_stage text,
  last_error_code text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (provider, symbol),
  CHECK (
    (last_error_at IS NULL AND last_error_stage IS NULL AND last_error_code IS NULL)
    OR
    (last_error_at IS NOT NULL AND last_error_stage IS NOT NULL AND last_error_code IS NOT NULL)
  ),
  CHECK (
    last_error_stage IS NULL OR last_error_stage IN (
      'provider_network', 'provider_authentication', 'provider_http',
      'provider_response', 'database_ingest', 'health_persistence', 'internal'
    )
  ),
  CHECK (
    last_error_code IS NULL OR last_error_code IN (
      'talasanj_timeout',
      'talasanj_network_error',
      'talasanj_authentication_failed',
      'talasanj_http_error',
      'talasanj_invalid_json',
      'talasanj_invalid_quote_payload',
      'talasanj_quote_rejected_gold_quote_missing',
      'talasanj_quote_rejected_gold_quote_invalid_price',
      'talasanj_quote_rejected_gold_quote_invalid_timestamp',
      'talasanj_quote_rejected_gold_quote_stale',
      'talasanj_quote_rejected_gold_quote_source_live_mismatch',
      'quote_ingest_failed',
      'database_unavailable',
      'health_state_write_failed',
      'quote_sync_failed'
    )
  ),
  CHECK (
    last_sync_success_observed_at IS NULL OR last_sync_success_at IS NOT NULL
  )
);

ALTER TABLE mahgold_private.provider_health_state OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.provider_health_state FROM PUBLIC, mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON TABLE mahgold_private.provider_health_state TO mahgoldi_mahgold_api;

COMMIT;
