'use strict';

const { randomUUID } = require('node:crypto');

const FRESHNESS_LIMIT_SECONDS = 300;

const FAILURE_CODES = Object.freeze({
  talasanj_timeout: ['provider_network', 'talasanj_timeout'],
  talasanj_network_error: ['provider_network', 'talasanj_network_error'],
  talasanj_authentication_failed: ['provider_authentication', 'talasanj_authentication_failed'],
  talasanj_http_error: ['provider_http', 'talasanj_http_error'],
  talasanj_invalid_json: ['provider_response', 'talasanj_invalid_json'],
  talasanj_invalid_quote_payload: ['provider_response', 'talasanj_invalid_quote_payload'],
  talasanj_quote_rejected_gold_quote_missing: ['provider_response', 'talasanj_quote_rejected_gold_quote_missing'],
  talasanj_quote_rejected_gold_quote_invalid_price: ['provider_response', 'talasanj_quote_rejected_gold_quote_invalid_price'],
  talasanj_quote_rejected_gold_quote_invalid_timestamp: ['provider_response', 'talasanj_quote_rejected_gold_quote_invalid_timestamp'],
  talasanj_quote_rejected_gold_quote_stale: ['provider_response', 'talasanj_quote_rejected_gold_quote_stale'],
  talasanj_quote_rejected_gold_quote_source_live_mismatch: ['provider_response', 'talasanj_quote_rejected_gold_quote_source_live_mismatch']
});

function classifyProviderFailure(error, stageHint = null) {
  if (stageHint === 'database_ingest') {
    const sqlState = error && typeof error.code === 'string' ? error.code : '';
    return {
      stage: 'database_ingest',
      code: /^08[0-9A-Z]{3}$/.test(sqlState) ? 'database_unavailable' : 'quote_ingest_failed'
    };
  }
  const code = error && typeof error.code === 'string' ? error.code : '';
  const mapped = FAILURE_CODES[code];
  return mapped
    ? { stage: mapped[0], code: mapped[1] }
    : { stage: 'internal', code: 'quote_sync_failed' };
}

function deriveProviderHealth(state, asOf = new Date()) {
  if (!state || !state.last_sync_success_at) return 'unknown';
  const successAt = new Date(state.last_sync_success_at).getTime();
  const now = new Date(asOf).getTime();
  if (!Number.isFinite(successAt) || !Number.isFinite(now) || successAt > now ||
      now - successAt > FRESHNESS_LIMIT_SECONDS * 1000) return 'unhealthy';
  if (state.last_error_at && new Date(state.last_error_at).getTime() > successAt) return 'degraded';
  return 'healthy';
}

function createProviderHealthRecorder({ pool, logger = console } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');

  function persistenceFailure() {
    try { logger.error('Talasanj provider health persistence failed:', 'health_state_write_failed'); }
    catch (_) {}
  }

  async function write(sql, params) {
    try {
      await pool.query(sql, params);
      return true;
    } catch (_) {
      persistenceFailure();
      return false;
    }
  }

  return {
    newAttemptId: randomUUID,
    async beginAttempt(attemptId) {
      return write(`
        INSERT INTO mahgold_private.provider_health_state
          (provider, symbol, active_attempt_id, last_attempt_at, updated_at)
        VALUES ('talasanj', 'gold_18k', $1::uuid, clock_timestamp(), clock_timestamp())
        ON CONFLICT (provider, symbol) DO UPDATE
          SET active_attempt_id = EXCLUDED.active_attempt_id,
              last_attempt_at = EXCLUDED.last_attempt_at,
              updated_at = EXCLUDED.updated_at
      `, [attemptId]);
    },
    async markProviderSuccess(attemptId) {
      return write(`
        UPDATE mahgold_private.provider_health_state
        SET last_provider_success_at = clock_timestamp(),
            updated_at = clock_timestamp()
        WHERE provider = 'talasanj' AND symbol = 'gold_18k'
          AND active_attempt_id = $1::uuid
      `, [attemptId]);
    },
    async markSyncSuccess(attemptId, observedAt) {
      return write(`
        UPDATE mahgold_private.provider_health_state
        SET last_sync_success_at = clock_timestamp(),
            last_sync_success_observed_at = $2::timestamptz,
            last_error_at = NULL,
            last_error_stage = NULL,
            last_error_code = NULL,
            updated_at = clock_timestamp()
        WHERE provider = 'talasanj' AND symbol = 'gold_18k'
          AND active_attempt_id = $1::uuid
      `, [attemptId, observedAt]);
    },
    async markFailure(attemptId, failure) {
      const safe = failure && FAILURE_CODES[failure.code]
        ? { stage: FAILURE_CODES[failure.code][0], code: FAILURE_CODES[failure.code][1] }
        : failure && failure.stage === 'database_ingest'
          ? { stage: 'database_ingest', code: failure.code === 'database_unavailable' ? 'database_unavailable' : 'quote_ingest_failed' }
          : { stage: 'internal', code: 'quote_sync_failed' };
      return write(`
        UPDATE mahgold_private.provider_health_state
        SET last_error_at = clock_timestamp(),
            last_error_stage = $2,
            last_error_code = $3,
            updated_at = clock_timestamp()
        WHERE provider = 'talasanj' AND symbol = 'gold_18k'
          AND active_attempt_id = $1::uuid
      `, [attemptId, safe.stage, safe.code]);
    }
  };
}

module.exports = {
  FRESHNESS_LIMIT_SECONDS,
  FAILURE_CODES,
  classifyProviderFailure,
  deriveProviderHealth,
  createProviderHealthRecorder
};
