'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const cartSourcePath = path.join(__dirname, '../../dist/new-store/cart.js');
const cartSource = fs.readFileSync(cartSourcePath, 'utf8');
const productId = '123e4567-e89b-42d3-a456-426614174000';

function createElement(id) {
  return {
    id,
    children: [],
    hidden: false,
    textContent: '',
    innerHTML: '',
    className: '',
    listeners: {},
    replaceChildren(...children) { this.children = children; },
    append(...children) { this.children.push(...children); },
    addEventListener(name, callback) { this.listeners[name] = callback; },
    querySelectorAll() { return []; }
  };
}

async function renderCart(product, quantity = 1) {
  const elements = new Map([
    'cart-status',
    'cart-layout',
    'cart-items',
    'cart-total'
  ].map(id => [id, createElement(id)]));
  const document = {
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, createElement(id));
      return elements.get(id);
    },
    createElement,
    querySelectorAll() { return []; }
  };
  const storage = new Map([[
    'mahgold_v2_cart',
    JSON.stringify([{ id: productId, quantity }])
  ]]);
  const context = {
    document,
    window: { addEventListener() {} },
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, String(value)); }
    },
    fetch: async () => ({
      status: 200,
      ok: true,
      async json() { return { ok: true, product }; }
    }),
    Intl,
    URL,
    URLSearchParams
  };

  vm.runInNewContext(cartSource, context, { filename: 'dist/new-store/cart.js' });
  await new Promise(resolve => setImmediate(resolve));
  return {
    cardHtml: elements.get('cart-items').children[0]?.innerHTML || '',
    total: elements.get('cart-total').textContent,
    status: elements.get('cart-status').textContent,
    itemCount: elements.get('cart-items').children.length
  };
}

test('automatic pricing displays the current positive price in cart without inquiry', async () => {
  const result = await renderCart({
    id: productId,
    name: 'محصول با قیمت خودکار',
    stock: 5,
    pricing_mode: 'auto',
    pricing_verified: false,
    price_toman: '57253994'
  }, 2);
  const unit = new Intl.NumberFormat('fa-IR').format(57253994) + ' تومان';
  const total = new Intl.NumberFormat('fa-IR').format(114507988) + ' تومان';
  assert.ok(result.cardHtml.includes(unit));
  assert.ok(result.cardHtml.includes(total));
  assert.ok(!result.cardHtml.includes('استعلام'));
  assert.equal(result.total, total);
  assert.equal(result.itemCount, 1);
});

test('verified manual pricing continues to display in cart', async () => {
  const result = await renderCart({
    id: productId,
    name: 'محصول با قیمت دستی',
    stock: 5,
    pricing_mode: 'manual',
    pricing_verified: true,
    price_toman: '1200000'
  });
  assert.ok(result.cardHtml.includes(new Intl.NumberFormat('fa-IR').format(1200000) + ' تومان'));
  assert.ok(!result.cardHtml.includes('استعلام'));
});

test('unverified manual pricing remains an inquiry', async () => {
  const result = await renderCart({
    id: productId,
    name: 'محصول دستی تأییدنشده',
    stock: 5,
    pricing_mode: 'manual',
    pricing_verified: false,
    price_toman: '1200000'
  });
  assert.ok(result.cardHtml.includes('نیازمند استعلام قیمت'));
  assert.ok(result.cardHtml.includes('استعلام'));
});

test('automatic pricing without a positive amount remains an inquiry', async () => {
  const result = await renderCart({
    id: productId,
    name: 'محصول بدون مبلغ معتبر',
    stock: 5,
    pricing_mode: 'auto',
    price_toman: '0'
  });
  assert.ok(result.cardHtml.includes('نیازمند استعلام قیمت'));
});
