'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTalasanjClient, TalasanjError, API_URL } = require('./talasanj');

const NOW = Date.parse('2026-12-03T12:00:00.000Z');
const KEY = 'ts_live_test_key_for_unit_tests_123456';
const payload = {
  updated_at: new Date(NOW).toISOString(),
  unit: 'toman',
  prices: { gram18: { price: 26217739 } }
};

test('Talasanj client requests the documented endpoint with server-only bearer key and client attribution headers', async () => {
  let request;
  const client = createTalasanjClient({
    apiKey: KEY,
    now: () => NOW,
    fetchImpl: async (url, options) => {
      request = { url, options };
      return { ok: true, json: async () => payload };
    }
  });
  const quote = await client.fetchGold18kQuote();
  assert.equal(request.url, API_URL);
  assert.equal(request.options.headers.Authorization, 'Bearer ' + KEY);
  assert.equal(request.options.headers['X-Client-Name'], 'Mahgold');
  assert.equal(request.options.headers['X-Client-Url'], 'https://mah-gold.ir');
  assert.equal(quote.symbol, 'gold_18k');
  assert.equal(quote.price_toman, '26217739');
  assert.equal(quote.source, 'talasanj');
  assert.equal(quote.is_live, true);
});

test('Talasanj client fails closed when API key is absent or invalid', () => {
  assert.throws(() => createTalasanjClient({ apiKey: '' }), /TALASANJ_KEY is required/);
  assert.throws(() => createTalasanjClient({ apiKey: 'short' }), /TALASANJ_KEY is required/);
});

test('Talasanj client maps provider authentication failures without exposing response bodies', async () => {
  const client = createTalasanjClient({
    apiKey: KEY,
    fetchImpl: async () => ({ ok: false, status: 401, text: async () => KEY })
  });
  await assert.rejects(client.fetchGold18kQuote(), error =>
    error instanceof TalasanjError &&
    error.code === 'talasanj_authentication_failed' &&
    error.status === 401 &&
    !error.message.includes(KEY)
  );
});

test('Talasanj client rejects malformed, non-toman, unsafe or stale quote payloads', async () => {
  const cases = [
    [null, 'talasanj_invalid_quote_payload'],
    [{ ...payload, unit: 'rial' }, 'talasanj_invalid_quote_payload'],
    [{ ...payload, prices: { gram18: { price: Number.MAX_SAFE_INTEGER + 1 } } }, 'talasanj_invalid_quote_payload'],
    [{ ...payload, prices: { gram18: { price: 0 } } }, 'talasanj_invalid_quote_payload'],
    [{ ...payload, updated_at: 'not-a-date' }, 'talasanj_invalid_quote_payload'],
    [{ ...payload, updated_at: new Date(NOW - 6 * 60 * 1000).toISOString() }, 'talasanj_quote_rejected_gold_quote_stale']
  ];
  for (const [body, code] of cases) {
    const client = createTalasanjClient({
      apiKey: KEY,
      now: () => NOW,
      fetchImpl: async () => ({ ok: true, json: async () => body })
    });
    await assert.rejects(client.fetchGold18kQuote(), error => error.code === code);
  }
});

test('Talasanj client handles invalid JSON, timeout and network failure safely', async () => {
  const invalidJson = createTalasanjClient({
    apiKey: KEY,
    fetchImpl: async () => ({ ok: true, json: async () => { throw new Error('bad json'); } })
  });
  await assert.rejects(invalidJson.fetchGold18kQuote(), error => error.code === 'talasanj_invalid_json');

  const timeout = createTalasanjClient({
    apiKey: KEY,
    timeoutMs: 500,
    fetchImpl: async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    })
  });
  await assert.rejects(timeout.fetchGold18kQuote(), error => error.code === 'talasanj_timeout');

  const network = createTalasanjClient({
    apiKey: KEY,
    fetchImpl: async () => { throw new Error('network failure'); }
  });
  await assert.rejects(network.fetchGold18kQuote(), error => error.code === 'talasanj_network_error');
});
