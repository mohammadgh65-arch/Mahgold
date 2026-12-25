const { chromium } = require('playwright');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const CART_STORE = path.resolve(process.env.CART_STORE_PATH || 'storefront-v2/cart-store.js');
const SOURCE = fs.readFileSync(CART_STORE, 'utf8');
const PRODUCT_ID = '123e4567-e89b-42d3-a456-426614174000';
const ROUNDS = Number(process.env.ROUNDS || 100);

let browser;
const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
  res.end('<!doctype html><html><head><meta charset="utf-8"></head><body>cart coordination fixture</body></html>');
});

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  await context.addInitScript(() => {
    try { Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }); } catch {}
  });
  const a = await context.newPage();
  const b = await context.newPage();
  const url = `http://127.0.0.1:${address.port}/fixture`;
  await Promise.all([a.goto(url), b.goto(url)]);
  await Promise.all([a.addScriptTag({ content: SOURCE }), b.addScriptTag({ content: SOURCE })]);
  const capabilities = await a.evaluate(() => ({
    webLocksDisabled: !navigator.locks,
    indexedDBAvailable: !!(window.indexedDB && typeof window.indexedDB.open === 'function')
  }));
  assert.deepEqual(capabilities, { webLocksDisabled: true, indexedDBAvailable: true });

  const reset = async items => {
    await a.evaluate(({ key, items }) => localStorage.setItem(key, JSON.stringify(items)), { key: 'mahgold_v2_cart', items });
  };
  const read = () => a.evaluate(() => JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]'));
  const invoke = (page, action) => page.evaluate(async ({ id, action }) => {
    await window.MahgoldCartStore.update(items => {
      const current = items.find(item => item.id === id);
      if (action === 'add' || action === 'plus') {
        if (current) current.quantity += 1;
        else items.push({ id, quantity: 1 });
      } else if (action === 'minus') {
        if (current) current.quantity = Math.max(1, current.quantity - 1);
      } else if (action === 'remove') {
        return items.filter(item => item.id !== id);
      }
      return items;
    });
  }, { id: PRODUCT_ID, action });

  const outcomes = {
    ADD: { rounds: ROUNDS, failures: 0, samples: [] },
    PLUS_MINUS: { rounds: ROUNDS, failures: 0, samples: [] },
    REMOVE_ADD: { rounds: ROUNDS, failures: 0, samples: [] }
  };

  for (let i = 0; i < ROUNDS; i++) {
    await reset([]);
    await Promise.all([invoke(a, 'add'), invoke(b, 'add')]);
    let items = await read();
    let qty = items.find(x => x.id === PRODUCT_ID)?.quantity ?? 0;
    if (qty !== 2) {
      outcomes.ADD.failures++;
      if (outcomes.ADD.samples.length < 5) outcomes.ADD.samples.push({ round: i + 1, expected: 2, actual: qty, items });
    }

    await reset([{ id: PRODUCT_ID, quantity: 2 }]);
    await Promise.all([invoke(a, 'plus'), invoke(b, 'minus')]);
    items = await read();
    qty = items.find(x => x.id === PRODUCT_ID)?.quantity ?? 0;
    if (qty !== 2) {
      outcomes.PLUS_MINUS.failures++;
      if (outcomes.PLUS_MINUS.samples.length < 5) outcomes.PLUS_MINUS.samples.push({ round: i + 1, expected: 2, actual: qty, items });
    }

    await reset([{ id: PRODUCT_ID, quantity: 1 }]);
    await Promise.all([invoke(a, 'remove'), invoke(b, 'add')]);
    items = await read();
    qty = items.find(x => x.id === PRODUCT_ID)?.quantity ?? 0;
    if (qty !== 0 && qty !== 1) {
      outcomes.REMOVE_ADD.failures++;
      if (outcomes.REMOVE_ADD.samples.length < 5) outcomes.REMOVE_ADD.samples.push({ round: i + 1, expected: [0, 1], actual: qty, items });
    }
  }

  // IndexedDB may be unavailable while native Web Locks still safely coordinates writes.
  const locksOnlyContext = await browser.newContext();
  await locksOnlyContext.addInitScript(() => {
    try { Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open() { throw new Error('coordination_unavailable'); } } }); } catch {}
  });
  const locksOnlyPage = await locksOnlyContext.newPage();
  await locksOnlyPage.goto(url);
  await locksOnlyPage.addScriptTag({ content: SOURCE });
  const locksOnly = await locksOnlyPage.evaluate(async id => {
    localStorage.setItem('mahgold_v2_cart', JSON.stringify([{ id, quantity: 4 }]));
    const webLocksAvailable = !!(navigator.locks && typeof navigator.locks.request === 'function');
    let rejected = false;
    let message = '';
    try {
      await window.MahgoldCartStore.update(items => {
        const item = items.find(row => row.id === id);
        if (item) item.quantity += 1;
        return items;
      });
    } catch (error) {
      rejected = true;
      message = error && error.message || String(error);
    }
    return { webLocksAvailable, rejected, message, after: JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]') };
  }, PRODUCT_ID);
  assert.equal(locksOnly.webLocksAvailable, true, 'Web Locks must be available in the localhost Chromium context');
  assert.equal(locksOnly.rejected, false, 'Web Locks must continue to work when IndexedDB is unavailable');
  assert.equal(locksOnly.after.find(item => item.id === PRODUCT_ID)?.quantity, 5);
  await locksOnlyContext.close();

  // With both coordination mechanisms unavailable, the update must reject and leave storage untouched.
  const noIdbContext = await browser.newContext();
  await noIdbContext.addInitScript(() => {
    try { Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined }); } catch {}
    try { Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open() { throw new Error('coordination_unavailable'); } } }); } catch {}
  });
  const noIdbPage = await noIdbContext.newPage();
  await noIdbPage.goto(url);
  await noIdbPage.addScriptTag({ content: SOURCE });
  const noIdb = await noIdbPage.evaluate(async id => {
    const before = [{ id, quantity: 4 }];
    localStorage.setItem('mahgold_v2_cart', JSON.stringify(before));
    let rejected = false;
    let message = '';
    try {
      await window.MahgoldCartStore.update(items => {
        const item = items.find(row => row.id === id);
        if (item) item.quantity += 1;
        return items;
      });
    } catch (error) {
      rejected = true;
      message = error && error.message || String(error);
    }
    return { rejected, message, before, after: JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]') };
  }, PRODUCT_ID);
  assert.equal(noIdb.rejected, true, 'Update must reject when Web Locks and IndexedDB are both unavailable');
  assert.match(noIdb.message, /coordination_unavailable/);
  assert.deepEqual(noIdb.after, noIdb.before, 'Fail-closed update must not mutate localStorage');

  await noIdbContext.close();
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  const result = {
    runtime: process.version,
    browser: 'Chromium headless',
    pages: 2,
    coordinationPath: 'IndexedDB readwrite transaction; Web Locks deliberately disabled',
    rounds: ROUNDS,
    outcomes,
    indexedDBUnavailableWithWebLocks: { ...locksOnly, result: !locksOnly.rejected && locksOnly.after.find(item => item.id === PRODUCT_ID)?.quantity === 5 ? 'PASS' : 'FAIL' },
    noCoordinationAvailable: { webLocks: false, indexedDBOpen: 'throws coordination_unavailable', ...noIdb, result: noIdb.rejected && JSON.stringify(noIdb.after) === JSON.stringify(noIdb.before) ? 'PASS' : 'FAIL' }
  };
  console.log(JSON.stringify(result, null, 2));
  const failures = Object.values(outcomes).reduce((sum, item) => sum + item.failures, 0);
  if (failures) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
  try { browser?.close().catch(() => {}); } catch {}
  try { server.close(); } catch {}
});
