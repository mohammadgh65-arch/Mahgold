'use strict';

// One-time Stage bootstrap. Uses a narrowly scoped SECURITY DEFINER function installed by the table owner.
// The function revokes its own EXECUTE grant after the first successful credential insert.
const { Pool } = require('pg');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scryptAsync = promisify(crypto.scrypt);

async function hashAdminPassword(password) {
  if (typeof password !== 'string' || Buffer.byteLength(password, 'utf8') < 12 ||
      Buffer.byteLength(password, 'utf8') > 256) {
    throw new Error('Admin password must be between 12 and 256 UTF-8 bytes');
  }
  const salt = crypto.randomBytes(16);
  const derived = await scryptAsync(password, salt, 64, {
    N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024
  });
  return '$scrypt$16384$8$1

async function main() {
  const databaseUrl = process.env.ADMIN_BOOTSTRAP_DATABASE_URL || process.env.DATABASE_URL;
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const username = String(process.env.ADMIN_BOOTSTRAP_USERNAME || '').trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!databaseUrl || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) ||
      typeof password !== 'string') {
    throw new Error('Required bootstrap environment is missing or invalid');
  }

  const passwordHash = await hashAdminPassword(password);
  const pool = new Pool({ connectionString: databaseUrl, max: 1, ssl: false });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const database = await client.query('SELECT current_database() AS database_name');
    if (!/_stage$/i.test(database.rows[0].database_name)) {
      throw new Error('Refusing to bootstrap credentials outside a database ending in _stage');
    }
    const created = await client.query(
      'SELECT mahgold_private.bootstrap_admin_login_credentials($1, $2, $3) AS user_id',
      [email, username, passwordHash]
    );
    if (!created.rows[0] || !created.rows[0].user_id) {
      throw new Error('The one-time credential function did not confirm creation');
    }
    await client.query('COMMIT');
    process.stdout.write('Administrator password credentials created successfully. No password or hash was printed.\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  process.stderr.write('Administrator bootstrap failed: ' + error.message + '\n');
  process.exitCode = 1;
});
 + salt.toString('base64url') + '

async function main() {
  const databaseUrl = process.env.ADMIN_BOOTSTRAP_DATABASE_URL || process.env.DATABASE_URL;
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const username = String(process.env.ADMIN_BOOTSTRAP_USERNAME || '').trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!databaseUrl || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) ||
      typeof password !== 'string') {
    throw new Error('Required bootstrap environment is missing or invalid');
  }

  const passwordHash = await hashAdminPassword(password);
  const pool = new Pool({ connectionString: databaseUrl, max: 1, ssl: false });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const database = await client.query('SELECT current_database() AS database_name');
    if (!/_stage$/i.test(database.rows[0].database_name)) {
      throw new Error('Refusing to bootstrap credentials outside a database ending in _stage');
    }
    const created = await client.query(
      'SELECT mahgold_private.bootstrap_admin_login_credentials($1, $2, $3) AS user_id',
      [email, username, passwordHash]
    );
    if (!created.rows[0] || !created.rows[0].user_id) {
      throw new Error('The one-time credential function did not confirm creation');
    }
    await client.query('COMMIT');
    process.stdout.write('Administrator password credentials created successfully. No password or hash was printed.\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  process.stderr.write('Administrator bootstrap failed: ' + error.message + '\n');
  process.exitCode = 1;
});
 + derived.toString('base64url');
}

async function main() {
  const databaseUrl = process.env.ADMIN_BOOTSTRAP_DATABASE_URL || process.env.DATABASE_URL;
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const username = String(process.env.ADMIN_BOOTSTRAP_USERNAME || '').trim().toLowerCase();
  const password = process.env.ADMIN_BOOTSTRAP_PASSWORD;
  if (!databaseUrl || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !/^[a-z0-9][a-z0-9._-]{2,31}$/.test(username) ||
      typeof password !== 'string') {
    throw new Error('Required bootstrap environment is missing or invalid');
  }

  const passwordHash = await hashAdminPassword(password);
  const pool = new Pool({ connectionString: databaseUrl, max: 1, ssl: false });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const database = await client.query('SELECT current_database() AS database_name');
    if (!/_stage$/i.test(database.rows[0].database_name)) {
      throw new Error('Refusing to bootstrap credentials outside a database ending in _stage');
    }
    const created = await client.query(
      'SELECT mahgold_private.bootstrap_admin_login_credentials($1, $2, $3) AS user_id',
      [email, username, passwordHash]
    );
    if (!created.rows[0] || !created.rows[0].user_id) {
      throw new Error('The one-time credential function did not confirm creation');
    }
    await client.query('COMMIT');
    process.stdout.write('Administrator password credentials created successfully. No password or hash was printed.\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  process.stderr.write('Administrator bootstrap failed: ' + error.message + '\n');
  process.exitCode = 1;
});
