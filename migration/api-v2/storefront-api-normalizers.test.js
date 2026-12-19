'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  StorefrontApiContractError,
  normalizeProductsResponse,
  normalizeCategoriesResponse,
  normalizeStoreSettingsResponse,
  normalizeGoldQuoteResponse,
  normalizeSiteContentResponse,
  isSafeCategoryName,
  isSafeCategorySlug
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
    { id: 'p3', name: 'محصول نامعتبر', category: '<script>alert(1)</script>' }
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

test('categories accept approved and manager-created public names while rejecting unsafe records', () => {
  const names = ['انگشتر', 'گردنبند', 'دستبند', 'النگو', 'گوشواره', 'آویز و پلاک', 'زنجیر', 'پابند', 'سرویس طلا', 'سایر زیورآلات', 'دستبند چرمی'];
  const categories = normalizeCategoriesResponse({ ok: true, categories: names.map((name, index) => ({
    id: 'c' + (index + 1), name, slug: index === 10 ? 'leather-bracelets' : 'category-' + (index + 1), sort_order: index + 1
  })) });
  assert.equal(categories.length, 11);
  assert.deepEqual(categories.map(category => category.name), names);
  assert.deepEqual(categories[0], {
    id: 'c1', name: 'انگشتر', slug: 'category-1', description: '', icon: null, sort_order: 1
  });
  assert.throws(() => normalizeCategoriesResponse({ ok: true, categories: [
    { name: '<img src=x onerror=alert(1)>', slug: 'unsafe' }
  ] }), /invalid_category_record/);
  assert.throws(() => normalizeCategoriesResponse({ ok: true, categories: [
    { name: 'دستبند چرمی', slug: '-bad-' }
  ] }), /invalid_category_record/);
  assert.throws(() => normalizeCategoriesResponse({ ok: true, categories: null }),
    /invalid_categories_response/);
  assert.equal(isSafeCategoryName('دستبند چرمی'), true);
  assert.equal(isSafeCategoryName(' <script> '), false);
  assert.equal(isSafeCategorySlug('leather-bracelets'), true);
  assert.equal(isSafeCategorySlug('bad--slug'), false);
});

test('products accept products in all approved and manager-created categories', () => {
  const names = ['انگشتر', 'گردنبند', 'دستبند', 'النگو', 'گوشواره', 'آویز و پلاک', 'زنجیر', 'پابند', 'سرویس طلا', 'سایر زیورآلات', 'دستبند چرمی'];
  const products = normalizeProductsResponse({ ok: true, products: names.map((category, index) => ({
    id: 'p' + (index + 1), name: 'محصول ' + category, category, price_toman: '1000000',
    pricing_mode: 'manual', pricing_status: 'manual', pricing_verified: true
  })) });
  assert.equal(products.length, 11);
  assert.deepEqual(products.map(product => product.category), names);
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

test('gold quote accepts only a live, positive, timestamped 18k quote', () => {
  const quote = normalizeGoldQuoteResponse({ ok: true, quote: {
    symbol: 'gold_18k', title: 'طلای ۱۸ عیار', price_toman: '5000000.00',
    source: 'talasanj', observed_at: '2026-12-15T12:00:00.000Z', is_live: true
  } });
  assert.equal(quote.price_toman, '5000000.00');
  assert.equal(quote.is_live, true);
  for (const invalid of [
    null,
    { symbol: 'gold18', price_toman: '5000000', observed_at: '2026-12-15T12:00:00.000Z', is_live: true },
    { symbol: 'gold_18k', price_toman: '0', observed_at: '2026-12-15T12:00:00.000Z', is_live: true },
    { symbol: 'gold_18k', price_toman: '5000000', observed_at: 'invalid', is_live: true },
    { symbol: 'gold_18k', price_toman: '5000000', observed_at: '2026-12-15T12:00:00.000Z', is_live: false }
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
