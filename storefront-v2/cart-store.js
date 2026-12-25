(() => {
  'use strict';
  const KEY = 'mahgold_v2_cart';
  const DB_NAME = 'mahgold_cart_coordination';
  const STORE_NAME = 'locks';
  const BACKUP_KEY = KEY + ':legacy-backup';
  const LOCK_NAME = 'mahgold_v2_cart_write';
  const SCHEMA_VERSION = 2;
  const validId = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ''));
  const normalize = value => Array.isArray(value) ? value.filter(item => item && validId(item.id) && Number.isInteger(Number(item.quantity)) && Number(item.quantity) > 0).map(item => ({id:item.id,quantity:Math.min(99,Number(item.quantity))})) : [];
  function readLegacyLocalStorage() {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw === null) return {exists:false,valid:false,items:[]};
      const parsed = JSON.parse(raw);
      return {exists:true,valid:Array.isArray(parsed),items:normalize(parsed)};
    } catch { return {exists:true,valid:false,items:[]}; }
  }
  let snapshot = readLegacyLocalStorage().items;
  let snapshotRevision = -1;
  let databasePromise;
  let readyPromise;
  let channel = null;
  const clone = items => normalize(items).map(item => ({...item}));
  function emitChange(items, revision) {
    window.dispatchEvent(new CustomEvent('mahgold:cart-change', {detail:{items:clone(items),revision}}));
  }
  function setSnapshot(items, revision, force = false) {
    const nextRevision = Number.isSafeInteger(Number(revision)) && Number(revision) >= 0 ? Number(revision) : 0;
    if (!force && nextRevision < snapshotRevision) return false;
    snapshot = clone(items);
    snapshotRevision = nextRevision;
    return true;
  }
  function publish(items, revision) {
    const safeItems = clone(items);
    setSnapshot(safeItems, revision, true);
    // IndexedDB is canonical. A localStorage failure cannot undo a committed
    // transaction or make the caller believe that the cart mutation was lost.
    try { localStorage.setItem(KEY, JSON.stringify(safeItems)); } catch {}
    emitChange(safeItems, revision);
    if (channel) {
      try { channel.postMessage({type:'cart-committed',revision}); } catch {}
    }
    return clone(safeItems);
  }
  function openDatabase() {
    if (!('indexedDB' in window) || !window.indexedDB) return Promise.reject(new Error('coordination_unavailable'));
    if (!databasePromise) {
      const opening = new Promise((resolve,reject) => {
        let settled = false;
        const fail = error => {
          if (settled) return;
          settled = true;
          reject(error || new Error('coordination_unavailable'));
        };
        let request;
        try { request = indexedDB.open(DB_NAME,1); }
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
            readyPromise = null;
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
  function migrateRecord(store, stored) {
    const legacy = readLegacyLocalStorage();
    const storedItems = stored && Array.isArray(stored.items) ? normalize(stored.items) : null;
    // A valid localStorage array, including [], contains the latest writes from
    // the previous Web-Locks-only implementation and wins the one-time migration.
    const items = legacy.exists && legacy.valid ? legacy.items : (storedItems || []);
    if (stored && stored.schemaVersion !== SCHEMA_VERSION) store.put(stored,BACKUP_KEY);
    return {schemaVersion:SCHEMA_VERSION,revision:Math.max(0,Number(stored && stored.revision)||0),items};
  }
  function initializeDatabase() {
    return openDatabase().then(db => new Promise((resolve,reject) => {
      let tx;
      try { tx = db.transaction(STORE_NAME,'readwrite'); }
      catch (error) { reject(error); return; }
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(KEY);
      let record;
      let operationError;
      request.onsuccess = () => {
        try {
          const stored = request.result;
          if (stored && stored.schemaVersion === SCHEMA_VERSION && Array.isArray(stored.items)) {
            record = {schemaVersion:SCHEMA_VERSION,revision:Math.max(0,Number(stored.revision)||0),items:normalize(stored.items)};
          } else {
            record = migrateRecord(store,stored);
            store.put(record,KEY);
          }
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
        setSnapshot(record.items,record.revision,true);
        try { localStorage.setItem(KEY,JSON.stringify(record.items)); } catch {}
        // Consumers may have synchronously rendered the pre-hydration snapshot.
        emitChange(record.items,record.revision);
        resolve(clone(record.items));
      };
      tx.onerror = () => reject(operationError || tx.error || new Error('coordination_write_failed'));
      tx.onabort = () => reject(operationError || tx.error || new Error('coordination_aborted'));
    }));
  }
  function ensureReady() {
    if (!readyPromise) {
      readyPromise = initializeDatabase().catch(error => {
        readyPromise = null;
        throw error;
      });
    }
    return readyPromise;
  }
  function refreshSnapshot() {
    return openDatabase().then(db => new Promise((resolve,reject) => {
      let tx;
      try { tx = db.transaction(STORE_NAME,'readonly'); }
      catch (error) { reject(error); return; }
      const request = tx.objectStore(STORE_NAME).get(KEY);
      let record;
      request.onsuccess = () => { record = request.result; };
      request.onerror = () => reject(request.error || new Error('coordination_read_failed'));
      tx.oncomplete = () => {
        if (record && record.schemaVersion === SCHEMA_VERSION && Array.isArray(record.items)) {
          if (setSnapshot(record.items,record.revision)) emitChange(snapshot,snapshotRevision);
        }
        resolve(clone(snapshot));
      };
      tx.onerror = () => reject(tx.error || new Error('coordination_read_failed'));
      tx.onabort = () => reject(tx.error || new Error('coordination_read_aborted'));
    }));
  }
  try {
    if (typeof BroadcastChannel === 'function') {
      channel = new BroadcastChannel('mahgold_v2_cart_sync');
      channel.onmessage = event => {
        if (event.data && event.data.type === 'cart-committed') refreshSnapshot().catch(() => {});
      };
    }
  } catch { channel = null; }
  window.addEventListener('storage',event => {
    if (event.key === KEY) refreshSnapshot().catch(() => {});
  });
  window.addEventListener('pageshow',() => { refreshSnapshot().catch(() => {}); });

  async function updateWithIndexedDb(mutator) {
    await ensureReady();
    const db = await openDatabase();
    return new Promise((resolve,reject) => {
      let tx;
      try { tx = db.transaction(STORE_NAME,'readwrite'); }
      catch (error) { reject(error); return; }
      const store = tx.objectStore(STORE_NAME);
      const request = store.get(KEY);
      let nextItems;
      let nextRevision;
      let operationError;
      request.onsuccess = () => {
        try {
          const stored = request.result;
          const currentRecord = stored && stored.schemaVersion === SCHEMA_VERSION && Array.isArray(stored.items)
            ? stored : migrateRecord(store,stored);
          const next = mutator(clone(currentRecord.items));
          if (!Array.isArray(next)) throw new TypeError('cart_mutator_must_return_array');
          nextItems = clone(next);
          nextRevision = Math.max(0,Number(currentRecord.revision)||0)+1;
          store.put({schemaVersion:SCHEMA_VERSION,revision:nextRevision,items:nextItems},KEY);
        } catch (error) {
          operationError = error;
          try { tx.abort(); } catch {}
        }
      };
      request.onerror = () => {
        operationError = request.error || new Error('coordination_read_failed');
        try { tx.abort(); } catch {}
      };
      tx.oncomplete = () => resolve(publish(nextItems,nextRevision));
      tx.onerror = () => reject(operationError || tx.error || new Error('coordination_write_failed'));
      tx.onabort = () => reject(operationError || tx.error || new Error('coordination_aborted'));
    });
  }
  function update(mutator) {
    if (typeof mutator !== 'function') return Promise.reject(new TypeError('cart_mutator_required'));
    const execute = () => updateWithIndexedDb(mutator);
    if (navigator.locks && typeof navigator.locks.request === 'function') {
      return navigator.locks.request(LOCK_NAME,execute);
    }
    // Both capability paths commit through the same IndexedDB transaction.
    // Web Locks is an additional lock, never an alternate persistence path.
    return execute();
  }
  const ready = ensureReady();
  // Avoid an unhandled-rejection warning when storage is unavailable; callers
  // still receive the original rejection through ready/update.
  ready.catch(() => {});
  window.MahgoldCartStore = Object.freeze({key:KEY,read:() => clone(snapshot),update,ready});
})();