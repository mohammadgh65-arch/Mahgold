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
const urlFor = address => `http://127.0.0.1:${address.port}/fixture`;

async function runRaceSuite(address, disableLocks, label) {
  const context = await browser.newContext();
  if (disableLocks) {
    await context.addInitScript(() => {
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    });
  }
  const a = await context.newPage();
  const b = await context.newPage();
  const url = urlFor(address);
  await Promise.all([a.goto(url), b.goto(url)]);
  await Promise.all([a.addScriptTag({ content: SOURCE }), b.addScriptTag({ content: SOURCE })]);
  const capabilities = await a.evaluate(() => ({
    webLocks: !!(navigator.locks && typeof navigator.locks.request === 'function'),
    indexedDB: !!(window.indexedDB && typeof window.indexedDB.open === 'function')
  }));
  assert.equal(capabilities.indexedDB, true, label + ': IndexedDB must be available');
  assert.equal(capabilities.webLocks, !disableLocks, label + ': unexpected Web Locks capability');
  await a.evaluate(() => window.MahgoldCartStore.ready);
  await b.evaluate(() => window.MahgoldCartStore.ready);

  const reset = async items => a.evaluate(async ({ key, items }) => {
    localStorage.setItem(key, JSON.stringify(items));
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('mahgold_cart_coordination', 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains('locks')) request.result.createObjectStore('locks');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('locks', 'readwrite');
      tx.objectStore('locks').put({ revision: 0, items }, key);
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error || new Error('test_cart_reset_aborted'));
    });
    db.close();
  }, { key: 'mahgold_v2_cart', items });
  const read = () => a.evaluate(async () => {
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readonly');
      const request = tx.objectStore('locks').get('mahgold_v2_cart');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return record.items;
  });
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
  await context.close();
  return { path: disableLocks ? 'IndexedDB readwrite transaction' : 'Web Locks API', capabilities, outcomes };
}

(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  browser = await chromium.launch({ headless: true });

  // Exercise all three race scenarios independently on both coordination mechanisms.
  const indexedDbRaces = await runRaceSuite(address, true, 'IndexedDB race suite');
  const webLocksRaces = await runRaceSuite(address, false, 'Web Locks race suite');

  // Force an IndexedDB abort after the lock-counter put request is queued.
  // The cart must not be published and no change event may escape before commit.
  const abortContext = await browser.newContext();
  await abortContext.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    const originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = originalPut.apply(this, args);
      if (this.name === 'locks' && args[1] === 'mahgold_v2_cart' && window.__abortCartWrite === true) {
        this.transaction.abort();
      }
      return request;
    };
  });
  const abortPage = await abortContext.newPage();
  await abortPage.goto(urlFor(address));
  await abortPage.addScriptTag({ content: SOURCE });
  const abortResult = await abortPage.evaluate(async id => {
    await window.MahgoldCartStore.ready;
    const before = [{ id, quantity: 4 }];
    localStorage.setItem('mahgold_v2_cart', JSON.stringify(before));
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readwrite');
      tx.objectStore('locks').put({schemaVersion:2,revision:0,items:before},'mahgold_v2_cart');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    window.__abortCartWrite = true;
    let changeEvents = 0;
    window.addEventListener('mahgold:cart-change', () => { changeEvents++; });
    let rejected = false;
    let message = '';
    try {
      await window.MahgoldCartStore.update(items => {
        const item = items.find(row => row.id === id);
        item.quantity += 1;
        return items;
      });
    } catch (error) {
      rejected = true;
      message = error && error.message || String(error);
    }
    return {
      rejected,
      message,
      before,
      after: JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]'),
      changeEvents
    };
  }, PRODUCT_ID);
  assert.equal(abortResult.rejected, true, 'Aborted IndexedDB transaction must reject');
  assert.deepEqual(abortResult.after, abortResult.before, 'Aborted transaction must not publish cart data');
  assert.equal(abortResult.changeEvents, 0, 'Aborted transaction must not dispatch cart-change');
  await abortContext.close();

  // Web Locks cannot replace IndexedDB: both modes require the same
  // canonical transaction store and therefore fail closed without it.
  const locksOnlyContext = await browser.newContext();
  await locksOnlyContext.addInitScript(() => {
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open() { throw new Error('coordination_unavailable'); } } });
  });
  const locksOnlyPage = await locksOnlyContext.newPage();
  await locksOnlyPage.goto(urlFor(address));
  await locksOnlyPage.addScriptTag({ content: SOURCE });
  const locksOnly = await locksOnlyPage.evaluate(async id => {
    localStorage.setItem('mahgold_v2_cart', JSON.stringify([{ id, quantity: 4 }]));
    const webLocksAvailable = !!(navigator.locks && typeof navigator.locks.request === 'function');
    let rejected = false;
    let message = '';
    try {
      await window.MahgoldCartStore.update(items => {
        const item = items.find(row => row.id === id);
        item.quantity += 1;
        return items;
      });
    } catch (error) {
      rejected = true;
      message = error && error.message || String(error);
    }
    return { webLocksAvailable, rejected, message, after: JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]') };
  }, PRODUCT_ID);
  assert.equal(locksOnly.webLocksAvailable, true);
  assert.equal(locksOnly.rejected, true);
  assert.match(locksOnly.message, /coordination_unavailable/);
  assert.deepEqual(locksOnly.after, [{ id: PRODUCT_ID, quantity: 4 }]);
  await locksOnlyContext.close();

  // Switch coordination capability in one live page. Both writes must use
  // the same IndexedDB record and preserve a monotonically increasing revision.
  const switchContext = await browser.newContext();
  const switchPage = await switchContext.newPage();
  await switchPage.goto(urlFor(address));
  await switchPage.addScriptTag({ content: SOURCE });
  const switchResult = await switchPage.evaluate(async id => {
    await window.MahgoldCartStore.ready;
    await window.MahgoldCartStore.update(items => [...items, { id, quantity: 1 }]);
    const afterWebLocks = window.MahgoldCartStore.read();
    Object.defineProperty(navigator, 'locks', { configurable:true, value:undefined });
    await window.MahgoldCartStore.update(items => {
      const item = items.find(row => row.id === id);
      item.quantity += 1;
      return items;
    });
    const afterFallback = window.MahgoldCartStore.read();
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readonly');
      const request = tx.objectStore('locks').get('mahgold_v2_cart');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return {afterWebLocks,afterFallback,record};
  }, PRODUCT_ID);
  assert.equal(switchResult.afterWebLocks.find(item => item.id === PRODUCT_ID)?.quantity,1);
  assert.equal(switchResult.afterFallback.find(item => item.id === PRODUCT_ID)?.quantity,2);
  assert.equal(switchResult.record.schemaVersion,2);
  assert.equal(switchResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity,2);
  assert.ok(switchResult.record.revision >= 2);
  await switchContext.close();

  // Mixed-capability tabs concurrently share the same IndexedDB transaction
  // even though only one tab has Web Locks available.
  const mixedContext = await browser.newContext();
  const mixedA = await mixedContext.newPage();
  const mixedB = await mixedContext.newPage();
  await mixedB.addInitScript(() => {
    Object.defineProperty(navigator,'locks',{configurable:true,value:undefined});
  });
  await Promise.all([mixedA.goto(urlFor(address)),mixedB.goto(urlFor(address))]);
  await Promise.all([
    mixedA.addScriptTag({content:SOURCE}),
    mixedB.addScriptTag({content:SOURCE})
  ]);
  const mixedCapabilities = await Promise.all([
    mixedA.evaluate(() => !!(navigator.locks && typeof navigator.locks.request === 'function')),
    mixedB.evaluate(() => !!(navigator.locks && typeof navigator.locks.request === 'function'))
  ]);
  assert.deepEqual(mixedCapabilities,[true,false]);
  await Promise.all([
    mixedA.evaluate(() => window.MahgoldCartStore.ready),
    mixedB.evaluate(() => window.MahgoldCartStore.ready)
  ]);
  let mixedRecord;
  for (let round=0; round<50; round++) {
    await mixedA.evaluate(async () => {
      localStorage.setItem('mahgold_v2_cart','[]');
      const db = await new Promise((resolve,reject) => {
        const request = indexedDB.open('mahgold_cart_coordination',1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise((resolve,reject) => {
        const tx = db.transaction('locks','readwrite');
        tx.objectStore('locks').put({schemaVersion:2,revision:0,items:[]},'mahgold_v2_cart');
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    });
    await Promise.all([
      mixedA.evaluate(async id => window.MahgoldCartStore.update(items => { const item=items.find(row=>row.id===id); if(item) item.quantity+=1; else items.push({id,quantity:1}); return items; }),PRODUCT_ID),
      mixedB.evaluate(async id => window.MahgoldCartStore.update(items => { const item=items.find(row=>row.id===id); if(item) item.quantity+=1; else items.push({id,quantity:1}); return items; }),PRODUCT_ID)
    ]);
    mixedRecord = await mixedA.evaluate(async () => {
      const db = await new Promise((resolve,reject) => {
        const request = indexedDB.open('mahgold_cart_coordination',1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const value = await new Promise((resolve,reject) => {
        const tx = db.transaction('locks','readonly');
        const request = tx.objectStore('locks').get('mahgold_v2_cart');
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return value;
    });
    assert.equal(mixedRecord.items.find(item => item.id === PRODUCT_ID)?.quantity,2);
  }
  await mixedA.waitForFunction(id => window.MahgoldCartStore.read().find(item => item.id === id)?.quantity === 2,PRODUCT_ID);
  await mixedContext.close();

  // Legacy migration: valid localStorage (including an empty array) wins over
  // an older unversioned IndexedDB record, which is retained as a backup.
  const migrationContext = await browser.newContext();
  const migrationPage = await migrationContext.newPage();
  await migrationPage.goto(urlFor(address));
  await migrationPage.evaluate(async id => {
    localStorage.setItem('mahgold_v2_cart',JSON.stringify([{id,quantity:7}]));
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onupgradeneeded = () => request.result.createObjectStore('locks');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readwrite');
      tx.objectStore('locks').put({revision:3,items:[{id,quantity:2}]},'mahgold_v2_cart');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, PRODUCT_ID);
  await migrationPage.addScriptTag({ content: SOURCE });
  const migrated = await migrationPage.evaluate(async () => {
    await window.MahgoldCartStore.ready;
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const values = await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readonly');
      const store = tx.objectStore('locks');
      const primary = store.get('mahgold_v2_cart');
      const backup = store.get('mahgold_v2_cart:legacy-backup');
      const result = {};
      primary.onsuccess = () => { result.primary = primary.result; };
      backup.onsuccess = () => { result.backup = backup.result; };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error);
    });
    db.close();
    return {items:window.MahgoldCartStore.read(),values};
  });
  assert.equal(migrated.items.find(item => item.id === PRODUCT_ID)?.quantity,7);
  assert.equal(migrated.values.primary.schemaVersion,2);
  assert.equal(migrated.values.backup.items.find(item => item.id === PRODUCT_ID)?.quantity,2);
  await migrationContext.close();

  // localStorage is a best-effort mirror: its failure after IndexedDB commit
  // must not reject the operation or hide the committed in-memory snapshot.
  const mirrorContext = await browser.newContext();
  const mirrorPage = await mirrorContext.newPage();
  await mirrorPage.goto(urlFor(address));
  await mirrorPage.addScriptTag({content:SOURCE});
  const mirrorResult = await mirrorPage.evaluate(async id => {
    await window.MahgoldCartStore.ready;
    let events = 0;
    window.addEventListener('mahgold:cart-change',() => { events++; });
    const originalSetItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key === 'mahgold_v2_cart') throw new DOMException('storage blocked','QuotaExceededError');
      return originalSetItem.call(this,key,value);
    };
    let rejected = false;
    let error = '';
    try {
      await window.MahgoldCartStore.update(() => [{id,quantity:3}]);
    } catch (reason) {
      rejected = true;
      error = reason && reason.message || String(reason);
    } finally {
      Storage.prototype.setItem = originalSetItem;
    }
    const db = await new Promise((resolve,reject) => {
      const request = indexedDB.open('mahgold_cart_coordination',1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const record = await new Promise((resolve,reject) => {
      const tx = db.transaction('locks','readonly');
      const request = tx.objectStore('locks').get('mahgold_v2_cart');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return {rejected,error,events,read:window.MahgoldCartStore.read(),record};
  },PRODUCT_ID);
  assert.equal(mirrorResult.rejected,false);
  assert.equal(mirrorResult.events,1);
  assert.equal(mirrorResult.read.find(item => item.id === PRODUCT_ID)?.quantity,3);
  assert.equal(mirrorResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity,3);
  await mirrorContext.close();

  // A new page must hydrate read() from canonical IndexedDB after reload.
  const reloadContext = await browser.newContext();
  const reloadPageA = await reloadContext.newPage();
  await reloadPageA.goto(urlFor(address));
  await reloadPageA.addScriptTag({ content: SOURCE });
  await reloadPageA.evaluate(async id => {
    await window.MahgoldCartStore.ready;
    await window.MahgoldCartStore.update(() => [{id,quantity:6}]);
  }, PRODUCT_ID);
  const reloadPageB = await reloadContext.newPage();
  await reloadPageB.goto(urlFor(address));
  await reloadPageB.addScriptTag({ content: SOURCE });
  const reloadedItems = await reloadPageB.evaluate(async () => {
    await window.MahgoldCartStore.ready;
    return window.MahgoldCartStore.read();
  });
  assert.equal(reloadedItems.find(item => item.id === PRODUCT_ID)?.quantity,6);
  await reloadContext.close();

  // With both coordination mechanisms unavailable, the update must fail closed.
  const noCoordinationContext = await browser.newContext();
  await noCoordinationContext.addInitScript(() => {
    Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    Object.defineProperty(window, 'indexedDB', { configurable: true, value: { open() { throw new Error('coordination_unavailable'); } } });
  });
  const noCoordinationPage = await noCoordinationContext.newPage();
  await noCoordinationPage.goto(urlFor(address));
  await noCoordinationPage.addScriptTag({ content: SOURCE });
  const noCoordination = await noCoordinationPage.evaluate(async id => {
    const before = [{ id, quantity: 4 }];
    localStorage.setItem('mahgold_v2_cart', JSON.stringify(before));
    let rejected = false;
    let message = '';
    try {
      await window.MahgoldCartStore.update(items => {
        const item = items.find(row => row.id === id);
        item.quantity += 1;
        return items;
      });
    } catch (error) {
      rejected = true;
      message = error && error.message || String(error);
    }
    return { rejected, message, before, after: JSON.parse(localStorage.getItem('mahgold_v2_cart') || '[]') };
  }, PRODUCT_ID);
  assert.equal(noCoordination.rejected, true);
  assert.match(noCoordination.message, /coordination_unavailable/);
  assert.deepEqual(noCoordination.after, noCoordination.before);
  await noCoordinationContext.close();

  await browser.close();
  await new Promise(resolve => server.close(resolve));
  const result = {
    runtime: process.version,
    browser: 'Chromium headless',
    pages: 2,
    roundsPerScenarioPerCoordinator: ROUNDS,
    indexedDbRaces,
    webLocksRaces,
    abortAfterPutBeforeCommit: { ...abortResult, result: abortResult.rejected && JSON.stringify(abortResult.after) === JSON.stringify(abortResult.before) && abortResult.changeEvents === 0 ? 'PASS' : 'FAIL' },
    webLocksToIndexedDbPathSwitch: { ...switchResult, result: switchResult.record.schemaVersion === 2 && switchResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 ? 'PASS' : 'FAIL' },
    mixedCapabilityTabs: { rounds:50, capabilities:mixedCapabilities, finalRecord:mixedRecord, result:mixedRecord.schemaVersion === 2 && mixedRecord.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 ? 'PASS' : 'FAIL' },
    legacyDataMigration: { ...migrated, result: migrated.values.primary.schemaVersion === 2 && migrated.items.find(item => item.id === PRODUCT_ID)?.quantity === 7 && migrated.values.backup.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 ? 'PASS' : 'FAIL' },
    localStorageMirrorFailureAfterCommit: { rejected:mirrorResult.rejected, events:mirrorResult.events, items:mirrorResult.read, result: !mirrorResult.rejected && mirrorResult.events === 1 && mirrorResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity === 3 ? 'PASS' : 'FAIL' },
    reloadFromCanonicalIndexedDb: { items:reloadedItems, result: reloadedItems.find(item => item.id === PRODUCT_ID)?.quantity === 6 ? 'PASS' : 'FAIL' },
    indexedDBUnavailableWithWebLocks: { ...locksOnly, result: locksOnly.rejected && JSON.stringify(locksOnly.after) === JSON.stringify([{ id: PRODUCT_ID, quantity: 4 }]) ? 'PASS' : 'FAIL' },
    bothCoordinationMechanismsUnavailable: { ...noCoordination, result: noCoordination.rejected && JSON.stringify(noCoordination.after) === JSON.stringify(noCoordination.before) ? 'PASS' : 'FAIL' }
  };
  console.log(JSON.stringify(result, null, 2));
  const raceFailures = [indexedDbRaces, webLocksRaces].reduce((sum, suite) => sum + Object.values(suite.outcomes).reduce((n, item) => n + item.failures, 0), 0);
  const additionalFailures = !(
    mixedRecord.schemaVersion === 2 &&
    mixedRecord.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 &&
    switchResult.record.schemaVersion === 2 &&
    switchResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 &&
    migrated.values.primary.schemaVersion === 2 &&
    migrated.items.find(item => item.id === PRODUCT_ID)?.quantity === 7 &&
    migrated.values.backup.items.find(item => item.id === PRODUCT_ID)?.quantity === 2 &&
    !mirrorResult.rejected && mirrorResult.events === 1 && mirrorResult.record.items.find(item => item.id === PRODUCT_ID)?.quantity === 3 &&
    reloadedItems.find(item => item.id === PRODUCT_ID)?.quantity === 6 &&
    locksOnly.rejected &&
    JSON.stringify(locksOnly.after) === JSON.stringify([{ id: PRODUCT_ID, quantity: 4 }]) &&
    noCoordination.rejected &&
    JSON.stringify(noCoordination.after) === JSON.stringify(noCoordination.before)
  );
  if (raceFailures || additionalFailures) process.exitCode = 1;
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
  try { browser?.close().catch(() => {}); } catch {}
  try { server.close(); } catch {}
});
