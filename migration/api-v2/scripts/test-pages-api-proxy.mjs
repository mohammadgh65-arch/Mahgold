import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import test from 'node:test';

const middlewarePath = new URL('../../../functions/_middleware.js', import.meta.url);
const source = await fs.readFile(middlewarePath, 'utf8');
const moduleUrl = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
const { onRequest } = await import(moduleUrl);
const allowedHosts = [
  'feat-new-store-shop-page-202-202.mahgold-loader-test.pages.dev',
  'fix-preview-categories-query.mahgold-loader-test.pages.dev'
];
const env = {
  MAHGOLD_API_ORIGIN: 'https://stage.mah-gold.ir',
  MAHGOLD_API_PROXY_MODE: 'storefront-readonly',
  MAHGOLD_API_PROXY_ALLOWED_HOST: allowedHosts.join(',')
};
const preview = 'https://' + allowedHosts[1];

test('forwards public category GET through Stage without browser credentials', async () => {
  const originalFetch = globalThis.fetch;
  let forwarded;
  globalThis.fetch = async request => {
    forwarded = request;
    return Response.json({ ok: true, categories: [] });
  };
  try {
    const request = new Request(preview + '/api/categories', {
      headers: {
        Origin: preview,
        Cookie: 'customer_session=must-not-forward',
        Authorization: 'Bearer must-not-forward',
        'X-CSRF-Token': 'must-not-forward',
        Accept: 'application/json'
      }
    });
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(new URL(forwarded.url).origin, 'https://stage.mah-gold.ir');
    assert.equal(new URL(forwarded.url).pathname, '/api/categories');
    assert.equal(forwarded.method, 'GET');
    assert.equal(forwarded.headers.get('accept'), 'application/json');
    for (const header of ['origin', 'cookie', 'authorization', 'x-csrf-token']) {
      assert.equal(forwarded.headers.get(header), null, header + ' must not be forwarded');
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('accepts both explicitly configured Preview hostnames', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => Response.json({ ok: true, products: [] });
  try {
    for (const host of allowedHosts) {
      const request = new Request('https://' + host + '/api/products?limit=1');
      const response = await onRequest({ request, env, next: () => new Response('next') });
      assert.equal(response.status, 200, host);
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('ignores incidental query parameters on the fixed public categories endpoint', async () => {
  const originalFetch = globalThis.fetch;
  let forwardedUrl;
  globalThis.fetch = async request => {
    forwardedUrl = new URL(request.url);
    return Response.json({ ok: true, categories: [] });
  };
  try {
    const request = new Request(preview + '/api/categories?utm_source=browser&tracking_id=abc');
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(forwardedUrl.origin, 'https://stage.mah-gold.ir');
    assert.equal(forwardedUrl.pathname, '/api/categories');
    assert.equal(forwardedUrl.search, '');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('forwards only the supported public product query parameters', async () => {
  const originalFetch = globalThis.fetch;
  let forwardedUrl;
  globalThis.fetch = async request => {
    forwardedUrl = new URL(request.url);
    return Response.json({ ok: true, products: [] });
  };
  try {
    const request = new Request(preview + '/api/products?limit=24&category=' + encodeURIComponent('انگشتر') + '&cursor=abc_123');
    const response = await onRequest({ request, env, next: () => new Response('next') });
    assert.equal(response.status, 200);
    assert.equal(forwardedUrl.origin, 'https://stage.mah-gold.ir');
    assert.equal(forwardedUrl.pathname, '/api/products');
    assert.equal(forwardedUrl.searchParams.get('limit'), '24');
    assert.equal(forwardedUrl.searchParams.get('category'), 'انگشتر');
    assert.equal(forwardedUrl.searchParams.get('cursor'), 'abc_123');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const [name, path, method] of [
  ['customer authentication', '/api/auth/otp/request', 'POST'],
  ['cart reads', '/api/cart', 'GET'],
  ['checkout', '/api/checkout', 'POST'],
  ['admin API', '/api/admin/media', 'GET'],
  ['media files', '/media/private.webp', 'GET'],
  ['site content', '/api/site-content', 'GET'],
  ['gold quote', '/api/market-quotes/gold-18k', 'GET'],
  ['product detail', '/api/products/123e4567-e89b-42d3-a456-426614174000', 'GET']
]) {
  test('blocks ' + name + ' from the read-only preview proxy', async () => {
    const originalFetch = globalThis.fetch;
    let called = false;
    globalThis.fetch = async () => { called = true; return Response.json({ ok: true }); };
    try {
      const request = new Request(new URL(path, preview), { method });
      const response = await onRequest({ request, env, next: () => new Response('next') });
      assert.equal(response.status, 403);
      assert.equal(called, false);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
}

test('blocks unapproved query parameters', async () => {
  const request = new Request(preview + '/api/products?limit=24&admin=true');
  const response = await onRequest({ request, env, next: () => new Response('next') });
  assert.equal(response.status, 400);
});

test('blocks every other Pages hostname', async () => {
  const request = new Request('https://another-preview.mahgold-loader-test.pages.dev/api/products?limit=1');
  const response = await onRequest({ request, env, next: () => new Response('next') });
  assert.equal(response.status, 403);
});

test('fails closed when the allowed preview hostname is missing', async () => {
  const request = new Request(preview + '/api/products?limit=1');
  const response = await onRequest({ request, env: { ...env, MAHGOLD_API_PROXY_ALLOWED_HOST: '' }, next: () => new Response('next') });
  assert.equal(response.status, 403);
});

test('rejects any upstream other than the exact Stage API origin in read-only mode', async () => {
  const request = new Request(preview + '/api/categories');
  const response = await onRequest({ request, env: { ...env, MAHGOLD_API_ORIGIN: 'https://example.com' }, next: () => new Response('next') });
  assert.equal(response.status, 503);
});
