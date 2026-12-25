(() => {
  'use strict';
  const KEY = 'mahgold_v2_cart';
  const DB_NAME = 'mahgold_cart_coordination';
  const STORE_NAME = 'locks';
  const LOCK_NAME = 'mahgold_v2_cart_write';
  const validId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const normalize = value => Array.isArray(value) ? value.filter(item => item && validId(item.id) && Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0).map(item => ({id:item.id,quantity:Math.min(99,Number(item.quantity))})) : [];
  const read = () => {
    try { return normalize(JSON.parse(localStorage.getItem(KEY) || '[]')); }
    catch {
      try { localStorage.setItem(KEY, '[]'); } catch {}
      return [];
    }
  };
  const publish = items => {
    const safeItems = normalize(items);
    localStorage.setItem(KEY, JSON.stringify(safeItems));
    window.dispatchEvent(new CustomEvent('mahgold:cart-change', {detail:{items:safeItems}}));
    return safeItems;
  };
  let databasePromise;
  function openDatabase() {
    if (!('indexedDB' in window)) return Promise.reject(new Error('coordination_unavailable'));
    if (!databasePromise) {
      const pending = new Promise((resolve,reject) => {
        const request = indexedDB.open(DB_NAME, 1);
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error || new Error('coordination_unavailable'));
        request.onblocked = () => reject(new Error('coordination_blocked'));
      });
      databasePromise = pending;
      pending.catch(() => {
        if (databasePromise === pending) databasePromise = undefined;
      });
    }
    return databasePromise;
  }
  async function updateWithIndexedDb(mutator) {
    const db = await openDatabase();
    return new Promise((resolve,reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(KEY);
      let result;
      request.onsuccess = () => {
        try {
          const next = mutator(read().map(item => ({...item})));
          if (!Array.isArray(next)) throw new TypeError('cart_mutator_must_return_array');
          result = publish(next);
          store.put(Date.now(), KEY);
        } catch (error) {
          try { tx.abort(); } catch {}
          reject(error);
        }
      };
      request.onerror = () => { try { tx.abort(); } catch {} reject(request.error || new Error('coordination_read_failed')); };
      tx.oncomplete = () => resolve(result);
      tx.onerror = () => reject(tx.error || new Error('coordination_write_failed'));
      tx.onabort = () => reject(tx.error || new Error('coordination_aborted'));
    });
  }
  function update(mutator) {
    if (typeof mutator !== 'function') return Promise.reject(new TypeError('cart_mutator_required'));
    if (navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request(LOCK_NAME, () => {
        const next = mutator(read().map(item => ({...item})));
        if (!Array.isArray(next)) throw new TypeError('cart_mutator_must_return_array');
        return publish(next);
      });
    }
    // Fail closed when cross-tab coordination is unavailable; a per-tab queue
    // cannot protect the shared cart from concurrent writes in other tabs.
    return updateWithIndexedDb(mutator);
  }
  window.MahgoldCartStore = Object.freeze({key:KEY,read,update});
})();