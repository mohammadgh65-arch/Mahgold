'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const output = path.join(root, 'dist');
const requiredFiles = [
  'index.html',
  'site-content-bridge.js',
  'customer-auth-bridge.js',
  'grok_1797455465675.jpg',
  'mahgold-storefront-v103.css',
  'mahgold-product-detail-v104.css',
  'mahgold-cart-v105.css',
  'mahgold-customer-account-v106.css',
  'mahgold-category-rail-v107.css',
  'mahgold-special-focus-v108.css',
  'mahgold-mobile-trust-footer-v109.css',
  'mahgold-category-page-v110.css',
  'mahgold-category-page-v110.js',
  'mahgold-product-page-v111.css',
  'mahgold-product-page-v111.js',
  'mahgold-cart-page-v112.css',
  'mahgold-cart-page-v112.js',
  'mahgold-storefront-motion-v113.css',
  'mahgold-storefront-motion-v113.js',
  '_redirects'
];

for (const file of requiredFiles) {
  const source = path.join(root, file);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error('Required storefront asset is missing: ' + file);
  }
}

fs.rmSync(output, { recursive: true, force: true });
fs.mkdirSync(output, { recursive: true });
for (const file of requiredFiles) {
  fs.copyFileSync(path.join(root, file), path.join(output, file));
}

const categoryOutput = path.join(output, 'category');
fs.mkdirSync(categoryOutput, { recursive: true });
fs.copyFileSync(path.join(output, 'index.html'), path.join(categoryOutput, 'index.html'));

const productOutput = path.join(output, 'product');
fs.mkdirSync(productOutput, { recursive: true });
fs.copyFileSync(path.join(output, 'index.html'), path.join(productOutput, 'index.html'));

const cartOutput = path.join(output, 'cart');
fs.mkdirSync(cartOutput, { recursive: true });
fs.copyFileSync(path.join(output, 'index.html'), path.join(cartOutput, 'index.html'));

const cartHtml = fs.readFileSync(path.join(cartOutput, 'index.html'), 'utf8');
if (!cartHtml.includes('/mahgold-cart-page-v112.js') || !cartHtml.includes('/mahgold-cart-page-v112.css')) {
  throw new Error('Generated cart page is missing its navigation or visual assets.');
}

const productHtml = fs.readFileSync(path.join(productOutput, 'index.html'), 'utf8');
if (!productHtml.includes('/mahgold-product-page-v111.js') || !productHtml.includes('/mahgold-product-page-v111.css')) {
  throw new Error('Generated product page is missing its navigation or visual assets.');
}

const categoryHtml = fs.readFileSync(path.join(categoryOutput, 'index.html'), 'utf8');
if (!categoryHtml.includes('/mahgold-category-page-v110.js') ||
    !categoryHtml.includes('/mahgold-category-page-v110.css')) {
  throw new Error('Generated category page is missing its navigation or visual assets.');
}
const redirectRules = fs.readFileSync(path.join(output, '_redirects'), 'utf8');
if (!redirectRules.includes('/cart/* /cart/index.html 200')) {
  throw new Error('Cart route rewrite is missing from the Pages output.');
}
if (!redirectRules.includes('/product/* /product/index.html 200')) {
  throw new Error('Product route rewrite is missing from the Pages output.');
}
if (!redirectRules.includes('/category/* /category/index.html 200')) {
  throw new Error('Category route rewrite is missing from the Pages output.');
}

const newStoreOutput = path.join(output, 'new-store');
fs.mkdirSync(newStoreOutput, { recursive: true });
for (const file of ['index.html', 'storefront.css', 'design-system.css', 'storefront.js', 'storefront-theme.js', 'product.html', 'product-detail.js', 'cart.html', 'cart.js', 'shop.html', 'shop.css', 'shop.js', 'palette-lab.html', 'categories.html', 'atelier.html', 'contact.html', 'contact.js', 'atelier-content.js', 'navigation-content.js', 'standalone-menu.js']) {
  fs.copyFileSync(path.join(root, 'storefront-v2', file), path.join(newStoreOutput, file));
}
const paletteLabOutput = path.join(newStoreOutput, 'palette-lab.html');
if (!fs.existsSync(paletteLabOutput) || !fs.statSync(paletteLabOutput).isFile()) {
  throw new Error('Generated palette research page is missing from the Pages output.');
}
const shopOutput = path.join(newStoreOutput, 'shop');
fs.mkdirSync(shopOutput, { recursive: true });
fs.copyFileSync(path.join(newStoreOutput, 'shop.html'), path.join(shopOutput, 'index.html'));
for (const page of ['index.html', 'product.html', 'cart.html', 'shop.html']) {
  const html = fs.readFileSync(path.join(newStoreOutput, page), 'utf8');
  if (!html.includes('/new-store/design-system.css') || !html.includes('/new-store/storefront-theme.js')) {
    throw new Error('New-store page is missing shared design assets: ' + page);
  }
}
const shopHtml = fs.readFileSync(path.join(shopOutput, 'index.html'), 'utf8');
if (!shopHtml.includes('/new-store/shop.js') || !shopHtml.includes('/new-store/shop.css')) {
  throw new Error('Generated shop page is missing its API script or visual stylesheet.');
}
const newStoreLogoImage = 'grok_1797711581684.jpg';
const newStoreLogoSource = path.join(root, 'storefront-v2', newStoreLogoImage);
if (!fs.existsSync(newStoreLogoSource) || !fs.statSync(newStoreLogoSource).isFile()) {
  throw new Error('Required new-store logo image is missing: ' + newStoreLogoImage);
}
fs.copyFileSync(newStoreLogoSource, path.join(newStoreOutput, newStoreLogoImage));

const newStoreHeroImage = '1797776617566.jpg';
const newStoreHeroSource = path.join(root, 'storefront-v2', newStoreHeroImage);
if (!fs.existsSync(newStoreHeroSource) || !fs.statSync(newStoreHeroSource).isFile()) {
  throw new Error('Required new-store hero image is missing: ' + newStoreHeroImage);
}
fs.copyFileSync(newStoreHeroSource, path.join(newStoreOutput, newStoreHeroImage));

console.log('Mahgold storefront, direct category/product/cart routes, and isolated new-store home/shop/palette-lab pages copied to dist/.');
