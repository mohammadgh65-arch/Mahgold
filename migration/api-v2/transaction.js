'use strict';

const RETRYABLE_SQLSTATES = new Set(['40P01', '40001']);

function isRetryableTransactionError(error) {
  return Boolean(error && RETRYABLE_SQLSTATES.has(error.code));
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * Run one transaction with bounded retries for PostgreSQL deadlocks and
 * serialization failures only. The callback must be transaction-replay-safe:
 * no email/SMS/payment/provider side effects may occur inside it.
 */
async function withTransaction(pool, work, options = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new Error('pool.connect is required');
  if (typeof work !== 'function') throw new Error('transaction callback is required');

  const maxAttempts = options.maxAttempts === undefined ? 3 : options.maxAttempts;
  const baseDelayMs = options.baseDelayMs === undefined ? 15 : options.baseDelayMs;
  const maxDelayMs = options.maxDelayMs === undefined ? 150 : options.maxDelayMs;
  const sleep = options.sleep || delay;
  const random = options.random || Math.random;

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 5) throw new Error('maxAttempts must be between 1 and 5');
  if (!Number.isFinite(baseDelayMs) || baseDelayMs < 0 || !Number.isFinite(maxDelayMs) || maxDelayMs < baseDelayMs) throw new Error('invalid retry delay bounds');
  if (typeof sleep !== 'function' || typeof random !== 'function') throw new Error('invalid retry dependencies');

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const client = await pool.connect();
    let began = false;
    let committed = false;
    try {
      await client.query('BEGIN');
      began = true;
      const result = await work(client, { attempt });
      await client.query('COMMIT');
      committed = true;
      return result;
    } catch (error) {
      if (began && !committed) {
        await client.query('ROLLBACK').catch(() => {});
      }
      if (!isRetryableTransactionError(error) || attempt === maxAttempts) throw error;
      const ceiling = Math.min(maxDelayMs, baseDelayMs * (2 ** (attempt - 1)));
      const jitter = Math.floor(Math.max(0, Math.min(0.999999, Number(random()) || 0)) * (ceiling + 1));
      await sleep(jitter);
    } finally {
      client.release();
    }
  }
  throw new Error('transaction_retry_exhausted');
}

module.exports = { RETRYABLE_SQLSTATES, isRetryableTransactionError, withTransaction };
