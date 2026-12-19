import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const dist = path.join(root, 'dist');
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };

for (const name of ['index.html', 'grok_1797455465675.jpg']) {
  assert.ok(fs.existsSync(path.join(dist, name)), `dist is missing required storefront asset: ${name}`);
}

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = pathname === '/'
    ? path.join(dist, 'index.html')
    : (pathname === '/category' || pathname.startsWith('/category/'))
      ? path.join(dist, 'category', 'index.html')
      : (pathname === '/product' || pathname.startsWith('/product/'))
        ? path.join(dist, 'product', 'index.html')
        : (pathname === '/cart' || pathname.startsWith('/cart/'))
          ? path.join(dist, 'cart', 'index.html')
          : path.resolve(dist, '.' + pathname);
  if (file !== path.join(dist, 'index.html') && !file.startsWith(dist + path.sep)) {
    res.writeHead(403).end(); return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end('Not found'); return;
  }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
try {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 900 },
    { name: 'mobile', width: 390, height: 844 }
  ]) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    const pageErrors = [];
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    const fixtureProducts = [{
      id: 'browser-fixture-001', name: 'انگشتر آزمایشی مه‌گلد', category: 'انگشتر',
      weight_grams: 2.1, karat: 18, price_toman: 12500000, pricing_mode: 'manual',
      pricing_status: 'manual', pricing_verified: true, stock: 3,
      description: 'محصول آزمایشی برای آزمون مسیر مستقل جزئیات و سبد خرید.', image_url: ''
    }, {
      id: 'browser-fixture-002', name: 'دستبند چرمی آزمایشی', category: 'دستبند چرمی',
      weight_grams: 3.2, karat: 18, price_toman: 18500000, pricing_mode: 'manual',
      pricing_status: 'manual', pricing_verified: true, stock: 2,
      description: 'محصول آزمایشی در دسته سفارشی مدیر.', image_url: ''
    }];
    await page.route('**/api/categories', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, categories: [
        { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
        { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
      ] })
    }));
    await page.route('**/api/products?**', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, products: fixtureProducts, has_more: false, next_cursor: null, limit: 100 })
    }));
    const response = await page.goto(origin, { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200, `${viewport.name}: storefront did not return HTTP 200`);

    const logo = page.locator('.mahgold-brand-v73 .mahgold-header-logo');
    await logo.waitFor({ state: 'visible' });
    const logoState = await logo.evaluate(img => ({
      src: new URL(img.currentSrc).pathname,
      complete: img.complete,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      rect: (() => { const r = img.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; })(),
      filterRule: (() => {
        const style = document.getElementById('mahgold-original-logo-header-background');
        if (!style?.sheet) return '';
        return Array.from(style.sheet.cssRules)
          .find(rule => rule.selectorText === '.mahgold-brand-v73 .mahgold-header-logo')
          ?.style.filter || '';
      })()
    }));
    assert.equal(logoState.src, '/grok_1797455465675.jpg', `${viewport.name}: unexpected logo source`);
    assert.ok(logoState.complete && logoState.naturalWidth > 0, `${viewport.name}: logo image failed to load`);
    assert.ok(logoState.rect.width > 0 && logoState.rect.height > 0, `${viewport.name}: logo has no visible dimensions`);
    assert.match(logoState.filterRule, /url\("#mahgold-logo-bg-key"\)/, `${viewport.name}: approved background-key filter rule is missing`);

    const header = page.locator('header.mahgold-header-v73');
    const headerBox = await header.boundingBox();
    assert.ok(headerBox && headerBox.width > 0, `${viewport.name}: header is not visible`);
    const nav = page.locator('nav.mahgold-nav-row-v73');
    assert.ok(await nav.count() === 1, `${viewport.name}: primary navigation is missing`);
    if (viewport.name === 'desktop') {
      assert.ok(await nav.isVisible(), 'desktop: primary navigation should be visible');
      assert.ok(await page.locator('.mh-admin-button').isVisible(), 'desktop: admin control should be visible');
      assert.ok(await page.locator('#customerAccountButton').isVisible(), 'desktop: customer account control should be visible');
    } else {
      assert.ok(await nav.isVisible(), 'mobile: compact primary navigation should remain visible');
      const docWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(docWidth <= viewport.width + 2, `mobile: horizontal page overflow (${docWidth}px > ${viewport.width}px)`);
      assert.ok(await page.locator('.mh-admin-button').isVisible(), 'mobile: admin control should be visible');
      assert.ok(await page.locator('#customerAccountButton').isVisible(), 'mobile: customer account control should be visible');
    }
    const customCategoryButton = page.locator('#categories .cat').filter({ hasText: 'دستبند چرمی' }).first();
    await customCategoryButton.waitFor({ state: 'visible' });
    await customCategoryButton.click();
    await page.waitForURL(url => url.pathname === '/category/' + encodeURIComponent('دستبند چرمی'));
    await page.locator('#categoryPage.entered').waitFor();
    const customCategoryRows = page.locator('#categoryPageProducts .category-product');
    assert.equal(await customCategoryRows.count(), 1, `${viewport.name}: custom category filter returned unrelated products`);
    assert.ok((await customCategoryRows.first().innerText()).includes('دستبند چرمی آزمایشی'),
      `${viewport.name}: custom category product was not rendered`);
    await page.evaluate(() => window.openCategoryPage('همه زیورآلات'));
    await page.locator('#categoryPage.entered').waitFor();

    // V113 motion regression: home-page reveal, hero entrance, and dynamic category tiles.
    const motionState = await page.evaluate(() => ({
      ready: document.documentElement.classList.contains('mahgold-motion-ready'),
      revealedSections: document.querySelectorAll('#home > section.mahgold-reveal').length,
      heroAnimation: getComputedStyle(document.querySelector('#home .mahgold-slogan-wrap')).animationName,
      initialCategoryCount: document.querySelectorAll('#categories .cat.mahgold-reveal').length
    }));
    assert.ok(motionState.ready, `${viewport.name}: V113 motion layer did not initialize`);
    assert.ok(motionState.revealedSections > 0, `${viewport.name}: V113 did not mark home sections for reveal`);
    assert.equal(motionState.heroAnimation, 'mahgoldEditorialRise', `${viewport.name}: hero-copy entrance animation is missing`);
    assert.ok(motionState.initialCategoryCount > 0, `${viewport.name}: existing category tiles were not registered for reveal`);

    await page.evaluate(() => {
      const host = document.querySelector('#categories');
      const tile = document.createElement('a');
      tile.className = 'cat';
      tile.dataset.v113MotionTest = 'dynamic';
      tile.textContent = 'دسته آزمایشی پویا';
      host.append(tile);
    });
    const dynamicTile = page.locator('#categories .cat[data-v113-motion-test="dynamic"]');
    await dynamicTile.waitFor({ state: 'attached' });
    await dynamicTile.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest' }));
    await page.waitForFunction(() => {
      const tile = document.querySelector('#categories .cat[data-v113-motion-test="dynamic"]');
      return tile?.classList.contains('mahgold-reveal') && tile.classList.contains('is-visible');
    }, null, { timeout: 5000 });

    const categoryButton = page.locator('#categories .cat').filter({ hasText: 'همه زیورآلات' }).first();
    await categoryButton.click();
    await page.waitForURL(url => url.pathname.startsWith('/category/'));
    await page.locator('#categoryPage.entered').waitFor();
    assert.ok(await page.locator('#categoryPageProducts .category-product').count() > 0, `${viewport.name}: category page did not render products`);
    assert.ok(await page.locator('#collectionSearch').isVisible(), `${viewport.name}: category search is not visible`);
    await page.goBack();
    await page.waitForFunction(() => !document.body.classList.contains('category-page-open'));
    await page.goForward();
    await page.locator('#categoryPage.entered').waitFor();

    const directPage = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    directPage.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await directPage.route('**/api/categories', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, categories: [
        { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
        { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
      ] }) }));
    await directPage.route('**/api/products?**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, products: fixtureProducts, has_more: false, next_cursor: null, limit: 100 }) }));
    const directResponse = await directPage.goto(origin + '/category/%D9%87%D9%85%D9%87%20%D8%B2%DB%8C%D9%88%D8%B1%D8%A2%D9%84%D8%A7%D8%AA', { waitUntil: 'networkidle' });
    assert.equal(directResponse.status(), 200, `${viewport.name}: direct category URL did not return HTTP 200`);
    await directPage.locator('#categoryPage.entered').waitFor();
    assert.ok(await directPage.locator('#categoryPageProducts .category-product').count() > 0, `${viewport.name}: direct category URL did not render products`);
    await directPage.close();

    const detailButton = page.locator('#categoryPageProducts [onclick*="showDetails"]').first();
    await detailButton.waitFor({ state: 'visible' });
    await detailButton.click();
    await page.waitForURL(url => url.pathname.startsWith('/product/'));
    await page.locator('#mahgoldProductPage.is-visible .product-detail-info h2').waitFor();
    const productPath = new URL(page.url()).pathname;
    assert.ok(await page.locator('#mahgoldProductPage .product-detail-price').isVisible(), `\${viewport.name}: standalone product price is missing`);
    assert.ok(await page.locator('#mahgoldProductPage .product-detail-actions button').count() >= 2, `\${viewport.name}: product actions are missing`);
    await page.goBack();
    await page.locator('#categoryPage.entered').waitFor();
    await page.goForward();
    await page.locator('#mahgoldProductPage.is-visible .product-detail-info h2').waitFor();

    const directProductPage = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    directProductPage.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await directProductPage.route('**/api/categories', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, categories: [
        { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
        { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
      ] }) }));
    await directProductPage.route('**/api/products?**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, products: fixtureProducts, has_more: false, next_cursor: null, limit: 100 }) }));
    const directProductResponse = await directProductPage.goto(origin + productPath, { waitUntil: 'networkidle' });
    assert.equal(directProductResponse.status(), 200, `\${viewport.name}: direct product URL did not return HTTP 200`);
    await directProductPage.locator('#mahgoldProductPage.is-visible .product-detail-info h2').waitFor({ timeout: 10000 });
    assert.ok(await directProductPage.locator('#mahgoldProductPage .product-detail-price').isVisible(), `\${viewport.name}: direct product URL did not render price`);
    await directProductPage.close();

    await page.evaluate(() => {
      window.addCart('browser-fixture-001');
      window.openCart();
    });
    await page.waitForURL(url => url.pathname === '/cart');
    await page.locator('#cartModal.show').waitFor();
    assert.ok((await page.locator('#cartItems').innerText()).includes('انگشتر آزمایشی مه‌گلد'), `${viewport.name}: cart did not render its selected product`);
    await page.locator('#cartItems button[onclick*="changeCartQty"][onclick*=",1"]').click();
    assert.ok((await page.locator('#cartItems').innerText()).includes('تعداد: ۲ عدد'), `${viewport.name}: cart quantity increment did not update`);
    await page.locator('#cartItems button[onclick*="removeCart"]').click();
    assert.ok((await page.locator('#cartItems').innerText()).includes('سبد خرید شما خالی است'), `${viewport.name}: cart remove action did not empty the cart`);
    await page.evaluate(() => window.closeModal('cartModal'));
    await page.waitForURL(url => url.pathname === '/product/' + 'browser-fixture-001');

    const directCartPage = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    directCartPage.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await directCartPage.route('**/api/categories', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, categories: [
        { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
        { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
      ] }) }));
    await directCartPage.route('**/api/products?**', route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ok: true, products: fixtureProducts, has_more: false, next_cursor: null, limit: 100 }) }));
    const directCartResponse = await directCartPage.goto(origin + '/cart', { waitUntil: 'networkidle' });
    assert.equal(directCartResponse.status(), 200, `${viewport.name}: direct cart URL did not return HTTP 200`);
    await directCartPage.locator('#cartModal.show').waitFor();
    assert.ok((await directCartPage.locator('#cartItems').innerText()).includes('سبد خرید شما خالی است'), `${viewport.name}: direct cart route did not render empty state`);
    await directCartPage.close();

    assert.deepEqual(pageErrors, [], `${viewport.name}: uncaught browser errors: ${pageErrors.join('; ')}`);
    console.log(JSON.stringify({ viewport: viewport.name, result: 'passed', logo: { loaded: true, width: logoState.naturalWidth, height: logoState.naturalHeight }, headerWidth: headerBox.width, categoryRoute: 'passed', directCategoryLoad: 'passed', productRoute: 'passed', cartRoute: 'passed', directCartLoad: 'passed', pageErrors: pageErrors.length }));
    await page.close();
  }
  // V113 accessibility regression: reduced-motion users see content immediately without entrance animation.
  const reducedContext = await browser.newContext({
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce'
  });
  try {
    const reducedPage = await reducedContext.newPage();
    reducedPage.on('pageerror', error => { throw error; });
    await reducedPage.route('**/api/categories', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, categories: [
        { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
        { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
      ] })
    }));
    await reducedPage.route('**/api/products?**', route => route.fulfill({
      status: 200, contentType: 'application/json',
      body: JSON.stringify({ ok: true, products: [], has_more: false, next_cursor: null, limit: 100 })
    }));
    const reducedResponse = await reducedPage.goto(origin, { waitUntil: 'networkidle' });
    assert.equal(reducedResponse.status(), 200, 'reduced-motion: storefront did not return HTTP 200');
    await reducedPage.waitForFunction(() =>
      document.documentElement.classList.contains('mahgold-motion-ready') &&
      document.querySelector('#categories .cat.mahgold-reveal')
    );
    const reducedState = await reducedPage.evaluate(() => {
      const hero = document.querySelector('#home .mahgold-slogan-wrap');
      const category = document.querySelector('#categories .cat.mahgold-reveal');
      return {
        heroAnimation: hero ? getComputedStyle(hero).animationName : 'missing',
        categoryOpacity: category ? getComputedStyle(category).opacity : 'missing',
        categoryVisible: Boolean(category?.classList.contains('is-visible'))
      };
    });
    assert.equal(reducedState.heroAnimation, 'none', 'reduced-motion: hero entrance animation should be disabled');
    assert.equal(reducedState.categoryOpacity, '1', 'reduced-motion: category tiles should remain visible');
    assert.ok(reducedState.categoryVisible, 'reduced-motion: category tiles should be marked immediately visible');
    console.log(JSON.stringify({ viewport: 'mobile-reduced-motion', result: 'passed', ...reducedState }));
  } finally {
    await reducedContext.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
