'use strict';

const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const { chromium } = require('playwright');

const API_DIR = path.resolve(__dirname, '..');
const BASE_URL = 'http://127.0.0.1:4173';
let server;
let browser;
let serverOutput = '';

async function waitForServer() {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) throw new Error('API process exited before becoming ready: ' + serverOutput);
    try {
      const response = await fetch(BASE_URL + '/api/health');
      if (response.ok) return;
    } catch (_) {}
    await new Promise(resolve => setTimeout(resolve, 150));
  }
  throw new Error('Local isolated API did not become ready: ' + serverOutput);
}

before(async () => {
  const secret = 'e2e-only-secret-value-that-is-never-used-outside-this-process';
  server = spawn(process.execPath, ['app.js'], {
    cwd: API_DIR,
    env: {
      ...process.env,
      NODE_ENV: 'test',
      PORT: '4173',
      DATABASE_URL: 'postgres://e2e_only:e2e_only@127.0.0.1:1/mahgold_e2e_only',
      OTP_HMAC_SECRET: secret,
      RATE_HMAC_SECRET: secret + '-rate',
      RECOVERY_HMAC_SECRET: secret + '-recovery',
      MFA_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      ALLOWED_ORIGINS: '',
      TALASANJ_KEY: '',
      TALASANJ_SYNC_SECRET: '',
      RESEND_API_KEY: '',
      MAHGOLD_EMAIL_FROM: ''
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  server.stdout.on('data', chunk => { serverOutput += chunk.toString(); });
  server.stderr.on('data', chunk => { serverOutput += chunk.toString(); });
  server.on('error', error => { serverOutput += error.message; });
  await waitForServer();
  browser = await chromium.launch({ headless: true });
});

after(async () => {
  if (browser) await browser.close();
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise(resolve => {
      const timeout = setTimeout(resolve, 3000);
      server.once('exit', () => { clearTimeout(timeout); resolve(); });
    });
  }
});

async function loginAsAdmin(page) {
  await page.locator('#adminUsername').fill('stage-admin');
  await page.locator('#adminPassword').fill('test-only-admin-passphrase');
  await page.locator('#loginTotp').fill('123456');
  await page.locator('#authPanel form button[type="submit"]').click();
  await page.locator('#workspace').waitFor({ state: 'visible' });
  if (new URL(page.url()).pathname === '/admin') {
    await page.locator('a.module-card[href="/admin/catalog"]').click();
  }
}

test('admin entry serves the unified RTL dashboard with a single login', async () => {
  const page = await browser.newPage();
  const response = await page.goto(BASE_URL + '/admin');
  assert.equal(response.status(), 200);
  assert.equal(page.url(), BASE_URL + '/admin');
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  assert.equal(await page.locator('meta[name="color-scheme"]').getAttribute('content'), 'light');
  assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'), '#f7f5f0');
  assert.equal(await page.locator('.summary-card').count(), 7);
  assert.equal(await page.locator('#todaySales, #monthSales, #newOrders, #availableUnits, #availableWeight, #outOfStock, #gold18k').count(), 7);
  const dashboardTheme = await page.evaluate(() => ({
    background: getComputedStyle(document.body).backgroundColor,
    text: getComputedStyle(document.body).color
  }));
  assert.equal(dashboardTheme.background, 'rgb(247, 245, 240)');
  assert.equal(dashboardTheme.text, 'rgb(32, 29, 24)');
  await page.getByRole('heading', { name: 'ورود به پنل مدیریت' }).waitFor();
  await page.getByLabel('نام کاربری').waitFor();
  await page.getByLabel('رمز عبور').waitFor();
  await page.getByLabel('کد Google Authenticator').waitFor();
  await page.getByRole('button', { name: 'ورود امن به پنل' }).waitFor();
  assert.equal(await page.locator('#loginForm').isVisible(), true);
  assert.equal(await page.locator('.module-grid > a.module-card[href="/admin/catalog"]').count(), 1);
  assert.equal(await page.locator('.mahgold-admin-navigation a[href="/admin/catalog"]').count(), 1);
  await page.locator('#workspace').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.module-grid').getByText('مشتریان').count(), 1);
  await page.close();
});

test('content editor rejects failed login and saves with the authenticated session and CSRF', async () => {
  const page = await browser.newPage();
  let saveRequest = null;
  await page.route('**/api/admin-auth/login/password', async route => {
    const body = route.request().postDataJSON();
    if (body.username === 'invalid-user') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid_credentials_or_mfa' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, csrfToken: 'e2e-csrf-token' }) });
  });
  await page.route('**/api/site-content', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, content: {} })
  }));
  await page.route('**/api/admin/site-content', async route => {
    saveRequest = route.request();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
  });

  await page.goto(BASE_URL + '/admin/site-content-editor');
  await page.locator('.mahgold-admin-navigation').waitFor({ state: 'attached' });
  assert.equal(await page.locator('.mahgold-admin-navigation').isVisible(), false);
  await page.getByLabel('نام کاربری مدیر').fill('invalid-user');
  await page.getByLabel('رمز عبور').fill('test-only-admin-passphrase');
  await page.getByLabel('کد شش‌رقمی Google Authenticator یا کد بازیابی').fill('000000');
  await page.getByRole('button', { name: 'ورود امن' }).click();
  await page.getByRole('status').getByText(/ورود ناموفق بود/).waitFor();
  assert.equal(await page.locator('#workspace').isVisible(), false);

  await loginAsAdmin(page);
  await page.locator('#workspace').waitFor({ state: 'visible' });
  assert.equal(await page.locator('.mahgold-admin-navigation').isVisible(), true);
  await page.locator('#storeName').fill('فروشگاه آزمایشی');
  await page.locator('#tab-categories').click();
  const categoryRows = page.locator('#categoryList .category-row');
  await categoryRows.first().waitFor({ state: 'visible' });
  assert.equal(await categoryRows.count(), 11);
  assert.equal((await categoryRows.nth(1).locator('strong').textContent()).trim(), 'انگشتر');
  assert.equal(await categoryRows.nth(1).locator('input[type="file"]').count(), 1);
  await page.getByRole('button', { name: 'ذخیره محتوای فروشگاه' }).click();
  await page.getByRole('status').getByText(/با موفقیت/).waitFor();
  assert.equal(saveRequest.method(), 'PATCH');
  assert.equal(saveRequest.headers()['x-csrf-token'], 'e2e-csrf-token');
  assert.equal(saveRequest.headers()['x-admin-step-up'], undefined);
  assert.equal(saveRequest.postDataJSON().content.storeName, 'فروشگاه آزمایشی');
  assert.deepEqual(saveRequest.postDataJSON().content.heroImages, []);
  assert.deepEqual(saveRequest.postDataJSON().content.specials, []);
  await page.close();
});

test('order queue updates a controlled state transition with session authorization and CSRF', async () => {
  const page = await browser.newPage();
  let currentStatus = 'paid';
  let statusPatch = null;
  await page.route('**/api/admin-auth/login/password', async route => {
    const body = route.request().postDataJSON();
    if (body.username === 'invalid-user') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid_credentials_or_mfa' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, csrfToken: 'orders-csrf-token' }) });
  });
  await page.route('**/api/admin/orders**', async route => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      statusPatch = request;
      currentStatus = request.postDataJSON().status;
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {} }) });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [{
        id: '00000000-0000-4000-8000-000000000001',
        order_number: 'E2E-001',
        status: currentStatus,
        customer_name: 'مشتری آزمایشی',
        customer_phone: '0000000000',
        customer_email: 'e2e@example.invalid',
        created_at: '2026-01-01T10:00:00.000Z',
        total_toman: 1250000,
        items: [{ product_name: 'انگشتر آزمایشی', quantity: 1, line_total_toman: 1250000 }]
      }], next_cursor: null } })
    });
  });

  await page.goto(BASE_URL + '/admin/orders');
  await loginAsAdmin(page);
  await page.getByText('E2E-001').waitFor();
  assert.equal(await page.locator('#orders').getByText('مشتری آزمایشی').count(), 1);
  const transition = page.locator('select[aria-label="وضعیت جدید سفارش"]');
  assert.equal(await transition.locator('option').count(), 1);
  assert.equal(await transition.inputValue(), 'processing');
  await transition.selectOption('processing');
  await page.getByRole('button', { name: 'ثبت وضعیت' }).click();
  await page.locator('#orders').getByText('در حال آماده‌سازی').waitFor();
  assert.equal(statusPatch.method(), 'PATCH');
  assert.equal(statusPatch.headers()['x-csrf-token'], 'orders-csrf-token');
  assert.equal(statusPatch.headers()['x-admin-step-up'], undefined);
  assert.deepEqual(statusPatch.postDataJSON(), { status: 'processing' });
  await page.close();
});

test('payment endpoints remain unimplemented in the isolated API process', async () => {
  const response = await fetch(BASE_URL + '/api/payments/capture', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  assert.equal(response.status, 501);
  assert.deepEqual(await response.json(), { ok: false, error: 'route_not_implemented' });
});


test('catalog workspace loads protected projections and saves products with manual pricing plus session-only authorization', async () => {
  const page = await browser.newPage();
  let productWrite = null, stepUpRequest = null;
  await page.route('**/api/admin-auth/login/password', async route => {
    const body = route.request().postDataJSON();
    if (body.username === 'invalid-user') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid_credentials_or_mfa' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, csrfToken: 'catalog-csrf-token' }) });
  });
  await page.route('**/api/admin-auth/step-up', async route => {
    stepUpRequest = route.request();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, proof: 'catalog-step-up-proof-012345678901234567890123456789' }) });
  });
  await page.route('**/api/admin/products**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      productWrite = request;
      return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { action: 'created' } }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: {
      items: [{ id: '00000000-0000-4000-8000-000000000022', name: 'گردنبند آزمایشی', category: 'گردنبند',
        description: 'fixture', image_url: null, weight_grams: '1.250', karat: '18.00', price_toman: '2500000',
        pricing_mode: 'manual', stock: 3, is_active: true, tag: null, attributes: {},
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z' }],
      limit: 25, offset: 0, has_more: false
    } }) });
  });
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { items: [
      { id: 'c1', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 1, is_active: true, created_at: '2026-12-01T00:00:00.000Z' },
      { id: 'c2', name: 'گردنبند', slug: 'necklaces', description: '', icon: null, sort_order: 2, is_active: true, created_at: '2026-12-01T00:00:00.000Z' },
      { id: 'c3', name: 'دستبند', slug: 'bracelets', description: '', icon: null, sort_order: 3, is_active: true, created_at: '2026-12-01T00:00:00.000Z' },
      { id: 'c4', name: 'النگو', slug: 'bangles', description: '', icon: null, sort_order: 4, is_active: true, created_at: '2026-12-01T00:00:00.000Z' }
    ], limit: 100, offset: 0, has_more: false } })
  }));

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByText('گردنبند آزمایشی').waitFor();
  await page.getByRole('button', { name: 'دسته‌بندی‌ها' }).click();
  await page.getByRole('heading', { name: 'گردنبند', exact: true }).waitFor();
  await page.getByRole('button', { name: 'محصولات' }).click();
  await page.getByRole('button', { name: 'محصول جدید' }).click();
  await page.locator('#productName').fill('انگشتر E2E');
  await page.locator('#productCategory').selectOption({ label: 'انگشتر' });
  await page.locator('#productDescription').fill('محصول آزمایشی');
  await page.locator('#productWeight').fill('1.25');
  await page.locator('#productKarat').fill('18');
  await page.locator('#productPrice').fill('1250000');
  assert.equal(await page.locator('#productStock').inputValue(), '0');
  assert.equal(await page.locator('#productStock').isEditable(), false);
  await page.locator('#productAttributes').fill('{}');
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await page.locator('#productStepUpDialog').waitFor({ state: 'visible' });
  await page.locator('#productStepUpPassword').fill('E2E-admin-password-2026');
  await page.locator('#productStepUpTotp').fill('123456');
  await page.locator('#productStepUpConfirm').click();
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('محصول دریافت شد'));
  assert.equal(stepUpRequest.method(), 'POST');
  assert.equal(stepUpRequest.headers()['x-csrf-token'], 'catalog-csrf-token');
  assert.deepEqual(stepUpRequest.postDataJSON(), { password: 'E2E-admin-password-2026', totp: '123456' });
  assert.equal(productWrite.method(), 'POST');
  assert.equal(productWrite.headers()['x-csrf-token'], 'catalog-csrf-token');
  assert.equal(productWrite.headers()['x-admin-step-up-token'], 'catalog-step-up-proof-012345678901234567890123456789');
  assert.equal(productWrite.postDataJSON().pricing_mode, 'manual');
  assert.equal(productWrite.postDataJSON().category, 'انگشتر');
  assert.equal(productWrite.postDataJSON().stock, 0);
  await page.close();
});



test('catalog workspace edits an existing product using manual pricing and session-only authorization', async () => {
  const page = await browser.newPage();
  let productPatch = null, stepUpRequest = null;
  let currentPrice = '2500000';
  await page.route('**/api/admin-auth/login/password', async route => {
    const body = route.request().postDataJSON();
    if (body.username === 'invalid-user') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid_credentials_or_mfa' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, csrfToken: 'product-edit-csrf-token' }) });
  });
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [{ id:'00000000-0000-4000-8000-000000000011', name:'انگشتر', slug:'rings', description:'', icon:null, sort_order:10, is_active:true }], limit:100, offset:0, has_more:false } })
  }));
  await page.route('**/api/admin-auth/step-up', async route => {
    stepUpRequest = route.request();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, proof: 'product-edit-step-up-proof-01234567890123456789' }) });
  });
  await page.route('**/api/admin/products**', async route => {
    const request = route.request();
    if (request.method() === 'PATCH') {
      productPatch = request;
      currentPrice = String(request.postDataJSON().price_toman);
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { action: 'updated' } })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [{
        id: '00000000-0000-4000-8000-000000000044',
        name: 'انگشتر موجود', category: 'انگشتر', description: 'توضیح قبلی',
        image_url: null, weight_grams: '2.500', karat: '18.00', price_toman: currentPrice,
        pricing_mode: 'manual', stock: 4, is_active: true, tag: null, attributes: { stone: 'zircon' },
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z'
      }], limit: 25, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByText('انگشتر موجود').waitFor();
  await page.getByRole('button', { name: 'ویرایش' }).click();
  await page.locator('#productName').fill('انگشتر ویرایش‌شده');
  await page.locator('#productPrice').fill('2750000');
  assert.equal(await page.locator('#productStock').inputValue(), '4');
  assert.equal(await page.locator('#productStock').isEditable(), false);
  const productPatchResponse = page.waitForResponse(response =>
    response.request().method() === 'PATCH' &&
    response.url().includes('/api/admin/products/00000000-0000-4000-8000-000000000044')
  );
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await page.locator('#productStepUpDialog').waitFor({ state: 'visible' });
  await page.locator('#productStepUpPassword').fill('E2E-admin-password-2026');
  await page.locator('#productStepUpTotp').fill('123456');
  await page.locator('#productStepUpConfirm').click();
  await productPatchResponse;

  assert.ok(stepUpRequest);
  assert.equal(stepUpRequest.headers()['x-csrf-token'], 'product-edit-csrf-token');
  assert.deepEqual(stepUpRequest.postDataJSON(), { password: 'E2E-admin-password-2026', totp: '123456' });
  assert.ok(productPatch);
  assert.equal(productPatch.method(), 'PATCH');
  assert.equal(productPatch.headers()['x-csrf-token'], 'product-edit-csrf-token');
  assert.equal(productPatch.headers()['x-admin-step-up-token'], 'product-edit-step-up-proof-01234567890123456789');
  assert.deepEqual(productPatch.postDataJSON(), {
    name: 'انگشتر ویرایش‌شده', category: 'انگشتر', description: 'توضیح قبلی',
    image_url: null, weight_grams: 2.5, karat: 18, price_toman: 2750000,
    stock: 4, is_active: true, pricing_mode: 'manual', tag: null, attributes: { stone: 'zircon' }
  });
  await page.close();
});

test('catalog product filters and pagination send the expected query parameters', async () => {
  const page = await browser.newPage();
  const productQueries = [];
  await page.route('**/api/admin-auth/login/password', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'catalog-filter-csrf-token' })
  }));
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [
      { id: 'cat-ring', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 1, is_active: true },
      { id: 'cat-necklace', name: 'گردنبند', slug: 'necklaces', description: '', icon: null, sort_order: 2, is_active: true }
    ], limit: 100, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin/products**', async route => {
    const url = new URL(route.request().url());
    productQueries.push({
      active: url.searchParams.get('active'),
      category: url.searchParams.get('category'),
      limit: url.searchParams.get('limit'),
      offset: url.searchParams.get('offset')
    });
    const offset = Number(url.searchParams.get('offset') || 0);
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: {
        items: [{
          id: '00000000-0000-4000-8000-000000000099',
          name: 'محصول فیلتر آزمایشی', category: 'انگشتر', description: '',
          image_url: null, weight_grams: '1.000', karat: '18.00', price_toman: '1000000',
          pricing_mode: 'manual', stock: 1, is_active: true, tag: null, attributes: {},
          created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z'
        }],
        limit: 25, offset, has_more: offset === 0
      } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByText('محصول فیلتر آزمایشی').waitFor();
  assert.equal(productQueries[0].active, 'all');
  assert.equal(productQueries[0].offset, '0');

  const inactiveFilterResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      url.pathname === '/api/admin/products' &&
      url.searchParams.get('active') === 'inactive' &&
      url.searchParams.get('offset') === '0';
  });
  await page.locator('#productActiveFilter').selectOption('inactive');
  await inactiveFilterResponse;
  assert.equal(productQueries.at(-1).active, 'inactive');
  assert.equal(productQueries.at(-1).offset, '0');

  const categoryFilterResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      url.pathname === '/api/admin/products' &&
      url.searchParams.get('active') === 'inactive' &&
      url.searchParams.get('category') === 'گردنبند' &&
      url.searchParams.get('offset') === '0';
  });
  await page.locator('#productCategoryFilter').selectOption({ label: 'گردنبند' });
  await categoryFilterResponse;
  assert.equal(productQueries.at(-1).active, 'inactive');
  assert.equal(productQueries.at(-1).category, 'گردنبند');
  assert.equal(productQueries.at(-1).offset, '0');

  const nextPageResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      url.pathname === '/api/admin/products' &&
      url.searchParams.get('active') === 'inactive' &&
      url.searchParams.get('category') === 'گردنبند' &&
      url.searchParams.get('limit') === '25' &&
      url.searchParams.get('offset') === '25';
  });
  await page.locator('#nextProducts').click();
  await nextPageResponse;
  assert.equal(productQueries.at(-1).active, 'inactive');
  assert.equal(productQueries.at(-1).category, 'گردنبند');
  assert.equal(productQueries.at(-1).limit, '25');
  assert.equal(productQueries.at(-1).offset, '25');
  await page.waitForFunction(() => document.querySelector('#previousProducts')?.disabled === false);

  const previousPageResponse = page.waitForResponse(response => {
    const url = new URL(response.url());
    return response.request().method() === 'GET' &&
      url.pathname === '/api/admin/products' &&
      url.searchParams.get('offset') === '0';
  });
  await page.locator('#previousProducts').click();
  await previousPageResponse;
  assert.equal(productQueries.at(-1).offset, '0');
  await page.close();
});


test('catalog displays an empty result and reports product-list API failures', async () => {
  const page = await browser.newPage();
  let productsMode = 'empty';
  await page.route('**/api/admin-auth/login/password', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'catalog-empty-csrf-token' })
  }));
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [], limit: 100, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin/products**', route => {
    if (productsMode === 'error') {
      return route.fulfill({
        status: 503, contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'catalog_test_unavailable' })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [], limit: 25, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.locator('#productList').getByText('محصولی برای این فیلتر وجود ندارد.').waitFor();
  // Category loading also writes to the shared notice; reload after login settles
  // so this assertion observes the product-list response rather than that race.
  const emptyReload = page.waitForResponse(response =>
    response.request().method() === 'GET' &&
    new URL(response.url()).pathname === '/api/admin/products' &&
    response.status() === 200
  );
  await page.locator('#reloadProducts').click();
  await emptyReload;
  await page.locator('#notice').getByText('0 محصول دریافت شد.', { exact: true }).waitFor();

  productsMode = 'error';
  const failedReload = page.waitForResponse(response =>
    response.request().method() === 'GET' &&
    new URL(response.url()).pathname === '/api/admin/products' &&
    response.status() === 503
  );
  await page.locator('#reloadProducts').click();
  await failedReload;
  await page.getByRole('status').getByText(/دریافت محصولات ناموفق بود: catalog_test_unavailable/).waitFor();
  await page.close();
});

test('category workspace edits and deactivates an approved category with CSRF and session-only authorization', async () => {
  const page = await browser.newPage();
  let categoryPatch = null;
  let categoryDescription = 'توضیح اولیه';
  await page.route('**/api/admin-auth/login/password', async route => {
    const body = route.request().postDataJSON();
    if (body.username === 'invalid-user') {
      return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ ok: false, error: 'invalid_credentials_or_mfa' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, csrfToken: 'category-csrf-token' }) });
  });
  await page.route('**/api/admin/products**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [], limit: 25, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin/categories**', async route => {
    if (route.request().method() === 'PATCH') {
      categoryPatch = route.request();
      categoryDescription = route.request().postDataJSON().description;
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { action: 'updated' } })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [{
        id: '00000000-0000-4000-8000-000000000033',
        name: 'گردنبند', slug: 'necklaces', description: categoryDescription,
        icon: '/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp', sort_order: 2, is_active: true, created_at: '2026-12-01T00:00:00.000Z'
      }], limit: 100, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByRole('button', { name: 'دسته‌بندی‌ها' }).click();
  await page.getByRole('heading', { name: 'گردنبند', exact: true }).waitFor();
  await page.getByRole('button', { name: 'ویرایش' }).click();
  await page.locator('#categoryDescription').fill('توضیح به‌روزشده');
  await page.locator('#categoryImageRemove').check();
  await page.locator('#categorySort').fill('7');
  await page.locator('#categoryActive').uncheck();
  const categoryPatchResponse = page.waitForResponse(response =>
    response.request().method() === 'PATCH' &&
    response.url().includes('/api/admin/categories/00000000-0000-4000-8000-000000000033')
  );
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await categoryPatchResponse;

  assert.ok(categoryPatch);
  assert.equal(categoryPatch.method(), 'PATCH');
  assert.match(categoryPatch.url(), /\/api\/admin\/categories\/00000000-0000-4000-8000-000000000033$/);
  assert.equal(categoryPatch.headers()['x-csrf-token'], 'category-csrf-token');
  assert.equal(categoryPatch.headers()['x-admin-step-up'], undefined);
  assert.deepEqual(categoryPatch.postDataJSON(), {
    name: 'گردنبند', slug: 'grdnbnd', description: 'توضیح به‌روزشده',
    icon: null, sort_order: 7, is_active: false
  });
  await page.close();
});

test('legacy content editor URL redirects to the canonical independent editor without filesystem lookup', async () => {
  const page = await browser.newPage();
  const response = await page.goto(BASE_URL + '/admin-site-content');
  assert.equal(response.status(), 200);
  assert.ok(page.url().endsWith('/admin/site-content-editor'));
  assert.equal(await page.locator('html').getAttribute('dir'), 'rtl');
  await page.getByRole('heading', { name: 'مدیریت محتوای فروشگاه' }).waitFor();
  await page.getByLabel('نام کاربری مدیر').waitFor();
  await page.close();
});

test('dashboard clearly gates quote changes until pricing numeric and rounding parity is certified', async () => {
  const page = await browser.newPage();
  let quoteWrite = false;
  await page.route('**/api/admin-auth/login/password', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'dashboard-csrf-token' })
  }));
  await page.route('**/api/admin/dashboard/summary', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: {
      today_sales_toman: '0', month_sales_toman: '0',
      today_weight_grams: '0', month_weight_grams: '0',
      new_orders: '0', out_of_stock_products: '0',
      available_units: '0', available_weight_grams: '0',
      gold18k: { price_toman: '7500000', observed_at: '2026-12-11T12:00:00.000Z', is_live: false, source: 'manual' }
    } })
  }));
  await page.route('**/api/admin/market-quotes/**', async route => {
    quoteWrite = true;
    return route.fulfill({ status: 423, contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'pricing_reconciliation_pending' }) });
  });

  await page.goto(BASE_URL + '/admin');
  await page.locator('#adminUsername').fill('stage-admin');
  await page.locator('#adminPassword').fill('test-only-admin-passphrase');
  await page.locator('#loginTotp').fill('123456');
  await page.locator('#loginForm button[type="submit"]').click();
  await page.getByText(/ثبت نرخ دستی، دریافت نرخ تأمین‌کننده و بازقیمت‌گذاری محصولات/).waitFor();
  assert.equal(await page.locator('#manualQuoteForm').count(), 0);
  assert.equal(quoteWrite, false);
  await page.close();
});


test('catalog workspace uploads a category image and creates the category with CSRF and session-only authorization', async () => {
  const page = await browser.newPage();
  let categoryPost = null;
  let categoryMediaUpload = null;
  await page.route('**/api/admin-auth/login/password', async route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'category-create-csrf-token' })
  }));
  await page.route('**/api/admin/products**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [], limit: 25, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin-auth/step-up', async route => {
    stepUpRequest = route.request();
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, proof: 'product-gallery-step-up-proof-012345678901234567' }) });
  });
  await page.route('**/api/admin/media', async route => {
    categoryMediaUpload = route.request();
    return route.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify({
      ok: true, media: { id: 501, key: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp', width: 800, height: 800, bytes: 1200 }
    }) });
  });
  await page.route('**/api/admin/categories**', async route => {
    if (route.request().method() === 'POST') {
      categoryPost = route.request();
      return route.fulfill({
        status: 201, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { action: 'created' } })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [], limit: 100, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByRole('button', { name: 'دسته‌بندی‌ها' }).click();
  await page.getByRole('button', { name: 'دسته جدید' }).click();
  await page.locator('#categoryName').fill('دسته آزمایشی');
  assert.equal(await page.locator('#categorySlug').count(), 0);
  await page.locator('#categoryDescription').fill('دسته آزمایشی برای آزمون رابط مدیریت');
  await page.locator('#categoryImageFile').setInputFiles({ name: 'ring.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('test-image-bytes') });
  await page.locator('#categoryImagePreview img').waitFor();
  await page.locator('#categorySort').fill('2');
  const response = page.waitForResponse(r =>
    r.request().method() === 'POST' && r.url().includes('/api/admin/categories')
  );
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await response;

  assert.ok(categoryMediaUpload);
  assert.equal(categoryMediaUpload.method(), 'POST');
  assert.equal(categoryMediaUpload.headers()['x-csrf-token'], 'category-create-csrf-token');
  assert.match(categoryMediaUpload.headers()['content-type'], /^multipart\/form-data; boundary=/i);
  assert.ok(categoryPost);
  assert.equal(categoryPost.method(), 'POST');
  assert.equal(categoryPost.headers()['x-csrf-token'], 'category-create-csrf-token');
  assert.equal(categoryPost.headers()['x-admin-step-up'], undefined);
  assert.deepEqual(categoryPost.postDataJSON(), {
    name: 'دسته آزمایشی', slug: 'dsth-azmayshy',
    description: 'دسته آزمایشی برای آزمون رابط مدیریت',
    icon: '/media/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp', sort_order: 2, is_active: true
  });
  await page.close();
});



test('catalog product gallery uploads multiple images, reorders them, and persists the association after product creation', async () => {
  const page = await browser.newPage();
  const productId = '00000000-0000-4000-8000-000000000088';
  const mediaUploads = [];
  let productPost = null;
  let galleryPut = null;
  let stepUpRequest = null;

  await page.route('**/api/admin-auth/login/password', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'product-gallery-csrf-token' })
  }));
  await page.route('**/api/admin-auth/step-up', async route => {
    stepUpRequest = route.request();
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, proof: 'product-gallery-step-up-proof-012345678901234567' })
    });
  });
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [
      { id: 'c1', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 1, is_active: true }
    ], limit: 100, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin/media', async route => {
    const request = route.request();
    mediaUploads.push(request);
    const id = 601 + mediaUploads.length - 1;
    const key = (id === 601 ? 'aaaaaaaa' : 'bbbbbbbb') + '-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp';
    return route.fulfill({
      status: 201, contentType: 'application/json',
      body: JSON.stringify({ ok: true, media: { id, key, width: 800, height: 800, bytes: 1200 } })
    });
  });
  await page.route('**/api/admin/products**', async route => {
    const request = route.request();
    if (request.method() === 'POST') {
      productPost = request;
      return route.fulfill({
        status: 201, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { action: 'created', product_id: productId } })
      });
    }
    if (request.method() === 'PUT' && request.url().endsWith('/gallery')) {
      galleryPut = request;
      return route.fulfill({
        status: 200, contentType: 'application/json',
        body: JSON.stringify({ ok: true, data: { items: [] } })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [], limit: 25, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByRole('button', { name: 'محصول جدید' }).click();
  await page.locator('#productName').fill('انگشتر دارای گالری');
  await page.locator('#productCategory').selectOption({ label: 'انگشتر' });
  await page.locator('#productWeight').fill('1.5');
  await page.locator('#productKarat').fill('18');
  await page.locator('#productPrice').fill('1500000');
  await page.locator('#productAttributes').fill('{}');
  await page.locator('#productGalleryFiles').setInputFiles([
    { name: 'front.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('front-image-fixture') },
    { name: 'detail.png', mimeType: 'image/png', buffer: Buffer.from('detail-image-fixture') }
  ]);
  await page.getByRole('status').getByText(/تصاویر بارگذاری شدند/).waitFor();
  assert.equal(await page.locator('#productGalleryList .product-gallery-item').count(), 2);
  await page.getByRole('button', { name: 'انتقال تصویر 1 به پایین' }).click();
  await page.getByRole('status').getByText(/تغییرات گالری پس از ذخیره محصول ثبت می‌شوند/).waitFor();

  const productResponse = page.waitForResponse(response =>
    response.request().method() === 'POST' && response.url().includes('/api/admin/products')
  );
  const galleryResponse = page.waitForResponse(response =>
    response.request().method() === 'PUT' && response.url().endsWith('/gallery')
  );
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await page.locator('#productStepUpDialog').waitFor({ state: 'visible' });
  await page.locator('#productStepUpPassword').fill('E2E-admin-password-2026');
  await page.locator('#productStepUpTotp').fill('123456');
  await page.locator('#productStepUpConfirm').click();
  await productResponse;
  await galleryResponse;

  assert.equal(mediaUploads.length, 2);
  for (const upload of mediaUploads) {
    assert.equal(upload.method(), 'POST');
    assert.equal(upload.headers()['x-csrf-token'], 'product-gallery-csrf-token');
    assert.ok(upload.headers()['content-type'].includes('multipart/form-data; boundary='));
  }
  assert.ok(stepUpRequest);
  assert.equal(stepUpRequest.headers()['x-csrf-token'], 'product-gallery-csrf-token');
  assert.deepEqual(stepUpRequest.postDataJSON(), { password: 'E2E-admin-password-2026', totp: '123456' });
  assert.ok(productPost);
  assert.equal(productPost.method(), 'POST');
  assert.equal(productPost.headers()['x-csrf-token'], 'product-gallery-csrf-token');
  assert.equal(productPost.headers()['x-admin-step-up-token'], 'product-gallery-step-up-proof-012345678901234567');
  assert.equal(productPost.postDataJSON().name, 'انگشتر دارای گالری');
  assert.ok(galleryPut);
  assert.equal(galleryPut.method(), 'PUT');
  assert.equal(galleryPut.headers()['x-csrf-token'], 'product-gallery-csrf-token');
  assert.equal(galleryPut.headers()['x-admin-step-up'], undefined);
  assert.match(galleryPut.url(), new RegExp('/api/admin/products/' + productId + '/gallery$'));
  assert.deepEqual(galleryPut.postDataJSON(), { media_ids: [602, 601] });
  await page.close();
});

test('inventory workspace records stock-in and stock-out, rejects negative stock, and displays the audit history', async () => {
  const page = await browser.newPage();
  const productId = '00000000-0000-4000-8000-000000000077';
  let stock = 5;
  const adjustments = [];
  const adjustmentRequests = [];

  await page.route('**/api/admin-auth/login/password', async route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'inventory-e2e-csrf-token' })
  }));

  await page.route('**/api/admin/products**', async route => {
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [{
        id: productId, name: 'انگشتر موجودی آزمایشی', category: 'انگشتر',
        description: '', image_url: null, weight_grams: '2.000', karat: '18.00',
        price_toman: '2500000', pricing_mode: 'manual', stock,
        is_active: true, tag: null, attributes: {}
      }], limit: 100, offset: 0, has_more: false } })
    });
  });

  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [], limit: 100, offset: 0, has_more: false } })
  }));

  await page.route('**/api/admin/inventory/adjust', async route => {
    const request = route.request();
    adjustmentRequests.push(request);
    const payload = request.postDataJSON();
    if (payload.delta_units < 0 && Math.abs(payload.delta_units) > stock) {
      return route.fulfill({
        status: 409, contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'insufficient_stock' })
      });
    }
    const before = stock;
    stock += payload.delta_units;
    const record = {
      adjustment_id: 'inventory-e2e-' + (adjustments.length + 1),
      product_id: productId,
      product_name: 'انگشتر موجودی آزمایشی',
      delta_units: payload.delta_units,
      stock_before: before,
      stock_after: stock,
      admin_email: 'admin@example.invalid',
      reason: payload.reason,
      created_at: new Date('2026-12-18T10:00:00.000Z').toISOString()
    };
    adjustments.unshift(record);
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: record })
    });
  });

  await page.route('**/api/admin/inventory/adjustments**', async route => {
    const url = new URL(route.request().url());
    const filtered = url.searchParams.get('product_id')
      ? adjustments.filter(item => item.product_id === url.searchParams.get('product_id'))
      : adjustments;
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: {
        items: filtered, total: filtered.length, has_more: false, limit: 50, offset: 0
      } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);

  await page.locator('#inventoryTab').click();
  // The inventory selector is populated asynchronously (also during session bootstrap).
  // Wait for the fixture product before selecting it to avoid a submit with an empty value.
  await page.waitForFunction(id => {
    const select = document.getElementById('inventoryProduct');
    return !!select && Array.from(select.options).some(option => option.value === id);
  }, productId);
  await page.locator('#inventoryProduct').selectOption(productId);
  await page.locator('#inventoryDirection').selectOption('in');
  await page.locator('#inventoryUnits').fill('3');
  await page.locator('#inventoryReason').fill('ثبت ورود آزمایشی کالا');
  const stockInResponse = page.waitForResponse(response =>
    response.url().includes('/api/admin/inventory/adjust') &&
    response.request().method() === 'POST' && response.status() === 200
  );
  await page.locator('#inventoryAdjustmentForm').getByRole('button', { name: 'ثبت گردش' }).click();
  await stockInResponse;
  assert.equal(stock, 8);
  assert.equal(adjustmentRequests[0].method(), 'POST');
  assert.equal(adjustmentRequests[0].headers()['x-csrf-token'], 'inventory-e2e-csrf-token');
  assert.deepEqual(adjustmentRequests[0].postDataJSON(), {
    product_id: productId, delta_units: 3, reason: 'ثبت ورود آزمایشی کالا'
  });

  // A successful adjustment refreshes the product list and resets the select value.
  await page.locator('#inventoryProduct').selectOption(productId);
  await page.locator('#inventoryDirection').selectOption('out');
  await page.locator('#inventoryUnits').fill('2');
  await page.locator('#inventoryReason').fill('ثبت خروج آزمایشی کالا');
  const stockOutResponse = page.waitForResponse(response =>
    response.url().includes('/api/admin/inventory/adjust') &&
    response.request().method() === 'POST' && response.status() === 200
  );
  await page.locator('#inventoryAdjustmentForm').getByRole('button', { name: 'ثبت گردش' }).click();
  await stockOutResponse;
  assert.equal(stock, 6);
  assert.equal(adjustmentRequests[1].postDataJSON().delta_units, -2);
  assert.equal(adjustmentRequests[1].headers()['x-csrf-token'], 'inventory-e2e-csrf-token');

  // The second successful adjustment refreshes the product list again.
  await page.locator('#inventoryProduct').selectOption(productId);
  await page.locator('#inventoryUnits').fill('7');
  await page.locator('#inventoryReason').fill('خروج بیش از موجودی');
  const rejectedStockOutResponse = page.waitForResponse(response =>
    response.url().includes('/api/admin/inventory/adjust') &&
    response.request().method() === 'POST' && response.status() === 409
  );
  await page.locator('#inventoryAdjustmentForm').getByRole('button', { name: 'ثبت گردش' }).click();
  await rejectedStockOutResponse;
  assert.equal(stock, 6);
  assert.equal(adjustments.length, 2);

  await page.getByRole('button', { name: 'سوابق گردش' }).click();
  await page.locator('#inventoryHistoryRows tr').filter({ hasText: 'ثبت ورود آزمایشی کالا' }).waitFor();
  await page.locator('#inventoryHistoryRows tr').filter({ hasText: 'ثبت خروج آزمایشی کالا' }).waitFor();
  assert.equal(await page.locator('#inventoryHistoryRows tr').count(), 2);
  assert.equal(await page.locator('#inventoryHistoryRows').getByText('admin@example.invalid').count(), 2);

  await page.close();
});


test('inactive categories are excluded from new products but remain available for existing products and product visibility', async () => {
  const page = await browser.newPage();
  const productId = '00000000-0000-4000-8000-000000000077';
  let productPatch = null;
  let stepUpRequest = null;
  await page.route('**/api/admin-auth/login/password', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, csrfToken: 'inactive-category-csrf-token' })
  }));
  await page.route('**/api/admin-auth/step-up', async route => {
    stepUpRequest = route.request();
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, proof: 'inactive-category-step-up-proof-012345678901234567' })
    });
  });
  await page.route('**/api/admin/categories**', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: { items: [
      { id: 'active-cat', name: 'انگشتر', slug: 'rings', description: '', icon: null, sort_order: 1, is_active: true },
      { id: 'inactive-cat', name: 'دسته قدیمی', slug: 'old-category', description: '', icon: null, sort_order: 2, is_active: false }
    ], limit: 100, offset: 0, has_more: false } })
  }));
  await page.route('**/api/admin/products**', async route => {
    if (route.request().method() === 'PATCH') {
      productPatch = route.request();
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, data: { action: 'updated' } }) });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, data: { items: [{
        id: productId, name: 'محصول دسته قدیمی', category: 'دسته قدیمی', description: 'محصول موجود',
        image_url: null, weight_grams: '1.500', karat: '18.00', price_toman: '1500000',
        pricing_mode: 'manual', stock: 2, is_active: true, tag: null, attributes: {},
        created_at: '2026-12-01T00:00:00.000Z', updated_at: '2026-12-01T00:00:00.000Z'
      }], limit: 25, offset: 0, has_more: false } })
    });
  });

  await page.goto(BASE_URL + '/admin/catalog');
  await loginAsAdmin(page);
  await page.getByText('محصول دسته قدیمی').waitFor();
  assert.equal(await page.locator('#productList').getByText('محصول دسته قدیمی').count(), 1);
  await page.getByRole('button', { name: 'محصول جدید' }).click();
  const newProductOptions = await page.locator('#productCategory option').evaluateAll(options => options.map(option => ({ value: option.value, text: option.textContent })));
  assert.equal(newProductOptions.some(option => option.value === 'دسته قدیمی'), false);
  assert.equal(newProductOptions.some(option => option.value === 'انگشتر'), true);
  await page.locator('#cancelProduct').click();
  await page.getByRole('button', { name: 'ویرایش' }).click();
  assert.equal(await page.locator('#productCategory').inputValue(), 'دسته قدیمی');
  assert.equal(await page.locator('#productCategory option').filter({ hasText: 'دسته غیرفعال یا حذف‌شده' }).count(), 1);
  await page.locator('#productPrice').fill('1600000');
  // Product visibility is an explicit editable field and must travel with the preserved legacy category.
  await page.locator('#productActive').uncheck();
  const patchResponse = page.waitForResponse(response => response.request().method() === 'PATCH' && response.url().includes('/api/admin/products/' + productId));
  await page.getByRole('button', { name: 'ذخیره' }).click();
  await page.locator('#productStepUpDialog').waitFor({ state: 'visible' });
  await page.locator('#productStepUpPassword').fill('E2E-admin-password-2026');
  await page.locator('#productStepUpTotp').fill('123456');
  await page.locator('#productStepUpConfirm').click();
  await patchResponse;
  assert.ok(stepUpRequest);
  assert.equal(stepUpRequest.method(), 'POST');
  assert.equal(stepUpRequest.headers()['x-csrf-token'], 'inactive-category-csrf-token');
  assert.deepEqual(stepUpRequest.postDataJSON(), { password: 'E2E-admin-password-2026', totp: '123456' });
  assert.ok(productPatch);
  assert.equal(productPatch.method(), 'PATCH');
  assert.equal(productPatch.headers()['x-csrf-token'], 'inactive-category-csrf-token');
  assert.equal(productPatch.headers()['x-admin-step-up-token'], 'inactive-category-step-up-proof-012345678901234567');
  assert.equal(productPatch.postDataJSON().category, 'دسته قدیمی');
  assert.equal(productPatch.postDataJSON().price_toman, 1600000);
  assert.equal(productPatch.postDataJSON().is_active, false);

  // Resetting after a successful legacy-product edit must remove the temporary inactive option.
  await page.getByRole('button', { name: 'محصول جدید' }).click();
  const optionsAfterLegacyEdit = await page.locator('#productCategory option').evaluateAll(options => options.map(option => option.value));
  assert.equal(optionsAfterLegacyEdit.includes('دسته قدیمی'), false);
  assert.equal(optionsAfterLegacyEdit.includes('انگشتر'), true);
  await page.close();
});

test('customer OTP bridge renders and animates six-digit input in isolated Chromium without enabling storefront rollout', async () => {
  const page = await browser.newPage({ viewport: { width: 375, height: 812 } });
  let verifyAttempts = 0;

  await page.route('**/api/auth/me', route => route.fulfill({
    status: 401, contentType: 'application/json',
    body: JSON.stringify({ ok: false, error: 'authentication_required' })
  }));
  await page.route('**/api/auth/otp/request', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, expiresIn: 300 })
  }));
  await page.route('**/api/auth/otp/verify', route => {
    verifyAttempts += 1;
    if (verifyAttempts === 1) {
      return route.fulfill({
        status: 401, contentType: 'application/json',
        body: JSON.stringify({ ok: false, error: 'invalid_or_expired_code' })
      });
    }
    return route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({
        ok: true, csrfToken: 'otp-e2e-csrf-token',
        user: { id: '00000000-0000-4000-8000-000000000099', role: 'customer', phone: '+989121234567' }
      })
    });
  });
  await page.route('**/api/cart', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: [] })
  }));
  await page.route('**/api/orders', route => route.fulfill({
    status: 200, contentType: 'application/json',
    body: JSON.stringify({ ok: true, data: [] })
  }));

  // Keep relative /api requests on the isolated local API origin instead of about:blank.
  // Use a clean same-origin fixture response: no production CSP is inherited by setContent().
  await page.route(BASE_URL + '/api/health', route => route.fulfill({
    status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true })
  }));
  await page.goto(BASE_URL + '/api/health');

  await page.setContent(`<!doctype html>
    <html lang="fa" dir="rtl"><head><meta charset="utf-8"></head><body>
      <section id="customerAuthModal">
        <div class="admin-tabs"><button id="customerSignupTab"></button><button id="customerLoginTab"></button></div>
        <div id="customerAuthLoggedOut">
          <p class="sub">ورود مشتری</p>
          <form id="customerAuthForm">
            <label id="customerIdentifierLabel">شناسه <input id="customerPhone"></label>
            <div id="customerNameField"><input></div>
            <label>رمز عبور <input id="customerPassword"></label>
            <button id="customerAuthSubmit" type="submit">ورود</button>
            <output id="customerAuthStatus" role="status"></output>
          </form>
        </div>
        <div id="customerAuthLoggedIn" style="display:none"><span id="customerWelcome"></span><div id="customerOrderHistory"></div></div>
        <button id="customerAccountButton"></button><span id="cartCount"></span>
      </section>
      <script>
        window.MAHGOLD_CUSTOMER_AUTH_BRIDGE_ENABLED = true;
        window.cart = []; window.products = []; window.orders = []; window.pricing = {};
        window.toast = () => {};
      </script>
    </body></html>`);

  await page.addScriptTag({ path: path.resolve(API_DIR, '../../customer-auth-bridge.js') });
  await page.locator('#customerAuthSubmit').waitFor();
  await page.locator('#customerPhone').fill('09121234567');
  await page.locator('#customerAuthSubmit').click();
  const shell = page.locator('.mahgold-otp-shell');
  await shell.waitFor({ state: 'visible' });
  assert.equal(await page.locator('#customerPassword').getAttribute('autocomplete'), 'one-time-code');

  const code = page.locator('#customerPassword');
  await code.fill('12a345');
  assert.equal(await code.inputValue(), '12345');
  await code.fill('1234567');
  assert.equal(await code.inputValue(), '123456');
  assert.equal(await page.locator('.mahgold-otp-slot').count(), 6);
  assert.equal(await page.locator('.mahgold-otp-slot.is-filled').count(), 6);
  assert.equal(await page.locator('.mahgold-otp-slot').evaluateAll(nodes => nodes.map(node => node.textContent).join('')), '123456');

  await page.locator('#customerAuthSubmit').click();
  await shell.waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.querySelector('.mahgold-otp-shell')?.classList.contains('is-error'));
  assert.equal(await page.locator('.mahgold-otp-slots').evaluate(node => getComputedStyle(node).animationName), 'mahgoldOtpShake');

  await page.locator('#customerAuthSubmit').click();
  await page.waitForFunction(() => document.querySelector('.mahgold-otp-shell')?.classList.contains('is-success'));
  assert.equal(await page.locator('.mahgold-otp-slot').count(), 6);
  assert.ok((await page.locator('.mahgold-otp-slot').evaluateAll(nodes =>
    nodes.every(node => getComputedStyle(node).animationName === 'mahgoldOtpSuccess')
  )));
  assert.equal(verifyAttempts, 2);

  const mobileMetrics = await page.locator('.mahgold-otp-slot').first().evaluate(node => ({
    height: getComputedStyle(node).height,
    gap: getComputedStyle(node.parentElement).columnGap
  }));
  assert.equal(mobileMetrics.height, '48px');
  assert.equal(mobileMetrics.gap, '4px');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.locator('.mahgold-otp-shell').evaluate(node => node.classList.add('is-error'));
  assert.equal(await page.locator('.mahgold-otp-slots').evaluate(node => getComputedStyle(node).animationName), 'none');
  assert.ok(await page.locator('.mahgold-otp-slot').first().evaluate(node => getComputedStyle(node).transform === 'none'));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const desktopMetrics = await page.locator('.mahgold-otp-slot').first().evaluate(node => ({
    height: getComputedStyle(node).height,
    gap: getComputedStyle(node.parentElement).columnGap
  }));
  assert.equal(desktopMetrics.height, '54px');
  assert.equal(desktopMetrics.gap, '7px');
  await page.close();
});

