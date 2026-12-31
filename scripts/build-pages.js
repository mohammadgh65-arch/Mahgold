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

const adminOutput = path.join(output, 'admin');
fs.mkdirSync(adminOutput, { recursive: true });
const adminThemeSource = path.join(root, 'migration/api-v2/admin-store-theme.css');
if (!fs.existsSync(adminThemeSource) || !fs.statSync(adminThemeSource).isFile()) {
  throw new Error('Shared admin theme stylesheet is missing.');
}
fs.copyFileSync(adminThemeSource, path.join(adminOutput, 'store-theme.css'));

const newStoreOutput = path.join(output, 'new-store');
fs.mkdirSync(newStoreOutput, { recursive: true });
const newStoreFiles = [
  'index.html', 'storefront.css', 'storefront.js', 'design-system.css',
  'storefront-theme.js', 'skin-switcher.js', 'product.html', 'product-detail.js', 'cart.html',
  'cart.js', 'shop.css', 'shop.html', 'shop.js', 'categories.html', 'atelier.html', 'contact.html', 'contact.js', 'standalone-menu.js'
];
for (const file of newStoreFiles) {
  const source = path.join(root, 'storefront-v2', file);
  if (!fs.existsSync(source) || !fs.statSync(source).isFile()) {
    throw new Error('Required new-store asset is missing: ' + file);
  }
  fs.copyFileSync(source, path.join(newStoreOutput, file));
}

const newStoreImages = [
  { source: path.join(root, 'storefront-v2', 'grok_1797711581684.jpg'), name: 'grok_1797711581684.jpg' },
  { source: path.join(root, 'storefront-v2', '1797776617566.jpg'), name: '1797776617566.jpg' },
  { source: path.join(root, 'grok_1797455465675.jpg'), name: 'grok_1797455465675.jpg' }
];
for (const image of newStoreImages) {
  if (!fs.existsSync(image.source) || !fs.statSync(image.source).isFile()) {
    throw new Error('Required new-store image is missing: ' + image.source);
  }
  fs.copyFileSync(image.source, path.join(newStoreOutput, image.name));
}

const shopOutput = path.join(newStoreOutput, 'shop');
fs.mkdirSync(shopOutput, { recursive: true });
fs.copyFileSync(path.join(newStoreOutput, 'shop.html'), path.join(shopOutput, 'index.html'));

const newStoreHtml = fs.readFileSync(path.join(newStoreOutput, 'index.html'), 'utf8');
for (const asset of ['/new-store/design-system.css', '/new-store/storefront-theme.js', '/new-store/grok_1797711581684.jpg']) {
  if (!newStoreHtml.includes(asset)) throw new Error('New-store HTML is missing required reference: ' + asset);
}
if (!newStoreHtml.includes('/new-store/shop/')) throw new Error('New-store shop navigation is missing.');
for (const page of ['categories.html', 'atelier.html', 'contact.html']) {
  const html = fs.readFileSync(path.join(newStoreOutput, page), 'utf8');
  if (!html.includes('/new-store/design-system.css') || !html.includes('/new-store/storefront-theme.js')) {
    throw new Error('Standalone page is missing shared theme assets: ' + page);
  }
}
const contactHtml = fs.readFileSync(path.join(newStoreOutput, 'contact.html'), 'utf8');
if (!contactHtml.includes('/new-store/contact.js')) throw new Error('Contact page is missing its public site-content loader.');
const categoriesHtml = fs.readFileSync(path.join(newStoreOutput, 'categories.html'), 'utf8');
if (!categoriesHtml.includes('/new-store/shop.js') || !categoriesHtml.includes('/new-store/shop.css')) throw new Error('Categories page is missing its catalog assets.');
const generatedShopHtml = fs.readFileSync(path.join(shopOutput, 'index.html'), 'utf8');
if (!generatedShopHtml.includes('/new-store/shop.js') || !generatedShopHtml.includes('/new-store/shop.css')) {
  throw new Error('Generated shop route is missing its stylesheet or script references.');
}

console.log('Mahgold storefront, direct category/product/cart routes, and isolated new-store home copied to dist/.');
