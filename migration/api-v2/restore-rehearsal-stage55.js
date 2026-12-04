'use strict';

// Stage 55 synthetic paired database/filesystem restore rehearsal.
// Uses only a disposable PostgreSQL schema and generated temporary media fixtures.
// It does not read backup artifacts, production data, or environment secrets.

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Client } = require('pg');

const DATASETS = Object.freeze(['categories', 'products', 'market_quotes', 'store_settings', 'site_content']);

function safeObjectKey(key) {
  if (typeof key !== 'string' || !key || key.startsWith('/') || key.includes('\\') ||
      key.split('/').some((part) => !part || part === '.' || part === '..') ||
      !/^[a-zA-Z0-9._/-]+$/.test(key)) {
    throw new Error('unsafe media object key');
  }
  return key;
}

function digest(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function quoteIdentifier(identifier) {
  if (!/^stage55_[a-z0-9_]+$/.test(identifier)) throw new Error('invalid generated SQL identifier');
  return '"' + identifier + '"';
}

async function main() {
  const client = new Client({
    host: process.env.PGHOST || '127.0.0.1',
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER || 'mahgold_ci',
    password: process.env.PGPASSWORD || 'mahgold_ci_ephemeral_only',
    database: process.env.PGDATABASE || 'mahgold_ci'
  });
  const suffix = String(process.pid).replace(/[^0-9]/g, '');
  const sourceSchema = quoteIdentifier('stage55_source_' + suffix);
  const targetSchema = quoteIdentifier('stage55_target_' + suffix);
  const rollbackSchema = quoteIdentifier('stage55_rollback_' + suffix);
  const workspace = await fs.mkdtemp(path.join(os.tmpdir(), 'mahgold-stage55-'));
  const sourceMedia = path.join(workspace, 'source-media');
  const restoredMedia = path.join(workspace, 'restored-media');
  let connected = false;

  try {
    await client.connect();
    connected = true;
    const version = await client.query('SHOW server_version_num');
    assert.ok(Number(version.rows[0].server_version_num) >= 130000 &&
      Number(version.rows[0].server_version_num) < 140000, 'rehearsal must run on PostgreSQL 13');

    await fs.mkdir(sourceMedia, { mode: 0o700 });
    const mediaKey = 'products/stage55-synthetic.webp';
    safeObjectKey(mediaKey);
    const mediaBytes = Buffer.from('MAHGOLD_STAGE55_SYNTHETIC_MEDIA_FIXTURE_ONLY');
    const sourceFile = path.join(sourceMedia, mediaKey);
    await fs.mkdir(path.dirname(sourceFile), { recursive: true, mode: 0o700 });
    await fs.writeFile(sourceFile, mediaBytes, { flag: 'wx', mode: 0o600 });
    const manifest = [{ object_key: mediaKey, sha256: digest(mediaBytes), size_bytes: mediaBytes.length }];

    const fixture = {
      categories: [{ id: 'stage55-cat-1', payload: { name: 'synthetic category' } }],
      products: [{ id: 'stage55-prod-1', payload: { category_id: 'stage55-cat-1', price_toman: '1234567' } }],
      market_quotes: [{ id: 'stage55-quote-1', payload: { source: 'synthetic', price_toman: '7654321' } }],
      store_settings: [{ id: 'stage55-settings-1', payload: { payment_enabled: false } }],
      site_content: [{ id: 'stage55-content-1', payload: { hero: 'synthetic' } }]
    };

    for (const schema of [sourceSchema, targetSchema, rollbackSchema]) {
      await client.query('CREATE SCHEMA ' + schema);
      for (const table of DATASETS) {
        await client.query('CREATE TABLE ' + schema + '."' + table + '" (id text PRIMARY KEY, payload jsonb NOT NULL)');
      }
    }

    for (const table of DATASETS) {
      for (const row of fixture[table]) {
        await client.query('INSERT INTO ' + sourceSchema + '."' + table + '" (id, payload) VALUES ($1, $2::jsonb)',
          [row.id, JSON.stringify(row.payload)]);
      }
    }

    const snapshot = {};
    for (const table of DATASETS) {
      const result = await client.query('SELECT id, payload FROM ' + sourceSchema + '."' + table + '" ORDER BY id');
      snapshot[table] = result.rows;
    }

    // Prove a mid-import failure rolls back every row in the disposable target.
    await client.query('BEGIN');
    try {
      await client.query('INSERT INTO ' + rollbackSchema + '."categories" (id, payload) VALUES ($1, $2::jsonb)',
        ['rollback-only', JSON.stringify({ synthetic: true })]);
      throw new Error('injected Stage 55 restore failure');
    } catch (error) {
      await client.query('ROLLBACK');
      assert.match(error.message, /injected Stage 55 restore failure/);
    }
    const rolledBack = await client.query('SELECT count(*)::int AS count FROM ' + rollbackSchema + '."categories"');
    assert.equal(rolledBack.rows[0].count, 0, 'failed import must leave no partial rows');

    // Restore media into a new empty directory; reject links and non-regular files.
    await fs.mkdir(restoredMedia, { mode: 0o700 });
    for (const item of manifest) {
      const key = safeObjectKey(item.object_key);
      const from = path.join(sourceMedia, key);
      const stat = await fs.lstat(from);
      assert.ok(stat.isFile() && !stat.isSymbolicLink(), 'source media must be a regular file');
      const bytes = await fs.readFile(from);
      assert.equal(bytes.length, item.size_bytes, 'source media size must match manifest');
      assert.equal(digest(bytes), item.sha256, 'source media hash must match manifest');
      const to = path.join(restoredMedia, key);
      await fs.mkdir(path.dirname(to), { recursive: true, mode: 0o700 });
      await fs.writeFile(to, bytes, { flag: 'wx', mode: 0o600 });
    }

    await client.query('BEGIN');
    try {
      for (const table of DATASETS) {
        for (const row of snapshot[table]) {
          await client.query('INSERT INTO ' + targetSchema + '."' + table + '" (id, payload) VALUES ($1, $2::jsonb)',
            [row.id, JSON.stringify(row.payload)]);
        }
      }
      for (const table of DATASETS) {
        const source = await client.query('SELECT id, payload FROM ' + sourceSchema + '."' + table + '" ORDER BY id');
        const target = await client.query('SELECT id, payload FROM ' + targetSchema + '."' + table + '" ORDER BY id');
        assert.deepEqual(target.rows, source.rows, table + ' restored rows must match exactly');
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    }

    for (const item of manifest) {
      const key = safeObjectKey(item.object_key);
      const restored = await fs.lstat(path.join(restoredMedia, key));
      assert.ok(restored.isFile() && !restored.isSymbolicLink());
      const bytes = await fs.readFile(path.join(restoredMedia, key));
      assert.equal(bytes.length, item.size_bytes);
      assert.equal(digest(bytes), item.sha256);
    }

    assert.throws(() => safeObjectKey('../escape'), /unsafe media object key/);
    assert.throws(() => safeObjectKey('/absolute/file'), /unsafe media object key/);
    assert.throws(() => safeObjectKey('a\\b'), /unsafe media object key/);

    const counts = {};
    for (const table of DATASETS) {
      const result = await client.query('SELECT count(*)::int AS count FROM ' + targetSchema + '."' + table + '"');
      counts[table] = result.rows[0].count;
    }
    process.stdout.write(JSON.stringify({
      stage: 55,
      result: 'synthetic-paired-restore-success',
      postgres_major: 13,
      restored_dataset_counts: counts,
      restored_media_objects: manifest.length,
      rollback_verified: true,
      payment_enabled: false,
      real_data_accessed: false
    }) + '\n');
  } finally {
    if (connected) {
      for (const schema of [targetSchema, rollbackSchema, sourceSchema]) {
        try { await client.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE'); } catch {}
      }
      await client.end();
    }
    await fs.rm(workspace, { recursive: true, force: true });
  }
}

main().catch((error) => {
  process.stderr.write('Stage 55 synthetic restore rehearsal failed: ' + error.message + '\n');
  process.exitCode = 1;
});
