'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { reconcile, reconcileTables, validateMediaManifest } = require('./data-reconciliation');

const hashA = crypto.createHash('sha256').update('synthetic image A').digest('hex');
const hashB = crypto.createHash('sha256').update('synthetic image B').digest('hex');

function fixture() {
  const data = {
    categories: [{ id: 'cat-1', name: 'انگشتر', sort_order: 1, is_active: true }],
    products: [{ id: 'prod-1', category: 'انگشتر', price_toman: '12500000', attributes: { stone: 'zircon', size: 52 } }],
    market_quotes: [{ id: '7', symbol: 'gold_18k', price_toman: '4200000', source: 'synthetic', is_live: false }],
    store_settings: [{ id: 1, store_name: 'مه گلد', currency: 'تومان' }],
    site_content: [{ id: 1, content: { hero: { title: 'synthetic' } } }]
  };
  const media = [{ object_key: 'products/prod-1.webp', sha256: hashA, size_bytes: 4096 }];
  return { source_data: structuredClone(data), target_data: structuredClone(data), source_media: structuredClone(media), target_media: structuredClone(media) };
}

test('reconciles allow-listed business datasets and media manifests exactly', () => {
  const result = reconcile(fixture());
  assert.equal(result.ok, true);
  assert.equal(result.data.total_source_rows, 5);
  assert.equal(result.data.tables.products.matched_count, 1);
  assert.equal(result.media.source_count, 1);
});

test('reports missing, extra and changed business records without hiding identifiers', () => {
  const input = fixture();
  input.target_data.products = [{ ...input.target_data.products[0], price_toman: '12500001' }, { id: 'prod-extra', name: 'extra' }];
  input.target_data.categories = [];
  const result = reconcile(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.data.tables.categories.missing_ids, ['cat-1']);
  assert.deepEqual(result.data.tables.products.extra_ids, ['prod-extra']);
  assert.deepEqual(result.data.tables.products.mismatched_ids, ['prod-1']);
});

test('rejects source or target datasets containing excluded order and identity tables', () => {
  const input = fixture();
  input.source_data.orders = [];
  assert.throws(() => reconcile(input), /forbidden source dataset supplied: orders/);
  const target = fixture();
  target.target_data.auth_sessions = [];
  assert.throws(() => reconcile(target), /forbidden target dataset supplied: auth_sessions/);
});

test('rejects unknown dataset names rather than silently ignoring them', () => {
  const input = fixture();
  input.source_data.unreviewed_table = [];
  assert.throws(() => reconcile(input), /unrecognized source dataset/);
});

test('rejects duplicate primary keys in any business dataset', () => {
  const input = fixture();
  input.source_data.products.push({ ...input.source_data.products[0] });
  assert.throws(() => reconcile(input), /duplicate key prod-1/);
});

test('treats object key order as irrelevant but preserves value/type differences', () => {
  const input = fixture();
  input.target_data.products[0].attributes = { size: 52, stone: 'zircon' };
  assert.equal(reconcile(input).ok, true);
  input.target_data.products[0].price_toman = 12500000;
  assert.equal(reconcile(input).ok, false);
});

test('reports missing, extra and hash/size mismatched media objects', () => {
  const input = fixture();
  input.target_media = [
    { object_key: 'products/prod-1.webp', sha256: hashB, size_bytes: 4096 },
    { object_key: 'orphan/extra.webp', sha256: hashA, size_bytes: 10 }
  ];
  const result = reconcile(input);
  assert.equal(result.ok, false);
  assert.deepEqual(result.media.mismatched_keys, ['products/prod-1.webp']);
  assert.deepEqual(result.media.extra_keys, ['orphan/extra.webp']);
  assert.deepEqual(result.media.missing_keys, []);
});

test('rejects unsafe media paths, malformed hashes, invalid sizes and duplicate keys', () => {
  assert.throws(() => validateMediaManifest([{ object_key: '../escape', sha256: hashA, size_bytes: 1 }], []), /unsafe object_key/);
  assert.throws(() => validateMediaManifest([{ object_key: 'a.webp', sha256: 'not-a-hash', size_bytes: 1 }], []), /invalid SHA-256/);
  assert.throws(() => validateMediaManifest([{ object_key: 'a.webp', sha256: hashA, size_bytes: -1 }], []), /invalid size/);
  assert.throws(() => validateMediaManifest([
    { object_key: 'a.webp', sha256: hashA, size_bytes: 1 },
    { object_key: 'a.webp', sha256: hashA, size_bytes: 1 }
  ], []), /duplicate object_key/);
});

test('empty business datasets and media manifests reconcile cleanly', () => {
  const result = reconcile({ source_data: {}, target_data: {}, source_media: [], target_media: [] });
  assert.equal(result.ok, true);
  assert.equal(result.data.total_source_rows, 0);
});

test('does not connect to external systems or read environment credentials', () => {
  const source = require('node:fs').readFileSync(require.resolve('./data-reconciliation.js'), 'utf8');
  assert.doesNotMatch(source, /process\.env|new Pool|fetch\(|https?:\/\//);
});
