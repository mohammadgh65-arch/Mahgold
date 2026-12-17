'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  StorefrontApiContractError,
  normalizeProductsResponse,
  normalizeCategoriesResponse,
  normalizeStoreSettingsResponse,
  normalizeGoldQuoteResponse,
  normalizeSiteContentResponse
} = require('./storefront-api-normalizers');

test('products unwrap the independent API envelope without inventing prices', () => {
  const products = normalizeProductsResponse({ ok: true, products: [{
    id: 'p1', name: 'انگشتر', category: 'انگشتر', price_toman: '1250000',
    pricing_mode: 'manual', pricing_status: 'manual', pricing_verified: true,
    stock: 2, seller_profit_percent: '7.0000'
  }] });
  assert.equal(products.length, 1);
  assert.equal(products[0].id, 'p1');
  assert.equal(products[0].price_toman, '1250000');
  assert.equal(products[0].pricing_mode, 'manual');
  assert.equal(products[0].pricing_verified, true);
  assert.equal(Object.hasOwn(products[0], 'seller_profit_percent'), false);
});

test('products fail closed for unknown pricing modes and malformed records', () => {
  const [product] = normalizeProductsResponse({ ok: true, products: [{
    id: 'p2', name: 'گردنبند', category: 'گردنبند', pricing_mode: 'legacy',
    price_toman: null
  }] });
  assert.equal(product.pricing_mode, 'unknown');
  assert.equal(product.pricing_verified, false);
  assert.throws(() => normalizeProductsResponse({ ok: true, products: [
    { id: 'p3', name: 'سکه', category: 'سکه' }
  ] }), StorefrontApiContractError);
  assert.throws(() => normalizeProductsResponse({ ok: true, products: [
    { id: 'p4', name: 'النگو', category: 'النگو', price_toman: '12.5' }
  ] }), /invalid_product_price/);
  assert.throws(() => normalizeProductsResponse({ ok: true, products: {} }), /invalid_products_response/);
});

test('products reject unsuccessful and malformed API envelopes', () => {
  assert.throws(() => normalizeProductsResponse({ ok: false, error: 'database_unavailable' }),
    error => error.code === 'database_unavailable');
  assert.throws(() => normalizeProductsResponse(null), /invalid_products_response/);
});

test('categories accept all ten categories supported by the catalog API', () => {
  const categories = normalizeCategoriesResponse({ ok: true, categories: [
    { id: 'c1', name: 'انگشتر', slug: 'rings', sort_order: 2 },
    { id: 'c2', name: 'گوشواره', slug: 'earrings', sort_order: 3 },
    { id: 'c3', name: 'سرویس طلا', slug: 'sets', sort_order: 4 }
  ] });
  assert.deepEqual(categories, [
    { id: 'c1', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 2 },
    { id: 'c2', name: 'گوشواره', slug: 'earrings', description: '', icon: null, sort_order: 3 },
    { id: 'c3', name: 'سرویس طلا', slug: 'sets', description: '', icon: null, sort_order: 4 }
  ]);
  assert.throws(() => normalizeCategoriesResponse({ ok: true, categories: [
    { name: 'سکه', slug: 'coins' }
  ] }), /invalid_category_record/);
  assert.throws(() => normalizeCategoriesResponse({ ok: true, categories: null }),
    /invalid_categories_response/);
});

test('store settings expose only the public settings projection', () => {
  assert.deepEqual(normalizeStoreSettingsResponse({ ok: true, settings: {
    store_name: 'مه‌گلد', currency: 'IRR', price_provider_status: 'available',
    updated_at: '2026-12-15T12:00:00.000Z', default_markup_percent: 99
  } }), {
    store_name: 'مه‌گلد', currency: 'IRR', price_provider_status: 'available',
    updated_at: '2026-12-15T12:00:00.000Z'
  });
  assert.equal(normalizeStoreSettingsResponse({ ok: true, settings: null }), null);
  assert.throws(() => normalizeStoreSettingsResponse({ ok: true, settings: [] }),
    /invalid_store_settings_response/);
});

test('gold quote accepts fresh live provider quotes and fresh manual quotes with matching live flags', () => {
  const quote = normalizeGoldQuoteResponse({ ok: true, quote: {
    symbol: 'gold_18k', title: 'طلای ۱۸ عیار', price_toman: '5000000.00',
    source: 'talasanj', observed_at: '2026-12-15T12:00:00.000Z', is_live: true
  } });
  assert.equal(quote.price_toman, '5000000.00');
  assert.equal(quote.is_live, true);
  const manualQuote = normalizeGoldQuoteResponse({ ok: true, quote: {
    symbol: 'gold_18k', title: 'طلای ۱۸ عیار', price_toman: '5100000',
    source: 'manual', observed_at: '2026-12-15T12:00:00.000Z', is_live: false
  } });
  assert.equal(manualQuote.source, 'manual');
  assert.equal(manualQuote.is_live, false);
  for (const invalid of [
    null,
    { symbol: 'gold18', price_toman: '5000000', observed_at: '2026-12-15T12:00:00.000Z', is_live: true },
    { symbol: 'gold_18k', price_toman: '0', observed_at: '2026-12-15T12:00:00.000Z', is_live: true },
    { symbol: 'gold_18k', price_toman: '5000000', observed_at: 'invalid', is_live: true },
    { symbol: 'gold_18k', price_toman: '5000000', source: 'talasanj', observed_at: '2026-12-15T12:00:00.000Z', is_live: false },
    { symbol: 'gold_18k', price_toman: '5000000', source: 'manual', observed_at: '2026-12-15T12:00:00.000Z', is_live: true }
  ]) {
    assert.throws(() => normalizeGoldQuoteResponse({ ok: true, quote: invalid }),
      error => error.code === 'market_quote_unavailable');
  }
  assert.throws(() => normalizeGoldQuoteResponse({
    ok: false, error: 'market_quote_unavailable'
  }), error => error.code === 'market_quote_unavailable');
});

test('site content accepts only the independent API object envelope', () => {
  const content = {
    storeName: 'مه‌گلد',
    slogan: 'طلایی',
    top1: 'پیام راست',
    top2: 'پیام چپ',
    phone: '02100000000',
    address: 'نشانی',
    footer: 'پاورقی',
    categories: ['انگشتر'],
    categoryImages: { انگشتر: '/media/ring.webp' },
    heroImages: ['/media/hero.webp'],
    specials: [{ kicker: 'ویژه', title: 'کارت', sub: 'زیرعنوان', category: 'انگشتر', image: '/media/special.webp' }]
  };
  assert.deepEqual(normalizeSiteContentResponse({ ok: true, content }), {
    content, updated_at: null
  });
  assert.throws(() => normalizeSiteContentResponse({ ok: true, content: [] }),
    /invalid_site_content_response/);
  assert.throws(() => normalizeSiteContentResponse({ ok: true, content: null }),
    /invalid_site_content_response/);
});
