'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const builtShopPath = path.join(__dirname, '../../dist/new-store/shop.js');
const shopSource = fs.readFileSync(builtShopPath, 'utf8');

function createElement(tagName) {
  return {
    tagName,
    children: [],
    dataset: {},
    attributes: {},
    listeners: {},
    hidden: false,
    textContent: '',
    innerHTML: '',
    className: '',
    href: '',
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    setAttribute(name, value) { this.attributes[name] = String(value); },
    querySelectorAll() { return []; }
  };
}

async function renderProductCard(product) {
  const ids = [
    'shop-status',
    'shop-products',
    'shop-categories',
    'shop-results-title',
    'shop-results-count',
    'shop-load-more',
    'shop-search'
  ];
  const elements = new Map(ids.map(id => [id, createElement(id)]));
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, createElement(id));
      return elements.get(id);
    },
    createElement,
    querySelectorAll() { return []; }
  };
  const context = {
    document,
    window: { addEventListener() {} },
    localStorage: { getItem() { return '[]'; } },
    fetch: async path => ({
      ok: true,
      async json() {
        return path.startsWith('/api/categories')
          ? { ok: true, categories: [] }
          : { ok: true, products: [product], next_cursor: null, has_more: false };
      }
    }),
    URL,
    URLSearchParams,
    Intl
  };

  vm.runInNewContext(shopSource, context, { filename: 'dist/new-store/shop.js' });
  await new Promise(resolve => setImmediate(resolve));

  const cards = elements.get('shop-products').children;
  assert.equal(cards.length, 1, 'the product should render as one listing card');
  return cards[0].innerHTML;
}

const cases = [
  {
    name: 'auto pricing shows a positive amount even when verification flag is false',
    product: { id: 'auto-positive', name: 'محصول خودکار', pricing_mode: 'auto', pricing_verified: false, price_toman: '57253994' },
    expected: new Intl.NumberFormat('fa-IR').format(57253994) + ' تومان'
  },
  {
    name: 'verified manual pricing shows a positive amount',
    product: { id: 'manual-verified', name: 'محصول دستی', pricing_mode: 'manual', pricing_verified: true, price_toman: '1200000' },
    expected: new Intl.NumberFormat('fa-IR').format(1200000) + ' تومان'
  },
  {
    name: 'unverified manual pricing remains a price inquiry',
    product: { id: 'manual-unverified', name: 'محصول دستی تأییدنشده', pricing_mode: 'manual', pricing_verified: false, price_toman: '1200000' },
    expected: 'استعلام قیمت'
  },
  {
    name: 'automatic pricing with zero amount remains a price inquiry',
    product: { id: 'auto-zero', name: 'بدون قیمت', pricing_mode: 'auto', price_toman: '0' },
    expected: 'استعلام قیمت'
  },
  {
    name: 'automatic pricing with nonnumeric amount remains a price inquiry',
    product: { id: 'auto-invalid', name: 'قیمت نامعتبر', pricing_mode: 'auto', price_toman: 'not-a-number' },
    expected: 'استعلام قیمت'
  },
  {
    name: 'unknown pricing mode remains a price inquiry',
    product: { id: 'unknown-mode', name: 'حالت ناشناخته', pricing_mode: 'other', pricing_verified: true, price_toman: '1200000' },
    expected: 'استعلام قیمت'
  },
  {
    name: 'automatic pricing without an amount remains a price inquiry',
    product: { id: 'auto-missing', name: 'بدون مبلغ', pricing_mode: 'auto', price_toman: null },
    expected: 'استعلام قیمت'
  },
  {
    name: 'manual pricing without verification remains a price inquiry',
    product: { id: 'manual-missing-verification', name: 'بدون تأیید', pricing_mode: 'manual', price_toman: '1200000' },
    expected: 'استعلام قیمت'
  }
];

for (const item of cases) {
  test(item.name, async () => {
    const cardHtml = await renderProductCard(item.product);
    assert.ok(
      cardHtml.includes(item.expected),
      'expected product card HTML to include: ' + item.expected
    );
  });
}
