'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { createCatalogRouter, parseLimit, parseSearchQuery, parseSort, parseAvailability } = require('./catalog');

const NOW = Date.parse('2026-12-03T12:00:00.000Z');

async function serve(pool, t) {
  const app = express();
  app.use('/api', createCatalogRouter({ pool, now: () => NOW }));
  const server = await new Promise(resolve => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return 'http://127.0.0.1:' + server.address().port;
}

test('catalog limit parser accepts bounded integers only', () => {
  assert.equal(parseLimit(undefined), 50);
  assert.equal(parseLimit('1'), 1);
  assert.equal(parseLimit('100'), 100);
  for (const value of ['0', '101', '-1', '1.5', '1e2', 'abc', ['10']]) {
    assert.equal(parseLimit(value), null);
  }
});

test('catalog search parser accepts bounded plain text and normalizes whitespace', () => {
  assert.deepEqual(parseSearchQuery(undefined), { ok: true, query: null });
  assert.deepEqual(parseSearchQuery('  انگشتر  '), { ok: true, query: 'انگشتر' });
  assert.deepEqual(parseSearchQuery('   '), { ok: true, query: null });
  assert.equal(parseSearchQuery('x'.repeat(101)).ok, false);
  assert.equal(parseSearchQuery('bad\nquery').ok, false);
  assert.equal(parseSearchQuery(['انگشتر']).ok, false);
});


test('catalog availability parser allows all or available only', () => {\n  assert.deepEqual(parseAvailability(undefined), { ok: true, availability: 'all' });\n  assert.deepEqual(parseAvailability('all'), { ok: true, availability: 'all' });\n  assert.deepEqual(parseAvailability('available'), { ok: true, availability: 'available' });\n  for (const value of ['out-of-stock', '', ['available']]) assert.equal(parseAvailability(value).ok, false);\n});\n\ntest('catalog sort parser allows only newest and oldest modes', () => {
  assert.deepEqual(parseSort(undefined), { ok: true, sort: 'newest' });
  assert.deepEqual(parseSort('newest'), { ok: true, sort: 'newest' });
  assert.deepEqual(parseSort('oldest'), { ok: true, sort: 'oldest' });
  for (const value of ['price-asc', 'price-desc', '', ['oldest']]) assert.equal(parseSort(value).ok, false);
});


test('GET categories returns every active category in deterministic display order', async t => {
  let query;
  const rows = [
    { id: 'c1', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 10 },
    { id: 'c2', name: 'دستبند چرمی', slug: 'leather-bracelets', description: '', icon: null, sort_order: 20 }
  ];
  const base = await serve({ async query(sql) {
    query = sql; return { rows, rowCount: rows.length };
  } }, t);
  const response = await fetch(base + '/api/categories');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body, { ok: true, categories: rows });
  assert.match(query, /FROM public\.categories WHERE is_active = true/);
  assert.match(query, /ORDER BY sort_order ASC, name ASC, id ASC/);
  assert.doesNotMatch(query, /name IN/);
});

test('GET product detail returns one active public product with its gallery', async t => {
  const productId = '123e4567-e89b-42d3-a456-426614174000';
  const gallery = [{ media_id: 7, key: 'main.webp', url: '/media/main.webp', width: 900, height: 900, sort_order: 0 }];
  let query, values;
  const row = {
    id: productId, name: 'انگشتر نمونه', category: 'انگشتر',
    description: 'توضیحات محصول', image_url: '/media/main.webp',
    gallery_images: gallery, weight_grams: '2.100', karat: 18,
    price_toman: '12500000', pricing_mode: 'manual', stock: 3,
    tag: 'جدید', attributes: { color: 'yellow' }
  };
  const base = await serve({ async query(sql, params) {
    query = sql; values = params; return { rows: [row], rowCount: 1 };
  } }, t);
  const response = await fetch(base + '/api/products/' + productId);
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.deepEqual(body.product, {
    ...row, pricing_status: 'manual', pricing_verified: true
  });
  assert.deepEqual(values, [productId]);
  assert.match(query, /p\.is_active = true/);
  assert.match(query, /c\.is_active = true/);
  assert.match(query, /get_public_product_gallery\(p\.id\)/);
  assert.doesNotMatch(query, /seller_profit|commission|labor_value/);
});

test('GET product detail rejects malformed IDs and hides missing or inactive products', async t => {
  let queries = 0;
  const base = await serve({ async query() {
    queries += 1; return { rows: [], rowCount: 0 };
  } }, t);
  const invalid = await fetch(base + '/api/products/not-a-uuid');
  assert.equal(invalid.status, 400);
  assert.equal((await invalid.json()).error, 'invalid_product_id');
  const missing = await fetch(base + '/api/products/123e4567-e89b-42d3-a456-426614174000');
  assert.equal(missing.status, 404);
  assert.equal((await missing.json()).error, 'product_not_found');
  assert.equal(queries, 1);
});

test('GET products applies parameterized category and full-text substring search filters', async t => {
  let query, values, categoryLookupValues;
  const rows = [{
    id: 'p1', name: 'Ring', category: 'انگشتر', price_toman: '1250000',
    pricing_mode: 'manual', stock: 4, seller_profit_percent: '7.0000'
  }];
  const base = await serve({ async query(sql, params) {
    if (sql.startsWith('SELECT 1 FROM public.categories')) {
      categoryLookupValues = params;
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }
    query = sql; values = params; return { rows, rowCount: rows.length };
  } }, t);
  const response = await fetch(base + '/api/products?category=' + encodeURIComponent('انگشتر') + '&q=Ring&limit=12');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.search_query, 'Ring');
  assert.deepEqual(body.products, [{
    id: 'p1', name: 'Ring', category: 'انگشتر', price_toman: '1250000',
    pricing_mode: 'manual', stock: 4, pricing_status: 'manual', pricing_verified: true
  }]);
  assert.deepEqual(categoryLookupValues, ['انگشتر']);
  assert.deepEqual(values, ['انگشتر', 'Ring', null, null, 'newest', 'all', 13]);
  assert.match(query, /is_active = true/);
  assert.match(query, /EXISTS \(SELECT 1 FROM public\.categories c/);
  assert.match(query, /c\.is_active = true/);
  assert.doesNotMatch(query, /category IN/);
  assert.match(query, /pricing_mode/);
  assert.match(query, /category = \$1/);
  assert.match(query, /position\(lower\(\$2\) in lower\(name\)\) > 0/);
  assert.match(query, /position\(lower\(\$2\) in lower\(category\)\) > 0/);
  assert.match(query, /position\(lower\(\$2\) in lower\(COALESCE\(description/);
  assert.match(query, /created_at < \$3::timestamptz/);
  assert.match(query, /created_at > \$3::timestamptz/);
  assert.match(query, /created_at = \$3::timestamptz AND id > \$4::uuid/);
  assert.match(query, /ORDER BY created_at DESC, id ASC LIMIT \$6/);
  assert.match(query, /mahgold_private\.get_public_product_gallery\(id\) AS gallery_images/);
  assert.match(query, /created_at::text AS cursor_created_at/);
  assert.doesNotMatch(query, /seller_profit_percent|commission_percent|labor_value/);
});

test('GET products returns the ordered public gallery while preserving the legacy image_url', async t => {
  const gallery = [
    { media_id: 11, key: '123e4567-e89b-42d3-a456-426614174000.webp',
      url: '/media/123e4567-e89b-42d3-a456-426614174000.webp', width: 800, height: 800, sort_order: 0 },
    { media_id: 12, key: '123e4567-e89b-42d3-a456-426614174001.webp',
      url: '/media/123e4567-e89b-42d3-a456-426614174001.webp', width: 800, height: 800, sort_order: 1 }
  ];
  let query;
  const row = {
    id: 'p-gallery', name: 'Gallery ring', category: 'انگشتر',
    image_url: gallery[0].url, gallery_images: gallery,
    price_toman: '1250000', pricing_mode: 'manual'
  };
  const base = await serve({ async query(sql) {
    query = sql;
    return { rows: [row], rowCount: 1 };
  } }, t);
  const response = await fetch(base + '/api/products');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.products[0].image_url, gallery[0].url);
  assert.deepEqual(body.products[0].gallery_images, gallery);
  assert.match(query, /mahgold_private\.get_public_product_gallery\(id\) AS gallery_images/);
});

test('GET products marks automatic and unknown pricing as unverified and not purchasable', async t => {
  const rows = [
    { id: 'auto', name: 'Auto ring', category: 'انگشتر', price_toman: '9000000', stock: 5, pricing_mode: 'auto', seller_profit_percent: '7' },
    { id: 'unknown', name: 'Unknown ring', category: 'انگشتر', price_toman: '8000000', stock: 5, pricing_mode: 'legacy' }
  ];
  const base = await serve({ async query() { return { rows, rowCount: rows.length }; } }, t);
  const response = await fetch(base + '/api/products');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.products[0].pricing_status, 'unverified');
  assert.equal(body.products[0].pricing_verified, false);
  assert.equal(body.products[1].pricing_mode, 'unknown');
  assert.equal(body.products[1].pricing_verified, false);
  assert.equal(body.products[0].is_purchasable, undefined);
  assert.equal(JSON.stringify(body).includes('seller_profit_percent'), false);
});

test('GET products does not verify zero-priced manual products', async t => {
  const rows = [{
    id: 'zero', name: 'Unpriced ring', category: 'انگشتر',
    price_toman: '0', stock: 99, pricing_mode: 'manual'
  }];
  const base = await serve({ async query() { return { rows, rowCount: rows.length }; } }, t);
  const response = await fetch(base + '/api/products');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.products[0].pricing_status, 'unavailable');
  assert.equal(body.products[0].pricing_verified, false);
});

test('GET products accepts an active manager-created category and filters its products', async t => {
  const category = 'دستبند چرمی';
  const product = { id: 'custom-p1', name: 'دستبند چرم و طلا', category,
    price_toman: '2500000', pricing_mode: 'manual', stock: 3 };
  let productQuery, lookupCount = 0;
  const base = await serve({ async query(sql, params) {
    if (sql.startsWith('SELECT 1 FROM public.categories')) {
      lookupCount += 1;
      assert.deepEqual(params, [category]);
      return { rows: [{ '?column?': 1 }], rowCount: 1 };
    }
    productQuery = sql;
    return { rows: [product], rowCount: 1 };
  } }, t);
  const response = await fetch(base + '/api/products?category=' + encodeURIComponent(category));
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.products[0].category, category);
  assert.equal(lookupCount, 1);
  assert.match(productQuery, /c\.is_active = true/);
});

test('GET products rejects inactive or unknown categories before querying products', async t => {
  let productQuery = false;
  const base = await serve({ async query(sql) {
    if (sql.startsWith('SELECT 1 FROM public.categories')) return { rows: [], rowCount: 0 };
    productQuery = true;
    return { rows: [], rowCount: 0 };
  } }, t);
  const response = await fetch(base + '/api/products?category=' + encodeURIComponent('دستبند چرمی'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_catalog_query' });
  assert.equal(productQuery, false);
});

test('GET products rejects unsafe category filters before querying the database', async t => {
  let queried = false;
  const base = await serve({ async query() { queried = true; return { rows: [], rowCount: 0 }; } }, t);
  const response = await fetch(base + '/api/products?category=' + encodeURIComponent('<script>alert(1)</script>'));
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_catalog_query' });
  assert.equal(queried, false);
});

test('GET products returns a stable next cursor and resumes without gaps', async t => {
  const firstId = '00000000-0000-4000-8000-000000000001';
  const secondId = '00000000-0000-4000-8000-000000000002';
  const thirdId = '00000000-0000-4000-8000-000000000003';
  const firstPageRows = [
    { id: firstId, name: 'A', category: 'انگشتر', price_toman: '100', pricing_mode: 'manual',
      cursor_created_at: '2026-12-03 11:00:00+00' },
    { id: secondId, name: 'B', category: 'انگشتر', price_toman: '200', pricing_mode: 'manual',
      cursor_created_at: '2026-12-03 10:00:00+00' },
    { id: thirdId, name: 'C', category: 'انگشتر', price_toman: '300', pricing_mode: 'manual',
      cursor_created_at: '2026-12-03 09:00:00+00' }
  ];
  let calls = 0, secondValues;
  const base = await serve({ async query(_sql, values) {
    calls += 1;
    if (calls === 1) return { rows: firstPageRows, rowCount: firstPageRows.length };
    secondValues = values;
    return { rows: [firstPageRows[2]], rowCount: 1 };
  } }, t);

  const firstResponse = await fetch(base + '/api/products?limit=2');
  const firstBody = await firstResponse.json();
  assert.equal(firstResponse.status, 200);
  assert.deepEqual(firstBody.products.map(p => p.id), [firstId, secondId]);
  assert.equal(firstBody.has_more, true);
  assert.deepEqual(JSON.parse(Buffer.from(firstBody.next_cursor, 'base64url').toString('utf8')), {
    created_at: '2026-12-03 10:00:00+00', id: secondId
  });

  const secondResponse = await fetch(base + '/api/products?limit=2&cursor=' + encodeURIComponent(firstBody.next_cursor));
  const secondBody = await secondResponse.json();
  assert.equal(secondResponse.status, 200);
  assert.deepEqual(secondBody.products.map(p => p.id), [thirdId]);
  assert.equal(secondBody.has_more, false);
  assert.equal(secondBody.next_cursor, null);
  assert.equal(secondValues[2], '2026-12-03 10:00:00+00');
  assert.equal(secondValues[3], secondId);
  assert.equal(secondValues[4], 'newest');
  assert.equal(secondValues[5], 'all');\n  assert.equal(secondValues[6], 3);
});

test('GET products supports oldest-first ordering with stable cursor parameters', async t => {
  let query, values;
  const row = { id: '00000000-0000-4000-8000-000000000001', name: 'Oldest', category: 'انگشتر',
    cursor_created_at: '2026-11-01T10:00:00.000Z' };
  const base = await serve({ async query(sql, params) { query = sql; values = params; return { rows: [row], rowCount: 1 }; } }, t);
  const response = await fetch(base + '/api/products?sort=oldest&limit=1');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.sort, 'oldest');
  assert.ok(query.includes('ORDER BY created_at ASC, id ASC LIMIT $7'));
  assert.deepEqual(values, [null, null, null, null, 'oldest', 'all', 2]);
});

test('GET products filters to positive stock when availability is available', async t => {
  let query, values;
  const rows = [{ id: 'in-stock', name: 'Available ring', category: 'انگشتر', stock: 2 }];
  const base = await serve({ async query(sql, params) { query = sql; values = params; return { rows, rowCount: rows.length }; } }, t);
  const response = await fetch(base + '/api/products?availability=available&sort=oldest&limit=5');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.availability, 'available');
  assert.equal(body.products.length, 1);
  assert.match(query, /COALESCE\(stock, 0\) > 0/);
  assert.deepEqual(values, [null, null, null, null, 'oldest', 'available', 6]);
});

test('GET products rejects malformed search queries before querying the database', async t => {
  let queried = false;
  const base = await serve({ async query() { queried = true; return { rows: [], rowCount: 0 }; } }, t);
  for (const query of ['x'.repeat(101), 'bad\nquery']) {
    const response = await fetch(base + '/api/products?q=' + encodeURIComponent(query));
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), { ok: false, error: 'invalid_catalog_query' });
  }
  assert.equal(queried, false);
});

test('GET products rejects malformed cursors before querying the database', async t => {
  let queried = false;
  const base = await serve({ async query() { queried = true; return { rows: [], rowCount: 0 }; } }, t);
  const response = await fetch(base + '/api/products?cursor=not-valid!');
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_catalog_query' });
  assert.equal(queried, false);
});

test('GET products rejects malformed filters before querying the database', async t => {
  let queried = false;
  const base = await serve({ async query() { queried = true; return { rows: [], rowCount: 0 }; } }, t);
  const response = await fetch(base + '/api/products?availability=unknown');
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { ok: false, error: 'invalid_catalog_query' });
  assert.equal(queried, false);
});

test('GET gold quote returns only a fresh validated source quote', async t => {
  const quote = {
    symbol: 'gold_18k', title: '18k gold', price_toman: '5000000.00',
    source: 'talasanj', is_live: true, observed_at: new Date(NOW - 30_000).toISOString()
  };
  let values;
  const base = await serve({ async query(_sql, params) {
    values = params; return { rowCount: 1, rows: [quote] };
  } }, t);
  const response = await fetch(base + '/api/market-quotes/gold-18k');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.quote.symbol, 'gold_18k');
  assert.deepEqual(values, ['gold_18k']);
});

test('GET gold quote fails closed when the stored quote is stale or absent', async t => {
  const stale = {
    symbol: 'gold_18k', title: '18k gold', price_toman: '5000000.00',
    source: 'talasanj', is_live: true, observed_at: new Date(NOW - 300_001).toISOString()
  };
  const base = await serve({ async query() { return { rowCount: 1, rows: [stale] }; } }, t);
  const response = await fetch(base + '/api/market-quotes/gold-18k');
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.error, 'market_quote_unavailable');
  assert.equal(body.reason, 'gold_quote_stale');
  assert.equal(body.quote, undefined);
});

test('GET gold quote reports unavailable when no row exists', async t => {
  const base = await serve({ async query() { return { rowCount: 0, rows: [] }; } }, t);
  const response = await fetch(base + '/api/market-quotes/gold-18k');
  assert.equal(response.status, 503);
  assert.equal((await response.json()).reason, 'gold_quote_missing');
});


test('GET store settings exposes only approved public fields and omits financial internals', async t => {
  let query;
  const row = {
    store_name: 'مه گلد', currency: 'تومان',
    price_provider_status: 'connected', updated_at: '2026-12-03T12:00:00.000Z'
  };
  const base = await serve({ async query(sql) {
    query = sql;
    return { rowCount: 1, rows: [row] };
  } }, t);
  const response = await fetch(base + '/api/store-settings');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body, { ok: true, settings: row });
  assert.match(query, /SELECT store_name, currency, price_provider_status, updated_at/);
  assert.doesNotMatch(query, /default_markup_percent|api_key|secret/i);
  assert.equal(JSON.stringify(body).includes('default_markup_percent'), false);
});

test('GET store settings returns null when the singleton row is not initialized', async t => {
  const base = await serve({ async query() { return { rowCount: 0, rows: [] }; } }, t);
  const response = await fetch(base + '/api/store-settings');
  assert.deepEqual(await response.json(), { ok: true, settings: null });
});


test('GET site content exposes the independent public content document only', async t => {
  let query;
  const content = {
    slides: [{ title: 'Independent slide', image: '/media/00000000-0000-4000-8000-000000000001.webp' }],
    tiles: [{ name: 'انگشتر', image: '/media/00000000-0000-4000-8000-000000000002.webp' }],
    special_offers: [{ title: 'پیشنهاد ویژه', image: '/media/00000000-0000-4000-8000-000000000003.webp', active: true }]
  };
  const base = await serve({ async query(sql) {
    query = sql;
    return { rowCount: 1, rows: [{ content, updated_at: '2026-12-03T12:00:00.000Z' }] };
  } }, t);
  const response = await fetch(base + '/api/site-content');
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body, { ok: true, content, updated_at: '2026-12-03T12:00:00.000Z' });
  assert.match(query, /SELECT content, updated_at FROM public\.site_content WHERE id=1/);
  assert.doesNotMatch(query, /supabase|auth|secret/i);
});
