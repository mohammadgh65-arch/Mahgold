import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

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

for (const name of ['index.html', 'storefront.css', 'storefront.js', 'product.html', 'product-detail.js', 'shop.js', 'shop.css']) {
  assert.ok(fs.existsSync(path.join(dist, name)), `dist/new-store is missing ${name}`);
}
assert.ok(fs.existsSync(path.join(dist, 'shop', 'index.html')), 'dist/new-store/shop/index.html was not generated');
const shopHtml = fs.readFileSync(path.join(dist, 'shop', 'index.html'), 'utf8');
assert.ok(shopHtml.includes('/new-store/shop.js') && shopHtml.includes('/new-store/shop.css'), 'generated shop page is missing its script or stylesheet');
const logoImageName = 'grok_1797711581684.jpg';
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
  const allowedRoot = pathname.startsWith('/new-store/') || pathname === '/new-store/' ? dist : path.join(root, 'dist');
  if (!file.startsWith(allowedRoot + path.sep) && file !== path.join(allowedRoot, 'index.html')) {
    res.writeHead(403).end('Forbidden');
    return;
  }
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html');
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
try {
  for (const viewport of [
    { name: 'desktop', width: 1440, height: 1000 },
    { name: 'mobile', width: 390, height: 844 }
  ]) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height } });
    const pageErrors = [];
    const apiCalls = [];
    const heroImageResponses = [];
    const logoImageResponses = [];
    page.on('response', response => {
      const responsePath = decodeURIComponent(new URL(response.url()).pathname);
      if (responsePath.endsWith(heroImageName)) heroImageResponses.push(response.status());
      if (responsePath.endsWith(logoImageName)) logoImageResponses.push(response.status());
    });
    page.on('pageerror', error => pageErrors.push(error.stack || error.message));
    await page.route('**/api/**', async route => {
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
          { id: '123e4567-e89b-42d3-a456-426614174000', name: 'انگشتر آزمایشی مه‌گلد', category: 'انگشتر', price_toman: 12500000, pricing_mode: 'manual', pricing_verified: true },
          { id: '123e4567-e89b-42d3-a456-426614174001', name: 'دستبند چرمی آزمایشی', category: 'دستبند چرمی', price_toman: 18500000, pricing_mode: 'auto', pricing_verified: false }
        ];
        const category = url.searchParams.get('category');
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, products: category ? products.filter(p => p.category === category) : products, has_more: false, next_cursor: null, limit: 8 })
        });
      }
      if (url.pathname.startsWith('/api/products/')) {
        const id = url.pathname.split('/').pop();
        return route.fulfill({
          status: 200, contentType: 'application/json',
          body: JSON.stringify({ ok: true, product: {
            id, name: 'انگشتر آزمایشی مه‌گلد', category: 'انگشتر',
            description: 'طراحی ظریف و ماندگار', image_url: '/new-store/grok_1797711581684.jpg',
            gallery_images: [{ url: '/new-store/grok_1797711581684.jpg' }],
            weight_grams: '2.100', karat: 18, price_toman: '12500000',
            pricing_mode: 'manual', pricing_status: 'manual', pricing_verified: true,
            stock: 3, attributes: {}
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
    });
    await page.route('**/media/**', route => route.fulfill({
      status: 200, contentType: 'image/jpeg', path: path.join(dist, heroImageName)
    }));
    await page.route('https://fonts.googleapis.com/**', route => route.abort());
    await page.route('https://fonts.gstatic.com/**', route => route.abort());
    await page.route('https://images.unsplash.com/**', route => route.abort());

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
    assert.ok((await page.locator('#product-grid').innerText()).includes('انگشتر آزمایشی مه‌گلد'), 'product fixture missing from collection');
    const autoPricedCard = page.locator('#product-grid .product-card').filter({ hasText:'دستبند چرمی آزمایشی' });
    assert.equal(await autoPricedCard.locator('.product-price').innerText(), 'استعلام قیمت', `${viewport.name}: unverified automatic price must not be displayed as a confirmed amount`);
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
    assert.ok(page.url().includes('product.html?id='), 'product detail URL is not addressable');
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
    await page.locator('#category-list [data-category="دستبند چرمی"]').click();
    await page.waitForFunction(() => document.querySelectorAll('#product-grid .product-card').length === 1);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => !document.querySelector('#header')?.classList.contains('scrolled'));
    console.log('THEME_SCRIPT_DEBUG ' + JSON.stringify(await page.evaluate(() => ({ themeType:typeof window.MahgoldTheme, computedBackground:getComputedStyle(document.querySelector('#header')).backgroundColor, computedImage:getComputedStyle(document.querySelector('#header')).backgroundImage, themeResources:performance.getEntriesByType('resource').map(entry => entry.name).filter(name => name.includes('storefront-theme.js')), headerStyle:document.querySelector('#header')?.getAttribute('style'), bodyClass:document.body.className }))));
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
        headerBackgroundColor: getComputedStyle(document.querySelector('#header')).backgroundColor,
        headerBackgroundImage: getComputedStyle(document.querySelector('#header')).backgroundImage,
        headerBackdropFilter: getComputedStyle(document.querySelector('#header')).backdropFilter || getComputedStyle(document.querySelector('#header')).webkitBackdropFilter,
        headerScrolled: document.querySelector('#header').classList.contains('scrolled'),
        bandHeight: band.getBoundingClientRect().height,
        bandWidth: band.getBoundingClientRect().width,
        bandCenterOffset: Math.abs((rect(inner).x + rect(inner).width / 2) - (window.innerWidth / 2)),
        bandVerticalCenterOffset: Math.abs((rect(band).y + rect(band).height / 2) - (rect(document.querySelector('.hero')).y + rect(document.querySelector('.hero')).height / 2)),
        eyebrowColor: getComputedStyle(eyebrow).color,
        mark: rect(mark),
        wordmark: rect(wordmark),
        sloganPresent: document.body.innerText.includes('طلایی که نور را نگه می‌دارد'),
        floatsVisible: [...document.querySelectorAll('.hero-float')].filter(el => getComputedStyle(el).display !== 'none').length
      };
    });
    const isTransparentHeader = color => color === 'rgba(0, 0, 0, 0)' || /,\s*0(?:\.0+)?\)$/.test(color);
    assert.ok(isTransparentHeader(defaultPaletteVisuals.headerBackgroundColor), `${viewport.name}: header must be fully transparent at page top`);
    assert.equal(defaultPaletteVisuals.headerBackgroundImage, 'none', `${viewport.name}: top header must not retain a palette gradient`);
    assert.equal(defaultPaletteVisuals.headerBackdropFilter, 'none', `${viewport.name}: top header must not retain a glass blur`);
    assert.equal(defaultPaletteVisuals.headerScrolled, false, `${viewport.name}: header must start in its transparent top state`);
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
    await page.evaluate(() => window.scrollTo({ top: 180, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('#header')?.classList.contains('scrolled'));
    const defaultScrolledColor = await page.locator('#header').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.ok(!isTransparentHeader(defaultScrolledColor), viewport.name + ': scrolled header must have a visible surface');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => !document.querySelector('#header')?.classList.contains('scrolled'));
    const defaultTopColor = await page.locator('#header').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.ok(isTransparentHeader(defaultTopColor), viewport.name + ': returning to top must restore transparency');

    await page.locator('.skin-dot[data-skin="rose"]').click();
    assert.ok(await page.locator('body').evaluate(el => el.classList.contains('skin-rose')), 'rose skin did not apply');
    assert.ok(await page.locator('.skin-dot[data-skin="rose"]').evaluate(el => el.classList.contains('active')), 'selected skin indicator did not update');
    const roseTopColor = await page.locator('#header').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.ok(isTransparentHeader(roseTopColor), viewport.name + ': rose palette header must also be transparent at page top');
    const rosePaletteVisuals = await page.evaluate(() => ({
      bandBackground: getComputedStyle(document.querySelector('.hero-band')).backgroundImage,
      eyebrowColor: getComputedStyle(document.querySelector('.hero-eyebrow')).color
    }));
    assert.notEqual(rosePaletteVisuals.bandBackground, defaultPaletteVisuals.bandBackground, 'hero band background did not respond to selected palette');
    assert.equal(rosePaletteVisuals.eyebrowColor, defaultPaletteVisuals.eyebrowColor, 'hero eyebrow gold must remain independent of palette selection');
    await page.evaluate(() => window.scrollTo({ top: 180, behavior: 'instant' }));
    await page.waitForFunction(() => document.querySelector('#header')?.classList.contains('scrolled'));
    const roseScrolledColor = await page.locator('#header').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.ok(!isTransparentHeader(roseScrolledColor), viewport.name + ': rose header must gain a surface after scrolling');
    assert.notEqual(roseScrolledColor, defaultScrolledColor, viewport.name + ': scrolled header surface must follow the selected palette');
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
    await page.waitForFunction(() => !document.querySelector('#header')?.classList.contains('scrolled'));
    const roseReturnedTopColor = await page.locator('#header').evaluate(el => getComputedStyle(el).backgroundColor);
    assert.ok(isTransparentHeader(roseReturnedTopColor), viewport.name + ': returning to top must remain transparent in rose palette');
    await page.locator('.skin-dot[data-skin="default"]').click();
    assert.ok(!(await page.locator('body').evaluate(el => el.classList.contains('skin-rose'))), 'default skin did not restore');

    await page.locator('.builder .option-btn[data-type="metal"]').nth(1).click();
    assert.ok((await page.locator('#builder-selection').innerText()).includes('طلای سفید'), 'design configurator selection did not update');
    assert.ok((await page.locator('#builder-selection').innerText()).includes('ساده'), 'design configurator lost other selected values');

    if (viewport.name === 'mobile') {
      // The header intentionally hides while scrolling down; return to the top
      // before testing its menu control so the test exercises the visible state.
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await page.waitForFunction(() => {
        const header = document.querySelector('#header');
        return window.scrollY < 10 && header && !header.classList.contains('hide');
      });
      const toggle = page.locator('#menu-toggle');
      assert.ok(await toggle.isVisible(), 'mobile menu button is not visible');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'mobile menu aria-expanded did not update');
      assert.ok(await page.locator('#editorial-menu').evaluate(el => el.classList.contains('is-open')), 'mobile fullscreen navigation did not open');
      assert.equal(await page.locator('#editorial-menu').getAttribute('aria-hidden'), 'false', 'mobile fullscreen navigation aria-hidden did not update');
      await page.locator('#editorial-menu a[href="#atelier"]').click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'mobile navigation did not close after link selection');
      assert.equal(await page.locator('#editorial-menu').getAttribute('aria-hidden'), 'true', 'mobile navigation did not become hidden after link selection');
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.ok(width <= viewport.width + 2, `mobile horizontal overflow: ${width}px > ${viewport.width}px`);
    } else {
      // The current editorial desktop design intentionally replaces inline navigation
      // with the same accessible fullscreen menu used on mobile.
      const toggle = page.locator('#menu-toggle');
      assert.ok(await toggle.isVisible(), 'desktop fullscreen-menu button is not visible');
      assert.equal(await page.locator('#main-nav').isVisible(), false, 'desktop inline navigation should remain replaced by the fullscreen menu');
      await toggle.click();
      assert.equal(await toggle.getAttribute('aria-expanded'), 'true', 'desktop menu aria-expanded did not update');
      assert.ok(await page.locator('#editorial-menu').evaluate(el => el.classList.contains('is-open')), 'desktop fullscreen navigation did not open');
      assert.equal(await page.locator('#editorial-menu').getAttribute('aria-hidden'), 'false', 'desktop fullscreen navigation aria-hidden did not update');
      await page.keyboard.press('Escape');
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false', 'desktop menu did not close on Escape');
      assert.equal(await page.locator('#editorial-menu').getAttribute('aria-hidden'), 'true', 'desktop fullscreen navigation did not become hidden');
    }

    assert.deepEqual(pageErrors, [], `${viewport.name}: uncaught browser errors: ${pageErrors.join('; ')}`);
    console.log(JSON.stringify({
      viewport: viewport.name,
      result: 'passed',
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
  }
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
