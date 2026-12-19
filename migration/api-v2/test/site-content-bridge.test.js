'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..', '..', '..');
const bridgePath = path.join(root, 'site-content-bridge.js');
const middlewarePath = path.join(root, 'functions', '_middleware.js');
const indexPath = path.join(root, 'index.html');
const bridgeSource = fs.readFileSync(bridgePath, 'utf8');

function createBridgeContext(nativeFetch) {
  const listeners = {};
  const appended = [];
  const document = {
    addEventListener(name, callback, options) { listeners[name] = { callback, options }; },
    createElement(tag) { return { tagName: tag.toUpperCase() }; },
    head: { appendChild(node) { appended.push(node); } }
  };
  const window = {
    location: { origin: 'https://stage.mah-gold.ir', assign(value) { window.__adminRedirect = value; } },
    fetch: nativeFetch
  };
  vm.runInNewContext(bridgeSource, {
    window, document, URL, Request, Response, Promise, JSON, String
  }, { filename: 'site-content-bridge.js' });
  window.__documentListeners = listeners;
  window.__appendedScripts = appended;
  return window;
}

test('Cloudflare Pages middleware redirects the old admin entry', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.ok(middleware.includes("url.pathname === '/admin'"));
  assert.ok(middleware.includes('/admin/catalog'));
});

test('Cloudflare Pages middleware proxies independent API paths without rewriting storefront HTML', () => {
  const middleware = fs.readFileSync(middlewarePath, 'utf8');
  assert.ok(middleware.includes('MAHGOLD_API_ORIGIN'));
  assert.ok(middleware.includes('fetch(new Request(upstreamUrl, request))'));
  assert.ok(!middleware.includes('new HTMLRewriter()'));
  assert.ok(!middleware.includes('element.prepend'));
});

test('V102 storefront loads the bridge synchronously before legacy storefront scripts', () => {
  const index = fs.readFileSync(indexPath, 'utf8');
  const bridgeTag = index.indexOf('<script src="/site-content-bridge.js"></script>');
  const storefrontLogic = index.indexOf('const defaults=');
  assert.ok(index.includes('mahgold-v102-trust-strip'));
  assert.ok(bridgeTag >= 0, 'storefront must load the independent content bridge');
  assert.ok(storefrontLogic > bridgeTag, 'bridge must execute before legacy storefront logic');
  assert.ok(!/<script[^>]+src="\/site-content-bridge\.js"[^>]+(?:defer|async)/i.test(index),
    'bridge script must not be deferred or async');
});

test('storefront category rendering supports dynamic names without HTML interpolation', () => {
  const index = fs.readFileSync(indexPath, 'utf8');
  const start = index.indexOf('function renderCats(){');
  const end = index.indexOf('let productAutoTimer=null', start);
  assert.ok(start >= 0 && end > start, 'dynamic category renderer must exist');
  const renderer = index.slice(start, end);
  assert.ok(renderer.includes('rail.replaceChildren()'));
  assert.ok(renderer.includes('label.textContent=name'));
  assert.ok(renderer.includes("button.addEventListener('click',()=>window.setCat(name))"));
  assert.doesNotMatch(renderer, /innerHTML/);
  assert.ok(index.includes('window.mahgoldSiteCategories = [...new Set(apiCategories)]'));
  assert.ok(index.includes("const stored=String(p.cat||p.category||'').trim()"),
    'custom product categories must be preserved by the collection filter');
  const packagedBridge = fs.readFileSync(path.join(root, 'migration', 'api-v2', 'site-content-bridge.js'), 'utf8');
  assert.equal(bridgeSource, packagedBridge, 'root and packaged storefront bridges must remain byte-identical');
});

test('customer auth bridge parses and uses only independent cookie-session APIs', () => {
  const customerPath = path.join(root, 'customer-auth-bridge.js');
  const source = fs.readFileSync(customerPath, 'utf8');
  assert.doesNotThrow(() => new vm.Script(source, { filename: 'customer-auth-bridge.js' }));
  for (const route of [
    '/auth/otp/request', '/auth/otp/verify', '/auth/me', '/auth/csrf',
    '/auth/logout', '/cart', '/orders'
  ]) assert.ok(source.includes(route), 'customer bridge is missing ' + route);
  assert.ok(source.includes("credentials: 'same-origin'"));
  assert.ok(source.includes('nameInput.required = false'), 'hidden signup name must not block SMS login');
  assert.ok(source.includes('code.minLength = 6'), 'six-digit OTP must not inherit the legacy eight-character password minimum');
  assert.ok(source.includes("'X-CSRF-Token'"));
  assert.ok(!source.includes('access_token'));
  assert.ok(source.includes('/checkout'), 'checkout must use the independent customer API');
  assert.ok(source.includes('Idempotency-Key'));
});

test('bridge enables the independent customer adapter, redirects admin, and blocks hosted database calls', async () => {
  const window = createBridgeContext(async () => new Response('unexpected-network', { status: 200 }));
  assert.equal(window.MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED, true);
  assert.equal(typeof window.__documentListeners.DOMContentLoaded.callback, 'function');
  window.__documentListeners.DOMContentLoaded.callback();
  assert.equal(typeof window.openAdmin, 'function');
  window.openAdmin();
  assert.equal(window.__adminRedirect, '/admin');

  const oldUser = await window.fetch('https://project.supabase.co/auth/v1/user', {
    headers: { Authorization: 'Bearer obsolete-customer-token' }
  });
  assert.equal(oldUser.status, 410);
  assert.equal(await oldUser.text(), JSON.stringify({ ok: false, error: 'external_database_connection_disabled' }));
});

test('bridge adapts only legacy site-content GET to the independent API response', async () => {
  const calls = [];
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
  const updatedAt = '2026-12-15T10:00:00.000Z';
  const categoryImage = '/media/123e4567-e89b-42d3-a456-426614174000.webp';
  const window = createBridgeContext(async (input, init) => {
    calls.push({ input: String(input), init });
    if (String(input) === '/api/categories') {
      return new Response(JSON.stringify({
        ok: true, categories: [
          { name: 'انگشتر', icon: categoryImage },
          { name: 'دستبند چرمی', slug: 'leather-bracelets', icon: null }
        ]
      }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response(JSON.stringify({
      ok: true,
      content,
      updated_at: updatedAt
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  });

  const response = await window.fetch(
    'https://project.supabase.co/rest/v1/site_content?id=eq.1&select=content',
    { headers: { apikey: 'public-key' } }
  );
  assert.equal(response.status, 200);
  const expectedContent = {
    ...content,
    categoryImages: { ...content.categoryImages, انگشتر: categoryImage },
    categories: ['انگشتر', 'دستبند چرمی']
  };
  assert.deepEqual(await response.json(), [{ content: expectedContent, updated_at: updatedAt }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].input, '/api/site-content');
  assert.equal(calls[1].input, '/api/categories');
  assert.deepEqual(expectedContent.categories, ['انگشتر', 'دستبند چرمی']);
  assert.equal(calls[0].init.method, 'GET');
  assert.equal(calls[0].init.credentials, 'same-origin');
  assert.equal(calls[0].init.cache, 'no-store');
  assert.equal(calls[0].init.headers.Accept, 'application/json');
});

test('empty independent content preserves the storefront legacy defaults', async () => {
  const window = createBridgeContext(async () =>
    new Response(JSON.stringify({ ok: true, content: {}, updated_at: null }), { status: 200 })
  );
  const response = await window.fetch('https://project.supabase.co/rest/v1/site_content');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{ content: {} }]);

  const index = fs.readFileSync(indexPath, 'utf8');
  assert.match(index, /const defaults=\{storeName:/);
  assert.match(index, /let siteContent=\{\.\.\.defaults\}/);
  for (const key of [
    'storeName', 'slogan', 'top1', 'top2', 'phone', 'address',
    'footer', 'categories', 'categoryImages', 'heroImages', 'specials'
  ]) {
    assert.ok(index.includes(key), `legacy storefront default contract is missing ${key}`);
  }
});

test('bridge blocks all legacy writes and unrelated hosted database endpoints', async () => {
  const calls = [];
  const window = createBridgeContext(async (input, init) => {
    calls.push({ input: String(input), method: init?.method || 'GET' });
    return new Response('unexpected-network', { status: 200 });
  });

  const write = await window.fetch(
    'https://project.supabase.co/rest/v1/site_content?id=eq.1',
    { method: 'PATCH', body: JSON.stringify({ content: { slogan: 'new' } }) }
  );
  assert.equal(write.status, 410);
  assert.deepEqual(await write.json(), { ok: false, error: 'external_database_connection_disabled' });

  const products = await window.fetch('https://project.supabase.co/rest/v1/products?select=*');
  assert.equal(products.status, 410);
  assert.deepEqual(await products.json(), { ok: false, error: 'external_database_connection_disabled' });
  assert.deepEqual(calls, []);
});

test('bridge fails closed when independent content is unavailable or malformed', async () => {
  const unavailable = createBridgeContext(async () =>
    new Response(JSON.stringify({ ok: false, error: 'database_unavailable' }), { status: 503 })
  );
  const failed = await unavailable.fetch('https://project.supabase.co/rest/v1/site_content');
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), [
    { message: 'Independent site content is unavailable' }
  ]);

  const malformed = createBridgeContext(async () =>
    new Response(JSON.stringify({ ok: true, content: [] }), { status: 200 })
  );
  const invalid = await malformed.fetch('https://project.supabase.co/rest/v1/site_content');
  assert.equal(invalid.status, 503);
});

test('bridge coalesces concurrent content reads into one API request', async () => {
  let calls = 0;
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const window = createBridgeContext(async () => {
    calls += 1;
    await pending;
    return new Response(JSON.stringify({
      ok: true,
      content: { slogan: 'مه‌گلد' }
    }), { status: 200 });
  });

  const first = window.fetch('https://project.supabase.co/rest/v1/site_content');
  const second = window.fetch('https://project.supabase.co/rest/v1/site_content?id=eq.1');
  await Promise.resolve();
  assert.equal(calls, 1);
  release();
  const [a, b] = await Promise.all([first, second]);
  assert.deepEqual(await a.json(), await b.json());
});
