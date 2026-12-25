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
      const opening = new Promise((resolve,reject) => {
        let settled = false;
        const fail = error => {
          if (settled) return;
          settled = true;
          reject(error || new Error('coordination_unavailable'));
        };
        let request;
        try { request = indexedDB.open(DB_NAME, 1); }
        catch (error) { fail(error); return; }
        request.onupgradeneeded = () => {
          if (!request.result.objectStoreNames.contains(STORE_NAME)) request.result.createObjectStore(STORE_NAME);
        };
        request.onsuccess = () => {
          if (settled) { request.result.close(); return; }
          settled = true;
          const db = request.result;
          db.onversionchange = () => {
            db.close();
            databasePromise = null;
          };
          resolve(db);
        };
        request.onerror = () => fail(request.error || new Error('coordination_unavailable'));
        request.onblocked = () => fail(new Error('coordination_blocked'));
      });
      databasePromise = opening.catch(error => {
        databasePromise = null;
        throw error;
      });
    }
    return databasePromise;
  }
  async function updateWithIndexedDb(mutator) {
    const db = await openDatabase();
    return new Promise((resolve,reject) => {
      let tx;
      try { tx = db.transaction(STORE_NAME, 'readwrite'); }
      catch (error) { reject(error); return; }
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(KEY);
      let nextItems;
      let operationError;
      request.onsuccess = () => {
        try {
          // IndexedDB is the authoritative serialized state on the fallback path.
          // localStorage is only the post-commit mirror; reading it here races with
          // the previous transaction's oncomplete publication across tabs.
          const stored = request.result;
          const current = stored && Array.isArray(stored.items)
            ? normalize(stored.items).map(item => ({...item}))
            : read().map(item => ({...item}));
          const next = mutator(current);
          if (!Array.isArray(next)) throw new TypeError('cart_mutator_must_return_array');
          nextItems = normalize(next);
          store.put({revision:(Number(stored && stored.revision) || 0) + 1, items:nextItems}, KEY);
        } catch (error) {
          operationError = error;
          try { tx.abort(); } catch {}
        }
      };
      request.onerror = () => {
        operationError = request.error || new Error('coordination_read_failed');
        try { tx.abort(); } catch {}
      };
      tx.oncomplete = () => {
        // Publish only after IndexedDB confirms the write transaction committed.
        try { resolve(publish(nextItems)); }
        catch (error) { reject(error); }
      };
      tx.onerror = () => reject(operationError || tx.error || new Error('coordination_write_failed'));
      tx.onabort = () => reject(operationError || tx.error || new Error('coordination_aborted'));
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
    // Fail closed: never fall back to a tab-local queue, which cannot coordinate other tabs.
    return updateWithIndexedDb(mutator);
  }
  window.MahgoldCartStore = Object.freeze({key:KEY,read,update});
})();