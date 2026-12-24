import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { chromium } from 'playwright';

// Install and launch a temporary X server plus Openbox only for this CI test process.
if (!process.env.DISPLAY) {
  const hasCommand = command => spawnSync('sh', ['-lc', 'command -v ' + command], { encoding: 'utf8' }).status === 0;
  if (!hasCommand('xvfb-run') || !hasCommand('openbox') || !hasCommand('xdotool')) {
    const update = spawnSync('sudo', ['apt-get', 'update'], { stdio: 'inherit', timeout: 240000 });
    if (update.error || update.status !== 0) {
      throw new Error('S09-B could not update apt indexes for temporary Xvfb/Openbox installation');
    }
    const install = spawnSync('sudo', ['apt-get', 'install', '-y', 'xvfb', 'openbox', 'xdotool'], {
      stdio: 'inherit',
      timeout: 240000
    });
    if (install.error || install.status !== 0) {
      throw new Error('S09-B could not install temporary Xvfb/Openbox packages');
    }
  }
  const xvfb = spawnSync('xvfb-run', [
    '-a',
    '-s',
    '-screen 0 1920x1080x24',
    'sh',
    '-lc',
    'openbox --sm-disable >/tmp/mahgold-s09b-openbox.log 2>&1 & sleep 1; exec "$@"',
    'mahgold-s09b',
    process.execPath,
    ...process.argv.slice(1)
  ], {
    stdio: 'inherit',
    env: { ...process.env }
  });
  if (xvfb.error) throw new Error('S09-B could not launch the temporary Xvfb/Openbox session: ' + xvfb.error.message);
  process.exit(xvfb.status ?? 1);
}

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const dist = path.join(root, 'dist', 'new-store');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2'
};

for (const name of ['index.html', 'storefront.css', 'design-system.css', 'storefront-theme.js', 'storefront.js', 'product.html', 'product-detail.js', 'cart.html', 'cart.js', 'shop/index.html', 'shop.css', 'shop.js']) {
  assert.ok(fs.existsSync(path.join(dist, name)), `dist/new-store is missing ${name}`);
}
const logoImageName = 'grok_1797711581684.jpg';
const footerLogoImageName = 'grok_1797455465675.jpg';
assert.ok(fs.existsSync(path.join(dist, footerLogoImageName)), 'footer Mahgold logo image is missing from dist/new-store');
assert.ok(fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('/new-store/' + footerLogoImageName), 'new-store footer does not reference its packaged logo image');
assert.ok(fs.existsSync(path.join(dist, 'shop', 'index.html')), 'shop directory route index is missing');
assert.ok(fs.existsSync(path.join(dist, logoImageName)), 'latest Mahgold logo asset is missing from dist/new-store');
assert.ok(fs.readFileSync(path.join(dist, 'index.html'), 'utf8').includes('/new-store/' + logoImageName), 'new-store header does not reference the latest Mahgold logo');
const heroImageName = '1797776617566.jpg';
assert.ok(fs.existsSync(path.join(dist, heroImageName)), 'uploaded satin hero image is missing from dist/new-store');
assert.ok(fs.readFileSync(path.join(dist, 'storefront.css'), 'utf8').includes('/new-store/' + heroImageName), 'hero CSS does not reference the uploaded satin image');

const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const relative = pathname === '/new-store/' || pathname === '/new-store'
    ? 'index.html'
    : pathname.startsWith('/new-store/')
      ? pathname.slice('/new-store/'.length)
      : pathname.startsWith('/') ? pathname.slice(1) : pathname;
  let file = path.resolve(pathname.startsWith('/new-store/') || pathname === '/new-store/' ? dist : path.join(root, 'dist'), relative);
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
  const allowedRoot = pathname.startsWith('/new-store/') || pathname === '/new-store/' ? dist : path.join(root, 'dist');
  if (!file.startsWith(allowedRoot + path.sep) && file !== path.join(allowedRoot, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end('Not found');
    return;
  }
  res.writeHead(200, { 'content-type': mime[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
});

await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ headless: true });
const stockScenarioResults = [];
try {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 1000 },
    { name: 'mobile', width: 390, height: 844 }
  ]) {
    const context = await browser.newContext({ viewport: { width: viewport.width, height: viewport.height } });
    const page = await context.newPage();
    const pageErrors = [];
    const stockFixtures = new Map([
      ['123e4567-e89b-42d3-a456-426614174020', 5],
      ['123e4567-e89b-42d3-a456-426614174021', 0],
      ['123e4567-e89b-42d3-a456-426614174022', null],
      ['123e4567-e89b-42d3-a456-426614174023', 1],
      ['123e4567-e89b-42d3-a456-426614174024', 3],
      ['123e4567-e89b-42d3-a456-426614174025', 2],
      ['123e4567-e89b-42d3-a456-426614174026', 1],
      ['123e4567-e89b-42d3-a456-426614174027', 3]
    ]);
    const apiCalls = [];
    const productApiResponses = new Map();
    const heroImageResponses = [];
    const logoImageResponses = [];
    page.on('response', response => {
      const responsePath = decodeURIComponent(new URL(response.url()).pathname);
      if (responsePath.startsWith('/api/products/')) {
        productApiResponses.set(responsePath, (productApiResponses.get(responsePath) || 0) + 1);
      }
      if (responsePath.endsWith(heroImageName)) heroImageResponses.push(response.status());
      if (responsePath.endsWith(logoImageName)) logoImageResponses.push(response.status());
    });
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    const apiRouteHandler = async route => {
      const url = new URL(route.request().url());
      apiCalls.push(url.pathname + url.search);
      if (url.pathname === '/api/site-content') {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, content: {
            storeName: 'مه‌گلد آزمایش پنل',
            slogan: 'شعار مدیریت‌شده از پنل',
            top1: 'پیام اول مدیریت',
            top2: 'پیام دوم مدیریت',
            phone: 'تماس: 02100000000',
            address: 'نشانی آزمایشی فروشگاه',
            footer: 'متن پایین آزمایشی',
            heroImages: ['/media/550e8400-e29b-41d4-a716-446655440000.webp'],
            categoryImages: { 'دستبند چرمی': '/media/550e8400-e29b-41d4-a716-446655440000.webp' },
            specials: [
              { kicker: 'انتخاب ویژه', title: 'هدیه آزمایشی', sub: 'از مجموعه انگشتر', category: 'انگشتر', image: '/media/550e8400-e29b-41d4-a716-446655440000.webp' },
              { kicker: 'ظرافت روزانه', title: 'دستبند منتخب', sub: 'برای استایل روزمره', category: 'دستبند چرمی', image: '' }
            ]
          } })
        });
      }
      if (url.pathname === '/api/categories') {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, categories: [
            { id: 'cat-1', name: 'انگشتر', slug: 'rings' },
            { id: 'cat-2', name: 'دستبند چرمی', slug: 'leather-bracelets' }
          ] })
        });
      }
      if (url.pathname === '/api/products') {
        const products = [
          { id: '123e4567-e89b-42d3-a456-426614174000', name: 'انگشتر آزمایشی مه‌گلد', category: 'انگشتر', weight_grams: '2.100', karat: 18, stock: 3, price_toman: 12500000, pricing_mode: 'manual', pricing_verified: true },
          { id: '123e4567-e89b-42d3-a456-426614174001', name: 'دستبند چرمی آزمایشی', category: 'دستبند چرمی', weight_grams: '3.250', karat: 18, stock: 0, price_toman: 18500000, pricing_mode: 'auto', pricing_verified: false }
        ];
        const category = url.searchParams.get('category');
        if (category === 'انگشتر') await new Promise(resolve => setTimeout(resolve, 140));
        const listedProducts = category ? products.filter(p => p.category === category) : products;
        if (url.searchParams.get('sort') === 'oldest') listedProducts.reverse();
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, products: listedProducts, has_more: false, next_cursor: null, limit: 8 })
        });
      }
      if (url.pathname.startsWith('/api/products/')) {
        const id = url.pathname.split('/').pop();
        const galleryFixtures = {
          '123e4567-e89b-42d3-a456-426614174010': {
            image_url: '/test-gallery/main.svg',
            gallery_images: ['/test-gallery/main.svg', '/test-gallery/second.svg', { url: '/test-gallery/third.svg' }]
          },
          '123e4567-e89b-42d3-a456-426614174011': {
            image_url: '/test-gallery/main.svg',
            gallery_images: ['/test-gallery/string.svg', { url: '/test-gallery/object-url.svg' }, { image_url: '/test-gallery/object-image-url.svg' }]
          },
          '123e4567-e89b-42d3-a456-426614174012': {
            image_url: null,
            gallery_images: []
          },
          '123e4567-e89b-42d3-a456-426614174013': {
            image_url: '/test-gallery/broken-main.svg',
            gallery_images: []
          },
          '123e4567-e89b-42d3-a456-426614174014': {
            image_url: '/test-gallery/main.svg',
            gallery_images: ['/test-gallery/broken-thumb.svg']
          },
          '123e4567-e89b-42d3-a456-426614174015': {
            image_url: '/test-gallery/main.svg',
            gallery_images: ['/test-gallery/select-fails.svg']
          },
          '123e4567-e89b-42d3-a456-426614174016': {
            image_url: '/test-gallery/main.svg',
            gallery_images: ['/test-gallery/valid.svg', 'javascript:alert(1)', 'ftp://example.com/image.jpg']
          }
        };
        const gallery = galleryFixtures[id];
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, product: {
            id, name: gallery ? 'محصول آزمایشی گالری' : 'انگشتر آزمایشی مه‌گلد', category: 'انگشتر',
            description: 'طراحی ظریف و ماندگار',
            image_url: gallery ? gallery.image_url : '/new-store/grok_1797711581684.jpg',
            gallery_images: gallery?.gallery_images ?? [
              { url: '/new-store/grok_1797711581684.jpg' },
              { url: '/new-store/1797776617566.jpg' }
            ],
            weight_grams: '2.100', karat: 18, price_toman: '12500000',
            pricing_mode: id.endsWith('001') ? 'auto' : 'manual',
            pricing_status: id.endsWith('001') ? 'unverified' : 'manual',
            pricing_verified: !id.endsWith('001'),
            stock: stockFixtures.has(id) ? stockFixtures.get(id) : id.endsWith('001') ? null : 3, attributes: {}
          } })
        });
      }
      if (url.pathname === '/api/market-quotes/gold-18k') {
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, quote: { price_toman: 7654321, observed_at: '2026-12-20T12:00:00.000Z' } })
        });
      }
      return route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ ok: false }) });
    };
    await context.route('**/api/**', apiRouteHandler);
    const galleryImageRequestCounts = new Map();
    await context.route('**/test-gallery/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      const requestCount = (galleryImageRequestCounts.get(pathname) || 0) + 1;
      galleryImageRequestCounts.set(pathname, requestCount);
      if (pathname.endsWith('/broken-main.svg') ||
          pathname.endsWith('/broken-thumb.svg') ||
          (pathname.endsWith('/select-fails.svg') && requestCount >= 2)) {
        return route.fulfill({ status: 404, contentType: 'text/plain', body: 'fixture image unavailable' });
      }
      return route.fulfill({
        status: 200,
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#b08d57"/></svg>'
      });
    });
    await context.route('**/media/**', route => route.fulfill({
      status: 200, contentType: 'image/jpeg', path: path.join(dist, heroImageName)
    }));
    await context.route('https://fonts.googleapis.com/**', route => route.abort());
    await context.route('https://fonts.gstatic.com/**', route => route.abort());
    await context.route('https://images.unsplash.com/**', route => route.abort());

    const response = await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
    assert.equal(response.status(), 200, `${viewport.name}: /new-store/ did not return HTTP 200`);
    await page.waitForFunction(() => performance.getEntriesByType('resource').some(entry => decodeURIComponent(entry.name).includes('1797776617566.jpg')));
    assert.ok(heroImageResponses.includes(200), `${viewport.name}: uploaded satin hero image did not load successfully`);
    const logo = page.locator('.header .mahgold-logo');
    await logo.waitFor({ state: 'visible' });
    assert.ok(await logo.evaluate(img => img.complete && img.naturalWidth > 0), `${viewport.name}: latest Mahgold header logo did not render`);
    assert.ok(logoImageResponses.includes(200), `${viewport.name}: latest Mahgold header logo did not load successfully`);
    assert.ok(await logo.evaluate(img => getComputedStyle(img).filter.includes('mahgold-logo-cutout')), `${viewport.name}: logo background-removal filter is not applied`);
    const heroVisual = await page.locator('#heroBg').evaluate(element => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return {
        backgroundImage: decodeURIComponent(style.backgroundImage),
        width: rect.width,
        height: rect.height,
        visible: style.display !== 'none' && style.visibility !== 'hidden' && Number(style.opacity) > 0
      };
    });
    assert.ok(heroVisual.backgroundImage.includes('/new-store/' + heroImageName), `${viewport.name}: visible hero layer is not using the uploaded satin image`);
    assert.ok(heroVisual.width > 0 && heroVisual.height > 0 && heroVisual.visible, `${viewport.name}: hero image layer has no visible dimensions`);
    await page.goto(origin + '/new-store/shop/', { waitUntil: 'networkidle' });
    assert.equal(new URL(page.url()).pathname, '/new-store/shop/', `${viewport.name}: shop directory route did not resolve`);
    assert.equal(await page.title(), 'فروشگاه | مه‌گلد', `${viewport.name}: shop page title mismatch`);
    await page.locator('#shop-products .shop-product-card').first().waitFor();
    assert.ok((await page.locator('#shop-products').innerText()).includes('انگشتر آزمایشی مه‌گلد'), `${viewport.name}: shop route did not render API products`);
    assert.equal(await page.locator('#shop-sort').inputValue(), 'newest', `${viewport.name}: newest is not the default shop sort`);
    assert.ok(apiCalls.some(call => new URL(call, origin).searchParams.get('sort') === 'newest'), `${viewport.name}: default sort was not sent to catalog API`);
    await page.locator('#shop-sort').selectOption('oldest');
    await page.waitForFunction(() => document.querySelector('#shop-products .shop-product-card')?.textContent?.includes('دستبند چرمی آزمایشی'));
    assert.ok(apiCalls.some(call => new URL(call, origin).searchParams.get('sort') === 'oldest'), `${viewport.name}: oldest sort was not sent to catalog API`);
    await page.locator('#shop-sort').selectOption('newest');
    await page.waitForFunction(() => document.querySelector('#shop-products .shop-product-card')?.textContent?.includes('انگشتر آزمایشی مه‌گلد'));
    assert.ok(await page.locator('.header .mahgold-logo').evaluate(img => img.complete && img.naturalWidth > 0), `${viewport.name}: shop route logo did not load`);
    assert.deepEqual(pageErrors, [], `${viewport.name}: shop route browser errors: ${pageErrors.join('; ')}`);
    await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
    assert.equal((await page.locator('.header .mahgold-logo').getAttribute('src')), '/new-store/' + logoImageName);

    await page.locator('.special-card').first().waitFor();
    assert.ok(apiCalls.includes('/api/site-content'), `${viewport.name}: site content API was not requested`);
    assert.equal(await page.title(), 'مه‌گلد آزمایش پنل | طلا و جواهرات', `${viewport.name}: admin store name was not applied`);
    assert.equal(await page.locator('.hero-subtitle').innerText(), 'شعار مدیریت‌شده از پنل', `${viewport.name}: admin slogan was not applied`);
    assert.ok((await page.locator('.marquee-content').innerText()).includes('پیام اول مدیریت'), 'first admin announcement was not applied');
    assert.ok((await page.locator('.marquee-content').innerText()).includes('پیام دوم مدیریت'), 'second admin announcement was not applied');
    assert.ok((await page.locator('.private-grid .private-item:last-child p').innerText()).includes('02100000000'), 'admin contact phone was not applied');
    assert.ok((await page.locator('.private-grid .private-item:last-child p').innerText()).includes('نشانی آزمایشی'), 'admin contact address was not applied');
    assert.ok((await page.locator('.reference-footer small').innerText()).includes('متن پایین آزمایشی'), 'admin footer text was not applied');
    assert.equal(await page.locator('#heroBg .admin-hero-slide').count(), 1, 'admin hero image was not rendered');
    assert.ok((await page.locator('#heroBg .admin-hero-slide').first().getAttribute('src')).includes('/media/'), 'admin hero image path was not applied');
    assert.ok((await page.locator('#category-list [data-category="دستبند چرمی"] .category-image').getAttribute('src')).includes('/media/'), 'admin category image was not applied');
    assert.ok((await page.locator('#special-grid .special-card .special-image').first().getAttribute('src')).includes('/media/'), 'admin special image was not applied');
    assert.equal(await page.locator('#special-grid .special-card').count(), 2, 'admin special cards were not rendered');
    assert.ok((await page.locator('#special-grid').innerText()).includes('هدیه آزمایشی'), 'admin special card content was not applied');
    await page.locator('#product-grid .product-card').first().waitFor();
    await page.locator('#category-list .category-tile').first().waitFor();
    await page.waitForFunction(() => document.querySelector('#gold-price')?.textContent?.includes('۷٬۶۵۴٬۳۲۱'));

    assert.equal(await page.locator('#product-grid .product-card').count(), 2, `${viewport.name}: initial products did not render`);
    const manualCard = page.locator('#product-grid .product-card').filter({ hasText:'انگشتر آزمایشی مه‌گلد' });
    assert.equal(await manualCard.locator('.home-product-category').innerText(), 'انگشتر', 'product card category is missing');
    assert.equal(await manualCard.locator('.home-product-specs').innerText(), '۲٫۱ گرم\n۱۸ عیار', 'product card weight and karat are missing or incorrectly formatted');
    assert.equal(await manualCard.locator('.home-product-stock').innerText(), 'موجود', 'available stock state is missing');
    assert.equal(await manualCard.locator('.home-product-footer .product-price').innerText(), '۱۲٬۵۰۰٬۰۰۰ تومان', 'verified manual price is not shown on product card');
    const autoPricedCard = page.locator('#product-grid .product-card').filter({ hasText:'دستبند چرمی آزمایشی' });
    assert.equal(await autoPricedCard.locator('.home-product-specs').innerText(), '۳٫۲۵ گرم\n۱۸ عیار', 'automatic product card facts are missing');
    assert.equal(await autoPricedCard.locator('.home-product-stock').innerText(), 'ناموجود', 'out-of-stock state is missing');
    assert.equal(await autoPricedCard.locator('.home-product-footer .product-price').innerText(), 'استعلام قیمت', 'unverified automatic price must not be displayed as a confirmed amount');
    assert.ok((await page.locator('#product-grid').innerText()).includes('انگشتر آزمایشی مه‌گلد'), 'product fixture missing from collection');

    const firstProductLink = page.locator('#product-grid .product-card').first();
    const productLinkUrl = new URL(await firstProductLink.getAttribute('href'), origin);
    assert.equal(productLinkUrl.pathname, '/new-store/product.html', 'product card does not link to the detail page route');
    assert.equal(productLinkUrl.searchParams.get('id'), '123e4567-e89b-42d3-a456-426614174000', 'product card does not preserve the product id in its detail link');
    await firstProductLink.click();
    await page.waitForSelector('#product-detail:not([hidden])');
    assert.equal(await page.locator('#product-name').innerText(), 'انگشتر آزمایشی مه‌گلد');
    assert.equal(await page.locator('#product-price').innerText(), '۱۲٬۵۰۰٬۰۰۰ تومان');
    assert.ok((await page.locator('#product-description').innerText()).includes('طراحی ظریف'));
    assert.ok(await page.locator('#product-main-image').evaluate(img => img.complete && img.naturalWidth > 0), 'product detail image did not load');
    assert.equal(await page.locator('.product-thumb-button').count(), 1, 'additional gallery image is not exposed as a button');
    await page.locator('.product-thumb-button').click();
    assert.equal(await page.locator('.product-thumb-button').getAttribute('aria-pressed'), 'true', 'selected gallery image state is not announced');

    // Isolated gallery fixtures: these assertions exercise gallery behavior without changing storefront logic or presentation.
    const openGalleryFixture = async fixtureId => {
      await page.goto(origin + '/new-store/product.html?id=' + fixtureId, { waitUntil: 'networkidle' });
      await page.waitForSelector('#product-detail:not([hidden])');
    };
    const multiImageId = '123e4567-e89b-42d3-a456-426614174010';
    await openGalleryFixture(multiImageId);
    const multiThumbs = page.locator('.product-thumb-button');
    assert.equal(await multiThumbs.count(), 2, 'G01: three unique gallery images must expose two thumbnails');
    assert.equal(await multiThumbs.count(), 2, 'G07: duplicate primary image URL must be removed from thumbnails');
    const firstThumbSrc = await multiThumbs.nth(0).locator('img').getAttribute('src');
    await multiThumbs.nth(0).click();
    assert.equal(await page.locator('#product-main-image').getAttribute('src'), firstThumbSrc, 'G02: first thumbnail did not update the main image');
    const secondThumbSrc = await multiThumbs.nth(1).locator('img').getAttribute('src');
    await multiThumbs.nth(1).click();
    assert.equal(await page.locator('#product-main-image').getAttribute('src'), secondThumbSrc, 'G03: second thumbnail did not update the main image');
    assert.equal(await page.locator('.product-thumb-button[aria-pressed="true"]').count(), 1, 'G04: only the most recently selected thumbnail may be pressed');
    await page.waitForFunction(() => {
      const image = document.querySelector('#product-main-image');
      return image && image.complete && image.naturalWidth > 0;
    });
    assert.ok(await page.locator('#product-main-image').isVisible(), 'G05: selected gallery image must remain visible after loading');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174011');
    const shapeThumbs = page.locator('.product-thumb-button img');
    const shapeSources = (await shapeThumbs.evaluateAll(images =>
      images.map(image => image.getAttribute('src'))
    )).map(src => new URL(src, origin).href);
    assert.deepEqual(shapeSources, [
      new URL('/test-gallery/string.svg', origin).href,
      new URL('/test-gallery/object-url.svg', origin).href,
      new URL('/test-gallery/object-image-url.svg', origin).href
    ], 'G08/G09: string, object.url, and object.image_url gallery entries must be resolved');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174016');
    assert.equal(await page.locator('.product-thumb-button').count(), 1, 'G10: unsafe gallery protocols must be excluded while valid URLs remain');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174012');
    assert.equal(await page.locator('#product-thumbs').innerText(), 'تصویری برای این محصول ثبت نشده است.', 'G06: empty gallery must show the no-image message');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174013');
    await page.waitForFunction(() => document.querySelector('#product-thumbs')?.textContent === 'بارگذاری تصویر محصول ممکن نشد.');
    assert.equal(await page.locator('#product-main-image').isHidden(), true, 'G11: failed main image must be hidden');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174014');
    const brokenThumb = page.locator('.product-thumb-button').first();
    await page.waitForFunction(() => document.querySelector('.product-thumb-button')?.disabled === true);
    assert.equal(await brokenThumb.isDisabled(), true, 'G12: failed thumbnail must be disabled');
    assert.equal(await brokenThumb.getAttribute('aria-label'), 'تصویر در دسترس نیست', 'G12: failed thumbnail must expose an unavailable accessible label');

    await openGalleryFixture('123e4567-e89b-42d3-a456-426614174015');
    await page.waitForFunction(() => {
      const image = document.querySelector('.product-thumb-button img');
      return image && image.complete && image.naturalWidth > 0;
    });
    await page.locator('.product-thumb-button').click();
    await page.waitForFunction(() => document.querySelector('#product-thumbs')?.textContent === 'بارگذاری تصویر محصول ممکن نشد.');
    assert.equal(await page.locator('#product-main-image').isHidden(), true, 'G13: failed selected image must hide the main image');

    await openGalleryFixture(multiImageId);
    await page.waitForFunction(() => {
      const image = document.querySelector('#product-main-image');
      return image && image.complete && image.naturalWidth > 0;
    });
    assert.ok(await page.locator('#product-main-image').evaluate(image => image.naturalWidth > 0), 'G14: valid primary gallery image must load successfully');
    await page.goto(origin + '/new-store/product.html?id=123e4567-e89b-42d3-a456-426614174000', { waitUntil: 'networkidle' });
    await page.waitForSelector('#product-detail:not([hidden])');
    assert.ok(page.url().includes('product.html?id='), 'product detail URL is not addressable');
    await page.goto(origin + '/new-store/product.html?id=123e4567-e89b-42d3-a456-426614174001', { waitUntil: 'networkidle' });
    await page.waitForSelector('#product-detail:not([hidden])');
    assert.equal(await page.locator('#product-stock').innerText(), 'موجودی نامشخص', 'unknown stock must not be reported as out of stock');
    assert.equal(await page.locator('#add-product-to-cart').isDisabled(), true, 'add-to-cart must stay disabled when stock is unknown');
    await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
    await page.locator('#product-grid .product-card').first().waitFor();
    await page.locator('#category-list .category-tile').first().waitFor();
    await page.locator('#special-grid .special-card').first().waitFor();
    assert.equal(await page.locator('#category-list .category-tile').count(), 2, 'API categories did not render');
    assert.ok(apiCalls.includes('/api/site-content'), 'site content API was not requested');
    assert.ok(apiCalls.includes('/api/categories'), 'categories API was not requested');
    assert.ok(apiCalls.some(call => call.startsWith('/api/products?limit=8')), 'products API was not requested');
    assert.ok(apiCalls.includes('/api/market-quotes/gold-18k'), '18k gold quote API was not requested');

    await page.locator('#category-list [data-category="دستبند چرمی"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#product-grid .product-card').length === 1);
    assert.ok((await page.locator('#product-grid').innerText()).includes('دستبند چرمی آزمایشی'), 'category selection did not filter products');
    assert.ok(apiCalls.some(call => new URL(call, origin).searchParams.get('category') === 'دستبند چرمی'), 'category filter was not sent to API');

    await page.locator('#special-grid .special-card').first().click();
    await page.waitForFunction(() => document.querySelectorAll('#product-grid .product-card').length === 1);
    assert.ok(apiCalls.some(call => new URL(call, origin).searchParams.get('category') === 'انگشتر'), 'special card did not filter the linked catalog category');
    await page.locator('#category-list [data-category="انگشتر"]').click();
    await page.locator('#category-list [data-category="دستبند چرمی"]').click();
    await page.waitForFunction(() => {
      const grid = document.querySelector('#product-grid');
      return grid?.querySelectorAll('.product-card').length === 1 &&
        grid.textContent.includes('دستبند چرمی آزمایشی');
    });
    await page.waitForTimeout(220);
    assert.ok((await page.locator('#product-grid').innerText()).includes('دستبند چرمی آزمایشی'),
      'a slower earlier category response overwrote the latest category selection');

    const defaultPaletteVisuals = await page.evaluate(() => {
      const band = document.querySelector('.hero-band');
      const inner = document.querySelector('.hero-band-inner');
      const eyebrow = document.querySelector('.hero-eyebrow');
      const mark = document.querySelector('.band-logo-circle');
      const wordmark = document.querySelector('.brand-wordmark');
      const rect = element => {
        const r = element.getBoundingClientRect();
        return { x:r.x, y:r.y, width:r.width, height:r.height };
      };
      return {
        bandBackground: getComputedStyle(band).backgroundImage,
        bandBackdropFilter: getComputedStyle(band).backdropFilter || getComputedStyle(band).webkitBackdropFilter,
        headerThemeColor: getComputedStyle(document.body).getPropertyValue('--band-dark').trim(),
        bandHeight: band.getBoundingClientRect().height,
        bandWidth: band.getBoundingClientRect().width,
        bandCenterOffset: Math.abs((rect(inner).x + rect(inner).width / 2) - (window.innerWidth / 2)),
        bandVerticalCenterOffset: Math.abs((rect(band).y + rect(band).height / 2) - (rect(document.querySelector('.hero')).y + rect(document.querySelector('.hero')).height / 2)),
        eyebrowColor: getComputedStyle(eyebrow).color,
        accent: getComputedStyle(document.body).getPropertyValue('--mg-accent').trim(),
        mark: rect(mark),
        wordmark: rect(wordmark),
        sloganPresent: document.body.innerText.includes('طلایی که نور را نگه می‌دارد'),
        floatsVisible: [...document.querySelectorAll('.hero-float')].filter(el => getComputedStyle(el).display !== 'none').length
      };
    });
    assert.ok(defaultPaletteVisuals.bandBackdropFilter.includes('blur'), `${viewport.name}: frosted-glass backdrop blur is not applied to the hero band`);
    assert.equal(defaultPaletteVisuals.sloganPresent, false, `${viewport.name}: removed hero slogan is still present`);
    assert.ok(defaultPaletteVisuals.mark.width > 0 && defaultPaletteVisuals.wordmark.width > 0, `${viewport.name}: centered M / Mahgold wordmark is missing`);
    assert.ok(defaultPaletteVisuals.wordmark.y > defaultPaletteVisuals.mark.y + defaultPaletteVisuals.mark.height - 1, `${viewport.name}: Mahgold wordmark is not beneath the M`);
    assert.ok(defaultPaletteVisuals.bandHeight >= (viewport.name === 'mobile' ? 132 : viewport.name === 'desktop' ? 154 : 144), `${viewport.name}: center hero band thickness is below the requested size`);
    assert.ok(defaultPaletteVisuals.bandWidth >= viewport.width - 2, `${viewport.name}: center hero band does not span the viewport`);
    assert.ok(defaultPaletteVisuals.bandCenterOffset <= 2, `${viewport.name}: hero band inner content is not exactly centered`);
    assert.ok(defaultPaletteVisuals.bandVerticalCenterOffset <= 2, `${viewport.name}: hero band is not vertically centered inside the hero`);
    if (viewport.name === 'mobile') {
      assert.equal(defaultPaletteVisuals.floatsVisible, 0, 'mobile decorative hero labels should be hidden for a clean layout');
      assert.ok(defaultPaletteVisuals.mark.width <= viewport.width - 40, 'mobile centered M mark exceeds viewport width');
      assert.ok(defaultPaletteVisuals.wordmark.width <= viewport.width - 40, 'mobile Mahgold wordmark exceeds viewport width');
    }
    await page.evaluate(() => {
      const trace = [];
      const panel = document.querySelector('.skin-switcher');
      const button = document.querySelector('.skin-toggle');
      const observer = new MutationObserver(records => {
        for (const record of records) {
          trace.push({
            type: 'mutation',
            attribute: record.attributeName,
            panelClass: panel?.className,
            ariaExpanded: button?.getAttribute('aria-expanded')
          });
        }
      });
      if (panel) observer.observe(panel, { attributes: true, attributeFilter: ['class'] });
      for (const target of [window, document, button]) {
        if (!target) continue;
        for (const type of ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click']) {
          target.addEventListener(type, event => {
            trace.push({
              type,
              listenerTarget: target === window ? 'window' : target === document ? 'document' : 'button',
              phase: event.eventPhase,
              isTrusted: event.isTrusted,
              target: event.target?.outerHTML?.slice(0, 240) || String(event.target),
              pathIncludesToggle: event.composedPath().includes(button),
              pathIncludesPanel: event.composedPath().includes(panel),
              clientX: event.clientX,
              clientY: event.clientY,
              panelClass: panel?.className,
              ariaExpanded: button?.getAttribute('aria-expanded')
            });
          }, true);
        }
      }
      window.__mahgoldPaletteDiagnostic = { trace, observer };
    });
    const themeNames = ['burgundy', 'amethyst', 'rose', 'sapphire', 'emerald', 'noir-gold'];
    const observedBaseColors = new Set();
    for (const skin of themeNames) {
      const paletteToggle = page.locator('.skin-toggle');
      await paletteToggle.scrollIntoViewIfNeeded();
      const toggleRect = await paletteToggle.boundingBox();
      assert.ok(toggleRect && toggleRect.width > 0 && toggleRect.height > 0, `${viewport.name}: palette toggle has no clickable bounds`);
      const clickPoint = { x: toggleRect.x + toggleRect.width / 2, y: toggleRect.y + toggleRect.height / 2 };
      await page.evaluate((point) => {
        const describe = element => element ? {
          tag: element.tagName,
          id: element.id || null,
          className: typeof element.className === 'string' ? element.className : null,
          html: element.outerHTML?.slice(0, 360) || null
        } : null;
        window.__mahgoldPaletteClickProbe = {
          viewport: { width: innerWidth, height: innerHeight, devicePixelRatio },
          scroll: { x: scrollX, y: scrollY },
          point,
          hit: describe(document.elementFromPoint(point.x, point.y)),
          stack: document.elementsFromPoint(point.x, point.y).slice(0, 8).map(describe),
          buttonRect: (() => { const r = document.querySelector('.skin-toggle').getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; })()
        };
      }, clickPoint);
      await page.mouse.click(clickPoint.x, clickPoint.y);
      try {
        await page.waitForFunction(() => {
          const panel = document.querySelector('.skin-switcher');
          const button = document.querySelector('.skin-toggle');
          return panel?.classList.contains('is-open') &&
            button?.getAttribute('aria-expanded') === 'true';
        }, null, { timeout: 1500 });
      } catch (error) {
        const diagnostic = await page.evaluate(() => {
          const panel = document.querySelector('.skin-switcher');
          const button = document.querySelector('.skin-toggle');
          const options = document.querySelector('.skin-options');
          return {
            events: window.__mahgoldPaletteDiagnostic?.trace || [],
            clickProbe: window.__mahgoldPaletteClickProbe || null,
            panelClass: panel?.className,
            ariaExpanded: button?.getAttribute('aria-expanded'),
            buttonHtml: button?.outerHTML,
            panelHtml: panel?.outerHTML?.slice(0, 1800),
            buttonRect: button ? (() => { const r = button.getBoundingClientRect(); return { x:r.x, y:r.y, width:r.width, height:r.height }; })() : null,
            buttonPointerEvents: button ? getComputedStyle(button).pointerEvents : null,
            optionsDisplay: options ? getComputedStyle(options).display : null,
            activeElement: document.activeElement?.outerHTML?.slice(0, 300) || null
          };
        });
        throw new Error(`${viewport.name}: palette did not open after click. Original: ${error.message}. Diagnostic: ${JSON.stringify(diagnostic)}`);
      }
      assert.equal(await page.locator('.skin-toggle').getAttribute('aria-expanded'), 'true', 'palette panel did not open on demand');
      await page.locator('.skin-dot[data-skin="' + skin + '"]').click();
      assert.equal(await page.locator('.skin-toggle').getAttribute('aria-expanded'), 'false', skin + ' selection did not close the palette panel');
      assert.ok(await page.locator('body').evaluate((el, name) => el.classList.contains('skin-' + name), skin), skin + ' skin did not apply');
      assert.equal(await page.locator('.skin-dot[data-skin="' + skin + '"]').getAttribute('aria-pressed'), 'true', skin + ' palette selection aria state did not update');
      const palette = await page.evaluate(() => ({
        base: getComputedStyle(document.body).getPropertyValue('--band-main').trim(),
        brand: getComputedStyle(document.body).getPropertyValue('--mg-brand-primary').trim(),
        background: getComputedStyle(document.body).getPropertyValue('--mg-bg').trim(),
        accent: getComputedStyle(document.body).getPropertyValue('--mg-accent').trim(),
        eyebrow: getComputedStyle(document.querySelector('.hero-eyebrow')).color
      }));
      assert.ok(palette.base, skin + ' base color token is empty');
      assert.equal(palette.accent, palette.base, skin + ' accent token is not connected to the selected base color');
      assert.ok(palette.background, skin + ' background token is empty');
      observedBaseColors.add(palette.base);
      assert.equal(await page.evaluate(() => localStorage.getItem('mahgold_v2_skin')), skin, skin + ' selection was not persisted');
      if (skin === 'rose') {
        assert.notEqual(palette.accent, defaultPaletteVisuals.accent, 'palette-dependent accent token did not change');
        const selectedBase = palette.base;
        await page.goto(origin + '/new-store/shop/', { waitUntil: 'networkidle' });
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--band-main').trim()), selectedBase, 'selected palette was not restored on shop page');
        await page.goto(origin + '/new-store/product.html?id=123e4567-e89b-42d3-a456-426614174000', { waitUntil: 'networkidle' });
        await page.waitForSelector('#product-detail:not([hidden])');
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--band-main').trim()), selectedBase, 'selected palette was not restored on product page');
        await page.goto(origin + '/new-store/cart.html', { waitUntil: 'networkidle' });
        assert.equal(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--band-main').trim()), selectedBase, 'selected palette was not restored on cart page');
        await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
        await page.locator('.skin-toggle').click();
        await page.locator('.skin-dot[data-skin="rose"]').waitFor({ state: 'visible' });
        await page.locator('.skin-toggle').click();
        assert.equal(await page.locator('.skin-toggle').getAttribute('aria-expanded'), 'false',
          'palette should be closed before the next color iteration');
      }
    }
    assert.equal(observedBaseColors.size, 6, 'the six palette options do not produce six distinct base colors');
    await page.locator('.skin-toggle').click();
    await page.locator('.skin-dot[data-skin="burgundy"]').click();
    assert.ok(await page.locator('body').evaluate(el => el.classList.contains('skin-burgundy') && el.classList.contains('skin-default')), 'PR83 burgundy base skin did not restore');

    await page.locator('.builder .option-btn[data-type="metal"]').nth(1).click();
    assert.ok((await page.locator('#builder-selection').innerText()).includes('طلای سفید'), 'design configurator selection did not update');
    assert.ok((await page.locator('#builder-selection').innerText()).includes('ساده'), 'design configurator lost other selected values');

    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => window.scrollY < 10);
    const toggle = page.locator('#menu-toggle');
    assert.ok(await toggle.isVisible(), `${viewport.name}: editorial menu button is not visible`);
    await toggle.click();
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true', `${viewport.name}: menu aria-expanded did not update`);
    const curtain = page.locator('#editorial-menu');
    assert.ok(await curtain.evaluate(el => el.classList.contains('is-open')), `${viewport.name}: editorial menu curtain did not open`);
    assert.equal(await curtain.getAttribute('aria-hidden'), 'false', `${viewport.name}: open menu remains aria-hidden`);
    await curtain.locator('a[href="/new-store/atelier.html"]').click();
    await page.waitForURL('**/new-store/atelier.html');
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false', `${viewport.name}: menu did not close after link navigation`);
    assert.equal(new URL(page.url()).pathname, '/new-store/atelier.html', `${viewport.name}: editorial menu did not navigate to the atelier page`);
    for (const standalonePage of ['shop.html', 'product.html', 'cart.html', 'categories.html', 'atelier.html', 'contact.html']) {
      await page.goto(origin + '/new-store/' + standalonePage, { waitUntil: 'networkidle' });
      const standaloneLogo = page.locator('.header .mahgold-logo');
      assert.ok(await standaloneLogo.evaluate(img => img.complete && img.naturalWidth > 0), standalonePage + ': logo did not load');
      const paletteToggle = page.locator('.skin-toggle');
      assert.ok(await paletteToggle.isVisible(), standalonePage + ': palette access icon is missing');
      assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'false', standalonePage + ': palette should start closed');
      await paletteToggle.click();
      assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'true', standalonePage + ': palette did not open on standalone page');
      await page.locator('.skin-dot[data-skin="sapphire"]').click();
      assert.equal(await paletteToggle.getAttribute('aria-expanded'), 'false', standalonePage + ': palette did not close after selection');
      assert.equal(await page.evaluate(() => localStorage.getItem('mahgold_v2_skin')), 'sapphire', standalonePage + ': palette choice was not persisted');
      if (standalonePage === 'contact.html') {
        const phoneLink = page.locator('#contact-details a[href="tel:02100000000"]');
        await phoneLink.waitFor({ state: 'visible' });
        assert.ok((await phoneLink.innerText()).includes('02100000000'), 'contact page phone number was not made actionable');
        assert.ok((await page.locator('#contact-details').innerText()).includes('نشانی آزمایشی فروشگاه'), 'contact page did not render the configured address');
      }
      assert.ok(await standaloneLogo.evaluate(img => getComputedStyle(img).filter.includes('mahgold-logo-cutout')), standalonePage + ': transparent logo cutout filter is missing');
      assert.equal(await page.locator('.header .cart-link .cart-icon').count(), 1, standalonePage + ': basket icon is missing');
      const badgeGeometry = await page.locator('.header .cart-link .cart-count').evaluate(el => {
        const r = el.getBoundingClientRect();
        const style = getComputedStyle(el);
        return { width:r.width, height:r.height, position:style.position };
      });
      assert.equal(badgeGeometry.position, 'absolute', standalonePage + ': basket count is not anchored to the basket icon');
      assert.ok(Math.abs(badgeGeometry.width - badgeGeometry.height) < 0.6, standalonePage + ': basket count badge is not circular');
      assert.ok(badgeGeometry.width >= 18 && badgeGeometry.width <= 20, standalonePage + ': basket count badge has unexpected dimensions');
      const headerBounds = await page.locator('.header').evaluate(el => {
        const h = el.getBoundingClientRect();
        const logo = el.querySelector('.mahgold-logo').getBoundingClientRect();
        const basket = el.querySelector('.cart-link').getBoundingClientRect();
        return { width: document.documentElement.clientWidth, left: h.left, right: h.right, logoLeft: logo.left, logoRight: logo.right, basketLeft: basket.left, basketRight: basket.right };
      });
      assert.ok(headerBounds.logoLeft >= -1 && headerBounds.basketLeft >= -1 && headerBounds.logoRight <= headerBounds.width + 1 && headerBounds.basketRight <= headerBounds.width + 1, standalonePage + ': header logo or basket escapes viewport safe area');
      assert.ok(await page.locator('body').evaluate(el => el.classList.contains('skin-default') || el.classList.contains('skin-burgundy') || el.classList.contains('skin-amethyst') || el.classList.contains('skin-rose') || el.classList.contains('skin-sapphire') || el.classList.contains('skin-emerald') || el.classList.contains('skin-noir-gold')), standalonePage + ': no global palette applied');
      const standaloneToggle = page.locator('#menu-toggle');
      await standaloneToggle.click();
      assert.equal(await standaloneToggle.getAttribute('aria-expanded'), 'true', standalonePage + ': standalone menu did not open');
      assert.ok(await page.locator('#main-nav').evaluate(el => el.classList.contains('open')), standalonePage + ': standalone navigation did not expand');
      await standaloneToggle.click();
      assert.equal(await standaloneToggle.getAttribute('aria-expanded'), 'false', standalonePage + ': standalone menu did not close');
    }
    await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
    await page.evaluate(() => localStorage.setItem('mahgold_v2_cart', JSON.stringify([
      { id: '123e4567-e89b-42d3-a456-426614174000', quantity: 1 },
      { id: '123e4567-e89b-42d3-a456-426614174000', quantity: 2 },
      { id: 'invalid-product-id', quantity: 7 },
      { id: '123e4567-e89b-42d3-a456-426614174001', quantity: -1 }
    ])));
    await page.goto(origin + '/new-store/cart.html', { waitUntil: 'networkidle' });
    if (viewport.name === 'mobile') {
      const cartHeaderGeometry = await page.evaluate(() => {
        const header = document.querySelector('.header').getBoundingClientRect();
        const logo = document.querySelector('.header .mahgold-logo').getBoundingClientRect();
        const heading = document.querySelector('.cart-heading').getBoundingClientRect();
        const continueButton = document.querySelector('.cart-continue-shopping');
        const button = continueButton.getBoundingClientRect();
        const style = getComputedStyle(continueButton);
        return {
          headerBottom: header.bottom,
          logoRight: logo.right,
          headingTop: heading.top,
          buttonWidth: button.width,
          buttonHeight: button.height,
          buttonRadius: style.borderRadius,
          buttonText: continueButton.innerText.trim(),
          buttonTextOverflow: continueButton.scrollWidth > continueButton.clientWidth + 1,
          buttonDisplay: style.display,
          buttonPlaceItems: style.placeItems
        };
      });
      assert.ok(cartHeaderGeometry.headingTop >= cartHeaderGeometry.headerBottom + 12, 'mobile cart heading is too close to or overlapped by the logo/header');
      assert.ok(cartHeaderGeometry.buttonWidth >= 46 && cartHeaderGeometry.buttonWidth <= 50 && Math.abs(cartHeaderGeometry.buttonWidth - cartHeaderGeometry.buttonHeight) <= 1, 'mobile continue-shopping control is not a balanced circle');
      assert.ok(cartHeaderGeometry.buttonRadius.includes('50%'), 'mobile continue-shopping control is not circular');
      assert.equal(cartHeaderGeometry.buttonTextOverflow, false, 'mobile continue-shopping label overflows its circular control');
      assert.equal(cartHeaderGeometry.buttonDisplay, 'grid', 'mobile continue-shopping label is not laid out with grid centering');
      assert.equal(cartHeaderGeometry.buttonPlaceItems, 'center', 'mobile continue-shopping label is not centered inside its circle');
    }
    const cartItem = page.locator('#cart-items .cart-item').first();
    await cartItem.waitFor();
    assert.equal(await page.locator('#cart-items .cart-item').count(), 1, 'cart did not discard invalid entries and merge duplicate product rows');
    assert.equal(await cartItem.locator('.cart-qty').innerText(), '۳', 'cart quantity was not normalized and clamped to stock');
    assert.ok((await page.locator('#cart-total').innerText()).includes('۳۷٬۵۰۰٬۰۰۰'), 'cart subtotal did not reflect the normalized quantity');
    assert.equal(await cartItem.locator('[data-action="plus"]').isDisabled(), true, 'cart allowed quantity to exceed available stock');
    await cartItem.locator('[data-action="minus"]').click();
    await page.waitForFunction(() => {
      const quantity = document.querySelector('#cart-items .cart-item .cart-qty')?.textContent?.trim();
      const subtotal = document.querySelector('#cart-total')?.textContent || '';
      return quantity === '۲' && subtotal.includes('۲۵٬۰۰۰٬۰۰۰');
    }, null, { timeout: 5000 });
    assert.equal(await page.locator('#cart-items .cart-item .cart-qty').innerText(), '۲', 'cart decrement did not update quantity');
    assert.ok((await page.locator('#cart-total').innerText()).includes('۲۵٬۰۰۰٬۰۰۰'), 'cart subtotal did not recalculate after decrement');
    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('#cart-items .cart-item').waitFor();
    assert.equal(await page.locator('#cart-items .cart-item .cart-qty').innerText(), '۲', 'cart quantity did not persist after reload');
    await page.locator('#cart-items .cart-item [data-action="plus"]').click();
    await page.waitForFunction(() => {
      const quantity = document.querySelector('#cart-items .cart-item .cart-qty')?.textContent?.trim();
      const subtotal = document.querySelector('#cart-total')?.textContent || '';
      return quantity === '۳' && subtotal.includes('۳۷٬۵۰۰٬۰۰۰');
    }, null, { timeout: 5000 });
    assert.equal(await page.locator('#cart-items .cart-item .cart-qty').innerText(), '۳', 'cart increment did not update quantity');
    await page.locator('#cart-items .cart-item [data-action="remove"]').click();
    await page.waitForFunction(() => document.querySelector('#cart-status')?.textContent.includes('خالی'));
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]').length), 0, 'removing the last cart item did not persist an empty cart');
    assert.equal(await page.locator('[data-cart-count]').first().innerText(), '۰', 'header cart badge did not reset after removing all items');

    await page.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
    const homeToggle = page.locator('#menu-toggle');
    await homeToggle.click();
    assert.equal(await homeToggle.getAttribute('aria-expanded'), 'true', viewport.name + ': home menu did not open');
    assert.equal(await page.locator('#editorial-menu .menu-close-label').count(), 0, viewport.name + ': stray CLOSE label appears in the menu');
    assert.ok(await page.locator('#editorial-menu .menu-curtain-links a').count() > 0, viewport.name + ': menu links are missing');
    await page.keyboard.press('Escape');
    assert.equal(await homeToggle.getAttribute('aria-expanded'), 'false', viewport.name + ': home menu did not close with Escape');
    if (viewport.name === 'mobile') {
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= viewport.width + 2, `mobile horizontal overflow: ${width}px > ${viewport.width}px`);
    }


    // Stock coverage: each scenario uses isolated product IDs and mutable API fixtures.
    const runStockScenario = async (name, action) => {
      try {
        await action();
        stockScenarioResults.push({ viewport: viewport.name, scenario: name, result: 'passed' });
      } catch (error) {
        const result = { viewport: viewport.name, scenario: name, result: 'failed', error: error.stack || error.message };
        stockScenarioResults.push(result);
        console.error(JSON.stringify({ stockScenarioFailure: result }));
      }
    };
    const setStockCart = async (id, quantity) => page.evaluate(({ id, quantity }) => {
      localStorage.setItem('mahgold_v2_cart', JSON.stringify([{ id, quantity }]));
    }, { id, quantity });
    const openStockProduct = async id => {
      await page.goto(origin + '/new-store/product.html?id=' + id, { waitUntil: 'networkidle' });
      await page.waitForSelector('#product-detail:not([hidden])');
    };
    const openStockCart = async (id, quantity) => {
      await setStockCart(id, quantity);
      await page.goto(origin + '/new-store/cart.html', { waitUntil: 'networkidle' });
    };

    await runStockScenario('S01 detail positive stock and add-to-cart', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174020';
      stockFixtures.set(id, 5);
      await page.evaluate(() => localStorage.setItem('mahgold_v2_cart', '[]'));
      await openStockProduct(id);
      assert.equal(await page.locator('#product-stock').innerText(), 'موجود');
      const add = page.locator('#add-product-to-cart');
      assert.equal(await add.isDisabled(), false);
      await add.click();
      await page.waitForFunction(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]').some(item => item.quantity === 1));
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), [{ id, quantity: 1 }]);
    });

    await runStockScenario('S02 detail zero stock blocks add-to-cart', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174021';
      stockFixtures.set(id, 0);
      await page.evaluate(() => localStorage.setItem('mahgold_v2_cart', '[]'));
      await openStockProduct(id);
      assert.equal(await page.locator('#product-stock').innerText(), 'ناموجود');
      assert.equal(await page.locator('#add-product-to-cart').isDisabled(), true);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), []);
    });

    await runStockScenario('S03 detail add respects existing quantity at stock ceiling', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174023';
      stockFixtures.set(id, 1);
      await setStockCart(id, 1);
      await openStockProduct(id);
      assert.equal(await page.locator('#add-product-to-cart').isDisabled(), false);
      await page.locator('#add-product-to-cart').click();
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), [{ id, quantity: 1 }]);
    });

    await runStockScenario('S04 periodic refresh clamps stock decrease from three to one', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174024';
      stockFixtures.set(id, 3);
      await openStockCart(id, 3);
      await page.locator('#cart-items .cart-item').waitFor();
      stockFixtures.set(id, 1);
      await page.waitForFunction(() => document.querySelector('#cart-items .cart-qty')?.textContent?.trim() === '۱', null, { timeout: 6500 });
      assert.equal(await page.locator('#cart-items .cart-qty').innerText(), '۱');
      assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')[0]?.quantity), 1);
      assert.equal(await page.locator('#cart-items [data-action="plus"]').isDisabled(), true);
    });

    await runStockScenario('S05 periodic refresh removes product after stock reaches zero', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174025';
      stockFixtures.set(id, 2);
      await openStockCart(id, 2);
      await page.locator('#cart-items .cart-item').waitFor();
      stockFixtures.set(id, 0);
      await page.waitForFunction(() => {
        const status = document.querySelector('#cart-status');
        return status && !status.hidden && status.textContent.includes('خالی');
      }, null, { timeout: 6500 });
      assert.equal(await page.locator('#cart-items .cart-item').count(), 0);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), []);
    });

    await runStockScenario('S06 periodic refresh unlocks increment after stock rises', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174026';
      stockFixtures.set(id, 1);
      await openStockCart(id, 1);
      await page.locator('#cart-items .cart-item').waitFor();
      assert.equal(await page.locator('#cart-items [data-action="plus"]').isDisabled(), true);
      stockFixtures.set(id, 4);
      await page.waitForFunction(() => {
        const button = document.querySelector('#cart-items [data-action="plus"]');
        return button && !button.disabled;
      }, null, { timeout: 6500 });
      assert.equal(await page.locator('#cart-items .cart-qty').innerText(), '۱', "server stock increase must not increase the customer's selected quantity");
      assert.equal(await page.locator('#cart-items [data-action="plus"]').isDisabled(), false);
    });

    await runStockScenario('S07 detail unknown stock is explicit and cannot be added', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174022';
      stockFixtures.set(id, null);
      await page.evaluate(() => localStorage.setItem('mahgold_v2_cart', '[]'));
      await openStockProduct(id);
      assert.equal(await page.locator('#product-stock').innerText(), 'موجودی نامشخص');
      assert.equal(await page.locator('#add-product-to-cart').isDisabled(), true);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), []);
    });

    await runStockScenario('S08-A unknown stock preserves cart selection and disables increment', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174022';
      stockFixtures.set(id, null);
      await openStockCart(id, 2);
      await page.waitForFunction(() => {
        const status = document.querySelector('#cart-status');
        return document.querySelector('#cart-items .cart-item') || (status && !status.hidden);
      });
      assert.equal(await page.locator('#cart-items .cart-item').count(), 1, "unknown stock must not delete the customer's cart row");
      assert.equal(await page.locator('#cart-items .cart-qty').innerText(), '۲');
      assert.equal(await page.locator('#cart-items [data-action="plus"]').isDisabled(), true);
      assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), [{ id, quantity: 2 }]);
    });

    await runStockScenario('S08-B storage event synchronizes stock clamp across tabs', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174027';
      stockFixtures.set(id, 3);
      await openStockCart(id, 3);
      await page.locator('#cart-items .cart-item').waitFor();
      const secondTab = await page.context().newPage();
      try {
        await secondTab.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
        stockFixtures.set(id, 1);
        await secondTab.evaluate(({ id }) => {
          const items = JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]');
          items[0].quantity = 2;
          localStorage.setItem('mahgold_v2_cart', JSON.stringify(items));
        }, { id });
        await page.waitForFunction(() => document.querySelector('#cart-items .cart-qty')?.textContent?.trim() === '۱', null, { timeout: 5000 });
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')[0]?.quantity), 1);
      } finally {
        await secondTab.close();
      }
    });

    // S09-A verifies the production 15-second periodic refresh.
    // S09-B below verifies a real headed-Chromium tab visibility transition under Xvfb.
    await runStockScenario('S09-A real 15-second refresh clamps stock and removes zero-stock product', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174028';
      const apiPath = '/api/products/' + id;
      stockFixtures.set(id, 3);
      await openStockCart(id, 3);
      await page.locator('#cart-items .cart-item').waitFor();

      const waitForProductResponses = async (minimum, timeoutMs = 6000) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if ((productApiResponses.get(apiPath) || 0) >= minimum) return;
          await page.waitForTimeout(100);
        }
        throw new Error('S09-A: initial product API responses did not settle');
      };

      // Wait for both initial load() and the existing one-second revalidation to finish.
      await waitForProductResponses(2);
      assert.equal(await page.locator('#cart-items .cart-qty').innerText(), '۳',
        'S09-A: initial cart quantity must be three');

      const beforeDecreaseRequests = apiCalls.filter(call => call === apiPath).length;
      const beforeDecreaseResponses = productApiResponses.get(apiPath) || 0;
      const decreaseResponsePromise = page.waitForResponse(response =>
        new URL(response.url()).pathname === apiPath && response.ok(),
      { timeout: 17000 });
      stockFixtures.set(id, 1);
      const decreaseResponse = await decreaseResponsePromise;
      const decreasePayload = await decreaseResponse.json();
      assert.equal(decreasePayload.product?.stock, 1,
        'S09-A: periodic refresh response did not contain the new stock of one');
      assert.ok(apiCalls.filter(call => call === apiPath).length > beforeDecreaseRequests,
        'S09-A: stock decrease did not cause a new product API request');
      assert.ok((productApiResponses.get(apiPath) || 0) > beforeDecreaseResponses,
        'S09-A: stock decrease response was not observed');
      await page.waitForFunction(() =>
        document.querySelector('#cart-items .cart-qty')?.textContent?.trim() === '۱',
      null, { timeout: 4000 });
      assert.equal(await page.evaluate(() =>
        JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')[0]?.quantity), 1,
      'S09-A: customer quantity was not clamped to the new stock');
      assert.equal(await page.locator('#cart-items [data-action="plus"]').isDisabled(), true,
        'S09-A: increment must be disabled at the new stock ceiling');

      const beforeZeroRequests = apiCalls.filter(call => call === apiPath).length;
      const beforeZeroResponses = productApiResponses.get(apiPath) || 0;
      const zeroResponsePromise = page.waitForResponse(response =>
        new URL(response.url()).pathname === apiPath && response.ok(),
      { timeout: 17000 });
      stockFixtures.set(id, 0);
      const zeroResponse = await zeroResponsePromise;
      const zeroPayload = await zeroResponse.json();
      assert.equal(zeroPayload.product?.stock, 0,
        'S09-A: periodic refresh response did not contain zero stock');
      assert.ok(apiCalls.filter(call => call === apiPath).length > beforeZeroRequests,
        'S09-A: zero stock did not cause a new product API request');
      assert.ok((productApiResponses.get(apiPath) || 0) > beforeZeroResponses,
        'S09-A: zero-stock response was not observed');
      await page.waitForFunction(() => {
        const status = document.querySelector('#cart-status');
        return status && !status.hidden && status.textContent.includes('خالی');
      }, null, { timeout: 4000 });
      assert.equal(await page.locator('#cart-items .cart-item').count(), 0,
        'S09-A: zero-stock product remained visible in the cart');
      assert.deepEqual(await page.evaluate(() =>
        JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')), [],
      'S09-A: zero-stock product remained in local cart storage');
    });


    await runStockScenario('S09-B headed Chromium window switch and cart focus return trigger a real focus refresh', async () => {
      const id = '123e4567-e89b-42d3-a456-426614174029';
      const apiPath = '/api/products/' + id;
      stockFixtures.set(id, 3);

      const headedUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mahgold-s09b-' + viewport.name + '-'));
      const headedContext = await chromium.launchPersistentContext(headedUserDataDir, {
        headless: false,
        viewport: { width: viewport.width, height: viewport.height },
        args: ['--disable-dev-shm-usage']
      });
      await headedContext.route('**/api/**', apiRouteHandler);
      const headedPage = headedContext.pages()[0] || await headedContext.newPage();
      headedPage.on('pageerror', error => pageErrors.push(error.stack || error.message));
      headedPage.on('response', response => {
        const responsePath = decodeURIComponent(new URL(response.url()).pathname);
        if (responsePath.startsWith('/api/products/')) {
          productApiResponses.set(responsePath, (productApiResponses.get(responsePath) || 0) + 1);
        }
      });

      try {
        const initialResponses = productApiResponses.get(apiPath) || 0;
        await headedPage.goto(origin + '/new-store/cart.html', { waitUntil: 'networkidle' });
        await headedPage.evaluate(({ id }) =>
          localStorage.setItem('mahgold_v2_cart', JSON.stringify([{ id, quantity: 3 }])), { id });
        await headedPage.reload({ waitUntil: 'networkidle' });
        await headedPage.locator('#cart-items .cart-item').waitFor();

        const waitForInitialResponses = async (minimum, timeoutMs = 6000) => {
          const deadline = Date.now() + timeoutMs;
          while (Date.now() < deadline) {
            if ((productApiResponses.get(apiPath) || 0) >= initialResponses + minimum) return;
            await headedPage.waitForTimeout(100);
          }
          throw new Error('S09-B: initial product API responses did not settle');
        };
        await waitForInitialResponses(2);
        assert.equal(await headedPage.locator('#cart-items .cart-qty').innerText(), '۳',
          'S09-B: initial cart quantity must be three');

        await headedPage.evaluate(() => {
          window.__s09VisibilityEvents = [];
          const snapshot = event => ({
            event,
            at: performance.now(),
            hasFocus: document.hasFocus(),
            hidden: document.hidden,
            visibilityState: document.visibilityState
          });
          for (const eventName of ['blur', 'focus', 'pageshow', 'pagehide', 'visibilitychange']) {
            window.addEventListener(eventName, () => window.__s09VisibilityEvents.push(snapshot(eventName)));
          }
          let previous = { hasFocus: document.hasFocus(), hidden: document.hidden };
          window.__s09VisibilityPoll = window.setInterval(() => {
            const current = { hasFocus: document.hasFocus(), hidden: document.hidden };
            if (current.hasFocus !== previous.hasFocus || current.hidden !== previous.hidden) {
              window.__s09VisibilityEvents.push(snapshot('state-change'));
            }
            previous = current;
          }, 50);
        });

        // Open a second real Chromium window via X11 keyboard input. Switching
        // between actual top-level windows exercises native blur/focus without DOM mocks.
        await headedPage.bringToFront();
        const activeWindow = spawnSync('xdotool', ['getactivewindow'], { encoding: 'utf8' });
        if (activeWindow.error || activeWindow.status !== 0 || !/^\d+\s*$/.test(activeWindow.stdout || '')) {
          throw new Error('S09-B could not identify the active Chromium X11 window: ' + (activeWindow.stderr || activeWindow.error?.message || activeWindow.stdout));
        }
        const browserWindowId = activeWindow.stdout.trim();
        const secondTabPromise = headedContext.waitForEvent('page', { timeout: 7000 });
        const openWindow = spawnSync('xdotool', ['key', '--clearmodifiers', 'ctrl+n'], { encoding: 'utf8' });
        if (openWindow.error || openWindow.status !== 0) {
          throw new Error('S09-B could not open a second real Chromium window with Ctrl+N: ' + (openWindow.stderr || openWindow.error?.message || openWindow.status));
        }
        const secondTab = await secondTabPromise;
        secondTab.on('pageerror', error => pageErrors.push(error.stack || error.message));
        await secondTab.goto(origin + '/new-store/', { waitUntil: 'networkidle' });
        const secondWindow = spawnSync('xdotool', ['getactivewindow'], { encoding: 'utf8' });
        if (secondWindow.error || secondWindow.status !== 0 || !/^\d+\s*$/.test(secondWindow.stdout || '')) {
          throw new Error('S09-B could not identify the second Chromium X11 window: ' + (secondWindow.stderr || secondWindow.error?.message || secondWindow.stdout));
        }
        const secondWindowId = secondWindow.stdout.trim();
        assert.notEqual(secondWindowId, browserWindowId,
          'S09-B: Ctrl+N did not create a distinct Chromium window');
        const activateSecondWindow = spawnSync('xdotool', ['windowactivate', '--sync', secondWindowId], { encoding: 'utf8' });
        if (activateSecondWindow.error || activateSecondWindow.status !== 0) {
          throw new Error('S09-B could not activate the second Chromium window: ' + (activateSecondWindow.stderr || activateSecondWindow.error?.message || activateSecondWindow.status));
        }
        const focusSecondWindow = spawnSync('xdotool', ['windowfocus', '--sync', secondWindowId], { encoding: 'utf8' });
        if (focusSecondWindow.error || focusSecondWindow.status !== 0) {
          throw new Error('S09-B could not transfer native X11 input focus to the second Chromium window: ' + (focusSecondWindow.stderr || focusSecondWindow.error?.message || focusSecondWindow.status));
        }
        await headedPage.waitForTimeout(1200);
        const backgroundState = await headedPage.evaluate(() => ({
          hasFocus: document.hasFocus(),
          hidden: document.hidden,
          visibilityState: document.visibilityState,
          events: window.__s09VisibilityEvents
        }));
        const activeAfterSwitch = spawnSync('xdotool', ['getactivewindow'], { encoding: 'utf8' });
        console.log(JSON.stringify({
          s09BWindowSwitchDiagnostics: {
            viewport: viewport.name,
            originalWindowId: browserWindowId,
            secondWindowId,
            activeWindowId: (activeAfterSwitch.stdout || '').trim(),
            x11InputFocusId: spawnSync('xdotool', ['getwindowfocus'], { encoding: 'utf8' }).stdout.trim(),
            backgroundState
          }
        }));
        assert.equal(backgroundState.hasFocus, false,
          'S09-B: activating the second Chromium window did not blur the original document');

        const requestsBeforeReturn = apiCalls.filter(call => call === apiPath).length;
        const responsesBeforeReturn = productApiResponses.get(apiPath) || 0;
        stockFixtures.set(id, 1);

        const refreshResponsePromise = headedPage.waitForResponse(response =>
          new URL(response.url()).pathname === apiPath && response.ok(),
        { timeout: 7000 });
        const restoreWindow = spawnSync('xdotool', ['windowactivate', '--sync', browserWindowId], { encoding: 'utf8' });
        if (restoreWindow.error || restoreWindow.status !== 0) {
          throw new Error('S09-B could not reactivate the original Chromium window through Openbox: ' + (restoreWindow.stderr || restoreWindow.error?.message || restoreWindow.status));
        }
        const restoreInputFocus = spawnSync('xdotool', ['windowfocus', '--sync', browserWindowId], { encoding: 'utf8' });
        if (restoreInputFocus.error || restoreInputFocus.status !== 0) {
          throw new Error('S09-B could not restore native X11 input focus to the original Chromium window: ' + (restoreInputFocus.stderr || restoreInputFocus.error?.message || restoreInputFocus.status));
        }
        await headedPage.waitForFunction(() => document.hasFocus() === true, null, {
          polling: 100,
          timeout: 7000
        });
        const foregroundState = await headedPage.evaluate(() => ({
          hasFocus: document.hasFocus(),
          hidden: document.hidden,
          visibilityState: document.visibilityState
        }));
        assert.equal(foregroundState.hasFocus, true,
          'S09-B: cart tab did not regain real document focus after Ctrl+Shift+Tab');

        const refreshResponse = await refreshResponsePromise;
        const refreshPayload = await refreshResponse.json();
        assert.equal(refreshPayload.product?.stock, 1,
          'S09-B: API response after tab return did not contain stock one');
        assert.ok(apiCalls.filter(call => call === apiPath).length > requestsBeforeReturn,
          'S09-B: returning to the cart tab did not issue a fresh product API request');
        assert.ok((productApiResponses.get(apiPath) || 0) > responsesBeforeReturn,
          'S09-B: fresh product API response was not observed');

        await headedPage.waitForFunction(() =>
          document.querySelector('#cart-items .cart-qty')?.textContent?.trim() === '۱',
        null, { timeout: 4000 });
        assert.equal(await headedPage.evaluate(() =>
          JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]')[0]?.quantity), 1,
        'S09-B: cart quantity was not clamped after returning to the tab');

        const visibilityEvents = await headedPage.evaluate(() => {
          clearInterval(window.__s09VisibilityPoll);
          return window.__s09VisibilityEvents;
        });
        assert.ok(visibilityEvents.some(item => item.event === 'blur'),
          'S09-B: no real blur event was recorded after switching to the second tab');
        assert.ok(visibilityEvents.some(item => item.event === 'focus'),
          'S09-B: no real focus event was recorded after returning to the cart tab');
        console.log(JSON.stringify({
          s09BVisibilityDiagnostics: {
            viewport: viewport.name,
            backgroundState,
            foregroundState,
            events: visibilityEvents
          }
        }));
      } finally {
        await headedContext.close();
        fs.rmSync(headedUserDataDir, { recursive: true, force: true });
      }
    });

    assert.deepEqual(pageErrors, [], `${viewport.name}: uncaught browser errors: ${pageErrors.join('; ')}`);
    console.log(JSON.stringify({
      viewport: viewport.name,
      result: stockScenarioResults.some(item => item.viewport === viewport.name && item.result === 'failed') ? 'failed' : 'passed',
      stockScenarios: stockScenarioResults.filter(item => item.viewport === viewport.name).map(({ scenario, result }) => ({ scenario, result })),
      products: 2,
      categories: 2,
      categoryFilter: 'passed',
      goldQuote: 'passed',
      skinSwitcher: 'passed',
      designConfigurator: 'passed',
      mobileMenu: viewport.name === 'mobile' ? 'passed' : 'not-applicable',
      pageErrors: pageErrors.length
    }));
    await page.close();
    await context.close();
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
const failedStockScenarios = stockScenarioResults.filter(item => item.result === 'failed');
if (failedStockScenarios.length) {
  console.error(JSON.stringify({ failedStockScenarios }, null, 2));
  assert.equal(failedStockScenarios.length, 0, 'stock coverage scenarios failed; see the per-viewport diagnostics above');
}
