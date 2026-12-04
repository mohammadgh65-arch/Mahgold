'use strict';

// Stage 53: deterministic, offline reconciliation for explicitly allow-listed
// business data and private media manifests. This module never connects to a DB,
// filesystem, network, Supabase, Cloudflare, or production service.

const ALLOWED_TABLES = Object.freeze({
  categories: 'id',
  products: 'id',
  market_quotes: 'id',
  store_settings: 'id',
  site_content: 'id'
});

const FORBIDDEN_TABLES = new Set([
  'orders', 'order_items', 'order_status_events', 'inventory_reservations',
  'order_admin_audit', 'auth_users', 'auth_sessions', 'auth_otps',
  'admin_mfa_factors', 'admin_recovery_codes', 'guest_scopes',
  'auth_rate_limits', 'customer_cart_items'
]);

function fail(message) {
  const error = new Error(message);
  error.code = 'RECONCILIATION_FAILED';
  throw error;
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stable(value[key])]));
  }
  return value;
}

function canonical(value) {
  return JSON.stringify(stable(value));
}

function indexRows(table, rows, keyName) {
  if (!Array.isArray(rows)) fail(table + ' must be an array');
  const indexed = new Map();
  for (const row of rows) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) fail(table + ' contains a non-object row');
    const key = row[keyName];
    if (key === undefined || key === null || String(key).trim() === '') fail(table + ' row is missing ' + keyName);
    const normalized = String(key);
    if (indexed.has(normalized)) fail(table + ' contains duplicate key ' + normalized);
    indexed.set(normalized, row);
  }
  return indexed;
}

function reconcileTables(source, target) {
  if (!source || typeof source !== 'object' || !target || typeof target !== 'object') {
    fail('source and target exports must be objects');
  }
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_TABLES.has(key)) fail('forbidden source dataset supplied: ' + key);
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_TABLES, key)) fail('unrecognized source dataset: ' + key);
  }
  for (const key of Object.keys(target)) {
    if (FORBIDDEN_TABLES.has(key)) fail('forbidden target dataset supplied: ' + key);
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_TABLES, key)) fail('unrecognized target dataset: ' + key);
  }

  const tables = {};
  let totalRows = 0;
  for (const [table, keyName] of Object.entries(ALLOWED_TABLES)) {
    const sourceRows = indexRows(table + ' source', source[table] || [], keyName);
    const targetRows = indexRows(table + ' target', target[table] || [], keyName);
    const missing = [];
    const extra = [];
    const mismatched = [];
    for (const [key, row] of sourceRows) {
      if (!targetRows.has(key)) missing.push(key);
      else if (canonical(row) !== canonical(targetRows.get(key))) mismatched.push(key);
    }
    for (const key of targetRows.keys()) if (!sourceRows.has(key)) extra.push(key);
    missing.sort(); extra.sort(); mismatched.sort();
    tables[table] = {
      source_count: sourceRows.size,
      target_count: targetRows.size,
      matched_count: sourceRows.size - missing.length - mismatched.length,
      missing_ids: missing,
      extra_ids: extra,
      mismatched_ids: mismatched,
      ok: missing.length === 0 && extra.length === 0 && mismatched.length === 0
    };
    totalRows += sourceRows.size;
  }
  return {
    ok: Object.values(tables).every((item) => item.ok),
    tables,
    total_source_rows: totalRows
  };
}

function validateMediaManifest(sourceMedia, targetMedia) {
  if (!Array.isArray(sourceMedia) || !Array.isArray(targetMedia)) fail('media manifests must be arrays');
  function build(items, label) {
    const map = new Map();
    for (const item of items) {
      if (!item || typeof item !== 'object') fail(label + ' contains an invalid entry');
      const key = item.object_key;
      const hash = item.sha256;
      const size = item.size_bytes;
      if (typeof key !== 'string' || !key || key.includes('..') || key.startsWith('/') || key.includes('\\')) {
        fail(label + ' contains an unsafe object_key');
      }
      if (!/^[a-f0-9]{64}$/i.test(String(hash || ''))) fail(label + ' has an invalid SHA-256 for ' + key);
      if (!Number.isSafeInteger(size) || size < 0) fail(label + ' has an invalid size for ' + key);
      if (map.has(key)) fail(label + ' contains duplicate object_key ' + key);
      map.set(key, { sha256: String(hash).toLowerCase(), size_bytes: size });
    }
    return map;
  }
  const source = build(sourceMedia, 'source media');
  const target = build(targetMedia, 'target media');
  const missing = [];
  const extra = [];
  const mismatched = [];
  for (const [key, item] of source) {
    if (!target.has(key)) missing.push(key);
    else if (canonical(item) !== canonical(target.get(key))) mismatched.push(key);
  }
  for (const key of target.keys()) if (!source.has(key)) extra.push(key);
  missing.sort(); extra.sort(); mismatched.sort();
  return {
    ok: missing.length === 0 && extra.length === 0 && mismatched.length === 0,
    source_count: source.size,
    target_count: target.size,
    missing_keys: missing,
    extra_keys: extra,
    mismatched_keys: mismatched
  };
}

function reconcile(input) {
  if (!input || typeof input !== 'object') fail('input must be an object');
  const data = reconcileTables(input.source_data, input.target_data);
  const media = validateMediaManifest(input.source_media || [], input.target_media || []);
  return { ok: data.ok && media.ok, data, media };
}

module.exports = {
  ALLOWED_TABLES,
  FORBIDDEN_TABLES,
  reconcile,
  reconcileTables,
  validateMediaManifest
};
