'use strict';

// One-time Stage-only creation of the first administrator identity.
// Requires a privileged connection that can SET ROLE mahgoldi_mahgold_stage.
// This creates no password and does not enroll MFA.
const { Pool } = require('pg');

async function main() {
  const databaseUrl = process.env.ADMIN_BOOTSTRAP_DATABASE_URL;
  const email = String(process.env.ADMIN_BOOTSTRAP_EMAIL || '').trim().toLowerCase();
  const fullName = String(process.env.ADMIN_BOOTSTRAP_FULL_NAME || '').trim();
  if (!databaseUrl || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      !fullName || fullName.length > 120) {
    throw new Error('ADMIN_BOOTSTRAP_DATABASE_URL, ADMIN_BOOTSTRAP_EMAIL and ADMIN_BOOTSTRAP_FULL_NAME are required');
  }

  const pool = new Pool({ connectionString: databaseUrl, max: 1, ssl: false });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const database = await client.query('SELECT current_database() AS database_name');
    if (!/_stage$/i.test(database.rows[0].database_name)) {
      throw new Error('Refusing to create an administrator outside a database ending in _stage');
    }
    await client.query('SET LOCAL ROLE mahgoldi_mahgold_stage');
    const role = await client.query('SELECT current_user AS role_name');
    if (role.rows[0].role_name !== 'mahgoldi_mahgold_stage') {
      throw new Error('Bootstrap connection could not assume mahgoldi_mahgold_stage');
    }
    await client.query(
      'SELECT pg_advisory_xact_lock(hashtext($1))',
      ['mahgold-stage-first-admin-bootstrap']
    );
    const admins = await client.query(
      'SELECT 1 FROM public.store_admins LIMIT 1'
    );
    if (admins.rowCount) {
      throw new Error('An administrator is already provisioned; refusing to add or promote another account');
    }
    const existing = await client.query(
      'SELECT id FROM public.app_users WHERE lower(email)=$1 FOR UPDATE',
      [email]
    );
    if (existing.rowCount) {
      throw new Error('This email already belongs to an account; refusing to promote an existing identity');
    }
    const created = await client.query(
      'INSERT INTO public.app_users(email,full_name,role,is_active,preferred_auth_method) ' +
      "VALUES($1,$2,'admin',true,'email') RETURNING id",
      [email, fullName]
    );
    await client.query(
      'INSERT INTO public.store_admins(user_id) VALUES($1)',
      [created.rows[0].id]
    );
    await client.query('COMMIT');
    process.stdout.write('Initial Stage administrator identity created. No password or MFA secret was created.\n');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch(error => {
  process.stderr.write('Initial administrator bootstrap failed: ' + error.message + '\n');
  process.exitCode = 1;
});
