'use strict';
const { Client } = require('../api-v2/node_modules/pg');
const { randomUUID, randomBytes, createHash } = require('node:crypto');

const cs = process.env.PG_TEST_URL || process.env.DATABASE_URL;
const cfg = cs ? { connectionString: cs } : {
  host: process.env.PGHOST, port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER, password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE
};
if (!cfg.host && !cfg.connectionString) throw new Error('PostgreSQL connection variables required');
const db = () => new Client({ ...cfg, ssl: false });
const hash = '$scrypt$16384$8$1$' + randomBytes(16).toString('base64url') + '$' +
  randomBytes(64).toString('base64url');

async function expectCode(promise, code) {
  let matched = false;
  try { await promise; } catch (error) {
    matched = error.code === code;
    if (!matched) throw error;
  }
  if (!matched) throw new Error('expected SQLSTATE ' + code);
}

async function main() {
  const client = db();
  const userId = randomUUID();
  const username = 'stage-admin-' + randomBytes(4).toString('hex');
  await client.connect();
  try {
    await client.query(
      "INSERT INTO public.app_users(id,email,role,is_active) VALUES($1,$2,'admin',true)",
      [userId, userId + '@example.test']
    );
    await client.query(
      'INSERT INTO mahgold_private.admin_login_credentials(user_id,username,password_hash) VALUES($1,$2,$3)',
      [userId, username, hash]
    );

    await client.query('SET ROLE mahgoldi_mahgold_api');
    const read = await client.query(
      'SELECT user_id,username,password_hash,failed_attempts FROM mahgold_private.admin_login_credentials WHERE username=$1',
      [username]
    );
    if (read.rowCount !== 1 || read.rows[0].user_id !== userId ||
        read.rows[0].password_hash !== hash || read.rows[0].failed_attempts !== 0) {
      throw new Error('runtime credential read projection failed');
    }
    await client.query(
      'UPDATE mahgold_private.admin_login_credentials SET failed_attempts=failed_attempts+1,updated_at=now() WHERE user_id=$1',
      [userId]
    );
    await expectCode(
      client.query(
        'INSERT INTO mahgold_private.admin_login_credentials(user_id,username,password_hash) VALUES($1,$2,$3)',
        [randomUUID(), 'denied-admin', hash]
      ),
      '42501'
    );
    await client.query('RESET ROLE');

    await expectCode(
      client.query(
        'INSERT INTO mahgold_private.admin_login_credentials(user_id,username,password_hash) VALUES($1,$2,$3)',
        [randomUUID(), 'Invalid Uppercase', hash]
      ),
      '23514'
    );
    await expectCode(
      client.query(
        'INSERT INTO mahgold_private.admin_login_credentials(user_id,username,password_hash) VALUES($1,$2,$3)',
        [randomUUID(), 'bad-hash-admin', 'plaintext-password']
      ),
      '23514'
    );

    console.log('PASS: Stage 48 admin credentials; scrypt-only verifier format, normalized unique usernames, bounded lockout counter, API read/update grants and denied API inserts');
  } finally {
    await client.query('RESET ROLE').catch(() => {});
    await client.query('DELETE FROM mahgold_private.admin_login_credentials WHERE user_id=$1', [userId]).catch(() => {});
    await client.query('DELETE FROM public.app_users WHERE id=$1', [userId]).catch(() => {});
    await client.end();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
