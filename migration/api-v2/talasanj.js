'use strict';

const { validateGoldQuote } = require('./pricing');

const API_URL = 'https://talasanj.info/api/v1/prices';
const CLIENT_NAME = 'Mahgold';
const CLIENT_URL = 'https://mah-gold.ir';

class TalasanjError extends Error {
  constructor(code, status = null) {
    super(code);
    this.name = 'TalasanjError';
    this.code = code;
    this.status = status;
  }
}

function createTalasanjClient({
  apiKey,
  fetchImpl = globalThis.fetch,
  timeoutMs = 5000,
  now = () => Date.now()
} = {}) {
  if (typeof apiKey !== 'string' || apiKey.trim().length < 16) {
    throw new Error('TALASANJ_KEY is required');
  }
  if (typeof fetchImpl !== 'function') throw new Error('fetch implementation is required');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30000) {
    throw new Error('timeoutMs must be between 500 and 30000');
  }
  if (typeof now !== 'function') throw new Error('now must be a function');

  return {
    async fetchGold18kQuote() {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(API_URL, {
          method: 'GET',
          headers: {
            Authorization: 'Bearer ' + apiKey,
            'X-Client-Name': CLIENT_NAME,
            'X-Client-Url': CLIENT_URL,
            Accept: 'application/json'
          },
          signal: controller.signal
        });
        if (!response || !response.ok) {
          throw new TalasanjError(
            response && response.status === 401 ? 'talasanj_authentication_failed' : 'talasanj_http_error',
            response ? response.status : null
          );
        }

        let payload;
        try { payload = await response.json(); }
        catch { throw new TalasanjError('talasanj_invalid_json'); }

        const updatedAt = payload && payload.updated_at;
        const timestamp = typeof updatedAt === 'string' ? Date.parse(updatedAt) : NaN;
        const price = payload && payload.prices && payload.prices.gram18 &&
          payload.prices.gram18.price;

        if (!payload || payload.unit !== 'toman' || !Number.isSafeInteger(price) || price <= 0 ||
            !Number.isFinite(timestamp)) {
          throw new TalasanjError('talasanj_invalid_quote_payload');
        }

        const quote = {
          symbol: 'gold_18k',
          title: 'طلای ۱۸ عیار، هر گرم',
          price_toman: String(price),
          source: 'talasanj',
          observed_at: new Date(timestamp).toISOString(),
          provider_updated_at: new Date(timestamp).toISOString(),
          is_live: true
        };
        const validation = validateGoldQuote(quote, now());
        if (!validation.ok) {
          throw new TalasanjError('talasanj_quote_rejected_' + validation.reason);
        }
        return validation.quote;
      } catch (error) {
        if (error instanceof TalasanjError) throw error;
        if (error && error.name === 'AbortError') throw new TalasanjError('talasanj_timeout');
        throw new TalasanjError('talasanj_network_error');
      } finally {
        clearTimeout(timeout);
      }
    }
  };
}

module.exports = { createTalasanjClient, TalasanjError, API_URL };
