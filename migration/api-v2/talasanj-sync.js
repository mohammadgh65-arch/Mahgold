'use strict';

const crypto = require('node:crypto');
const express = require('express');
const rateLimit = require('express-rate-limit');
const {
  createProviderHealthRecorder,
  classifyProviderFailure
} = require('./provider-health');

function digest(value) {
  return crypto.createHash('sha256').update(value).digest();
}

function createTalasanjSyncRouter({ pool, client = null, syncSecret = null, pricingCertificationCheck = null }) {
  if (!pool || typeof pool.query !== 'function') throw new Error('pool is required');
  const router = express.Router();
  const syncLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { ok: false, error: 'rate_limit_exceeded' }
  });
  const health = createProviderHealthRecorder({ pool });

  // Scope provider throttling to this internal endpoint, not every route on the root-mounted router.
  router.post('/internal/market-quotes/gold-18k/sync', syncLimiter, async (req, res) => {
    let pricingCertified = false;
    try {
      pricingCertified = typeof pricingCertificationCheck === 'function' &&
        await pricingCertificationCheck() === true;
    } catch (_) {
      pricingCertified = false;
    }
    if (!pricingCertified) {
      return res.status(503).json({ ok: false, error: 'pricing_reconciliation_pending' });
    }
    if (!client || typeof client.fetchGold18kQuote !== 'function' ||
        typeof syncSecret !== 'string' || Buffer.byteLength(syncSecret, 'utf8') < 32) {
      return res.status(503).json({ ok: false, error: 'quote_sync_not_configured' });
    }

    const authorization = req.get('Authorization') || '';
    const match = /^Bearer ([A-Za-z0-9._~-]{32,512})$/.exec(authorization);
    if (!match || !crypto.timingSafeEqual(digest(match[1]), digest(syncSecret))) {
      return res.status(401).json({ ok: false, error: 'unauthorized' });
    }
    if (req.body && Object.keys(req.body).length) {
      return res.status(400).json({ ok: false, error: 'request_body_not_allowed' });
    }

    // Hold a database session lock across provider fetch + ingestion so multiple
    // cPanel cron invocations or app workers cannot overlap a Talasanj sync.
    let lockClient;
    try {
      lockClient = await pool.connect();
      const lockResult = await lockClient.query(
        "SELECT pg_try_advisory_lock(hashtext('mahgold:talasanj:sync-runner')) AS acquired"
      );
      if (lockResult.rows[0]?.acquired !== true) {
        lockClient.release();
        return res.status(409).json({ ok: false, error: 'sync_already_running' });
      }
    } catch (_) {
      if (lockClient) {
        try {
          await lockClient.query(
            "SELECT pg_advisory_unlock(hashtext('mahgold:talasanj:sync-runner'))"
          );
        } catch (_) {}
        lockClient.release();
      }
      return res.status(503).json({ ok: false, error: 'quote_sync_unavailable' });
    }

    let trackingEnabled = false;
    let failureRecorded = false;
    let attemptId;
    try {
      attemptId = health.newAttemptId();
      // Health persistence is best-effort and isolated from the atomic quote-ingestion transaction.
      trackingEnabled = await health.beginAttempt(attemptId);
      const quote = await client.fetchGold18kQuote();
      if (trackingEnabled) await health.markProviderSuccess(attemptId);

      let result;
      try {
        result = await pool.query(
          'SELECT mahgold_private.ingest_talasanj_gold18_quote($1::numeric,$2::timestamptz,$3::timestamptz) AS data',
          [quote.price_toman, quote.observed_at, quote.provider_updated_at || quote.observed_at]
        );
      } catch (error) {
        if (trackingEnabled) {
          const failure = classifyProviderFailure(error, 'database_ingest');
          await health.markFailure(attemptId, failure);
          failureRecorded = true;
        }
        throw error;
      }

      if (trackingEnabled) await health.markSyncSuccess(attemptId, quote.observed_at);
      return res.json({ ok: true, quote: result.rows[0].data });
    } catch (error) {
      if (trackingEnabled && !failureRecorded) {
        const failure = classifyProviderFailure(error);
        await health.markFailure(attemptId, failure);
      }
      const code = error && typeof error.code === 'string' &&
        /^[a-z0-9_]{1,80}$/.test(error.code) ? error.code : 'quote_sync_failed';
      // Keep database/provider diagnostics useful without exposing SQL or bound values.
      console.error('Talasanj quote sync failed:', {
        code,
        name: typeof error?.name === 'string' ? error.name : undefined,
        severity: typeof error?.severity === 'string' ? error.severity : undefined,
        position: typeof error?.position === 'string' ? error.position : undefined,
        schema: typeof error?.schema === 'string' ? error.schema : undefined,
        table: typeof error?.table === 'string' ? error.table : undefined,
        column: typeof error?.column === 'string' ? error.column : undefined,
        constraint: typeof error?.constraint === 'string' ? error.constraint : undefined,
        routine: typeof error?.routine === 'string' ? error.routine : undefined,
        file: typeof error?.file === 'string' ? error.file : undefined,
        line: typeof error?.line === 'string' ? error.line : undefined
      });
      return res.status(503).json({ ok: false, error: 'quote_sync_unavailable' });
    } finally {
      try {
        await lockClient.query(
          "SELECT pg_advisory_unlock(hashtext('mahgold:talasanj:sync-runner'))"
        );
      } catch (_) {}
      lockClient.release();
    }
  });

  return router;
}

module.exports = { createTalasanjSyncRouter };
