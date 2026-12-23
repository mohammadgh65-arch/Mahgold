import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const middlewarePath = new URL('../../../functions/_middleware.js', import.meta.url);
const source = await fs.readFile(middlewarePath, 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const { onRequest } = await import(moduleUrl);
const allowedHosts = [
  'feat-new-store-shop-page-202-202.mahgold-loader-test.pages.dev',
  'fix-preview-categories-query.mahgold-loader-test.pages.dev',
  'feat-mahgold-admin-navigatio.mahgold-loader-test.pages.dev'
];
const env = {
  MAHGOLD_API_ORIGIN: 'https://stage.mah-gold.ir',
  MAHGOLD_API_PROXY_MODE: 'storefront-readonly',
  MAHGOLD_API_PROXY_ALLOWED_HOST: allowedHosts.join(',')
};
const preview = 'https://' + allowedHosts[2];
const productId = '123e4567-e89b-42d3-a456-426614174000';

test('redirects the Preview admin entry to the authenticated Stage panel', async () => {
  const response = await onRequest({
    request: new Request(preview + '/admin'),
    env,
    next: () => new Response('next')
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://stage.mah-gold.ir/admin/catalog');
});

test('keeps admin subroutes on Stage instead of sending them through the read-only API proxy', async () => {
  for (const path of ['/admin/catalog', '/admin/orders', '/admin/site-content-editor', '/admin/media-gallery']) {
    const response = await onRequest({
      request: new Request(preview + path + '?from=preview'),
      env,
      next: () => new Response('next')
    });
    assert.equal(response.status, 302, path);
    assert.equal(response.headers.get('location'), 'https://stage.mah-gold.ir' + path + '?from=preview', path);
  }
});

test('redirects the legacy site-content admin entry to Stage', async () => {
  const response = await onRequest({
    request: new Request(preview + '/admin-site-content'),
    env,
    next: () => new Response('next')
  });
  assert.equal(response.status, 302);
  assert.equal(response.headers.get('location'), 'https://stage.mah-gold.ir/admin/site-content-editor');
});

test('forwards public site-content GET through Stage without browser credentials or query strings', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async request => { forwarded = request; return Response.json({ ok: true, content: {} }); };
  try {
    const request = new Request(preview + '/api/site-content?tracking_id=browser', {
      headers: { Origin: preview, Cookie: 'must-not-forward', Authorization: 'Bearer must-not-forward', 'X-CSRF-Token': 'must-not-forward' }
    });
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(new URL(forwarded.url).origin, 'https://stage.mah-gold.ir');
    assert.equal(new URL(forwarded.url).pathname, '/api/site-content');
    assert.equal(new URL(forwarded.url).search, '');
    assert.equal(forwarded.method, 'GET');
    assert.equal(forwarded.headers.get('accept'), 'application/json');
    for (const header of ['origin', 'cookie', 'authorization', 'x-csrf-token']) assert.equal(forwarded.headers.get(header), null);
  } finally { globalThis.fetch = originalFetch; }
});

test('forwards public category GET through Stage without browser credentials', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async request => { forwarded = request; return Response.json({ ok: true, categories: [] }); };
  try {
    const request = new Request(preview + '/api/categories?utm_source=browser', {
      headers: { Origin: preview, Cookie: 'must-not-forward', Authorization: 'Bearer must-not-forward', 'X-CSRF-Token': 'must-not-forward' }
    });
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(new URL(forwarded.url).origin, 'https://stage.mah-gold.ir');
    assert.equal(new URL(forwarded.url).pathname, '/api/categories');
    assert.equal(new URL(forwarded.url).search, '');
    assert.equal(forwarded.method, 'GET');
    assert.equal(forwarded.headers.get('accept'), 'application/json');
    for (const header of ['origin', 'cookie', 'authorization', 'x-csrf-token']) assert.equal(forwarded.headers.get(header), null);
  } finally { globalThis.fetch = originalFetch; }
});

test('accepts both explicitly configured Preview hostnames', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, products: [] });
  try {
    for (const host of allowedHosts) {
      const response = await onRequest({ request: new Request('https://' + host + '/api/products?limit=1'), env, next: () => new Response('next') });
      assert.equal(response.status, 200, host);
    }
  } finally { globalThis.fetch = originalFetch; }
});

test('forwards only supported catalogue parameters and strips tracking/unknown query keys', async () => {
  const originalFetch = globalThis.fetch;
  let forwardedUrl;
  globalThis.fetch = async request => { forwardedUrl = new URL(request.url); return Response.json({ ok: true, products: [] }); };
  try {
    const query = 'limit=24&category=' + encodeURIComponent('انگشتر') + '&cursor=abc_123&utm_source=browser&tracking_id=xyz&admin=true';
    const response = await onRequest({ request: new Request(preview + '/api/products?' + query), env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(forwardedUrl.origin, 'https://stage.mah-gold.ir');
    assert.equal(forwardedUrl.pathname, '/api/products');
    assert.equal(forwardedUrl.searchParams.get('limit'), '24');
    assert.equal(forwardedUrl.searchParams.get('category'), 'انگشتر');
    assert.equal(forwardedUrl.searchParams.get('cursor'), 'abc_123');
    assert.equal(forwardedUrl.searchParams.has('utm_source'), false);
    assert.equal(forwardedUrl.searchParams.has('tracking_id'), false);
    assert.equal(forwardedUrl.searchParams.has('admin'), false);
  } finally { globalThis.fetch = originalFetch; }
});

test('forwards only a UUID-scoped public product detail GET and strips query strings', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async request => { forwarded = request; return Response.json({ ok: true, product: { id: productId } }); };
  try {
    const request = new Request(preview + '/api/products/' + productId + '?tracking_id=abc', {
      headers: { Cookie: 'must-not-forward', Authorization: 'Bearer must-not-forward', 'X-CSRF-Token': 'must-not-forward' }
    });
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(new URL(forwarded.url).origin, 'https://stage.mah-gold.ir');
    assert.equal(new URL(forwarded.url).pathname, '/api/products/' + productId);
    assert.equal(new URL(forwarded.url).search, '');
    assert.equal(forwarded.method, 'GET');
    for (const header of ['cookie', 'authorization', 'x-csrf-token']) assert.equal(forwarded.headers.get(header), null);
  } finally { globalThis.fetch = originalFetch; }
});

for (const [name, path, method] of [
  ['customer authentication', '/api/auth/otp/request', 'POST'],
  ['cart reads', '/api/cart', 'GET'],
  ['checkout', '/api/checkout', 'POST'],
  ['admin API', '/api/admin/media', 'GET'],
  ['media files', '/media/private.webp', 'GET'],
  ['site content mutation', '/api/site-content', 'PATCH'],
  ['gold quote', '/api/market-quotes/gold-18k', 'GET'],
  ['non-UUID product detail', '/api/products/not-a-uuid', 'GET'],
  ['product detail mutation', '/api/products/' + productId, 'DELETE']
]) {
  test('blocks ' + name + ' from the read-only preview proxy', async () => {
    const originalFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => { called = true; return Response.json({ ok: true }); };
    try {
      const response = await onRequest({ request: new Request(new URL(path, preview), { method }), env, next: () => new Response('next') });
      assert.equal(response.status, 403);
      assert.equal(called, false);
    } finally { globalThis.fetch = originalFetch; }
  });
}

test('blocks every other Pages hostname', async () => {
  const response = await onRequest({ request: new Request('https://another-preview.mahgold-loader-test.pages.dev/api/products?limit=1'), env, next: () => new Response('next') });
  assert.equal(response.status, 403);
});

test('fails closed when the allowed preview hostname is missing', async () => {
  const response = await onRequest({ request: new Request(preview + '/api/products?limit=1'), env: { ...env, MAHGOLD_API_PROXY_ALLOWED_HOST: '' }, next: () => new Response('next') });
  assert.equal(response.status, 403);
});

test('rejects any upstream other than the exact Stage API origin in read-only mode', async () => {
  const response = await onRequest({ request: new Request(preview + '/api/categories'), env: { ...env, MAHGOLD_API_ORIGIN: 'https://example.com' }, next: () => new Response('next') });
  assert.equal(response.status, 503);
});
