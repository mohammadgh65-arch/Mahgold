'use strict';

// One-time Stage bootstrap. Requires a privileged connection able to SET ROLE mahgoldi_mahgold_stage.
// Never run this with the normal mahgold_api runtime connection.
const { Pool } = require('pg');
const { hashAdminPassword } = require('./admin-auth');

async function main() {
  const databaseUrl = process.env.ADMIN_BOOTSTRAP_DATABASE_URL;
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
    await client.query('SET LOCAL ROLE mahgoldi_mahgold_stage');
    const role = await client.query('SELECT current_user AS role_name');
    if (role.rows[0].role_name !== 'mahgoldi_mahgold_stage') {
      throw new Error('Bootstrap connection could not assume mahgoldi_mahgold_stage');
    }
    const admin = await client.query(
      'SELECT u.id FROM public.app_users u ' +
      'JOIN public.store_admins a ON a.user_id=u.id ' +
      'WHERE lower(u.email)=$1 AND u.role=\'admin\' AND u.is_active=true FOR UPDATE OF u',
      [email]
    );
    if (admin.rowCount !== 1) throw new Error('The requested active administrator account was not found');
    const mfa = await client.query(
      'SELECT 1 FROM mahgold_private.admin_mfa_factors ' +
      'WHERE user_id=$1 AND factor_type=\'totp\' AND confirmed_at IS NOT NULL AND revoked_at IS NULL',
      [admin.rows[0].id]
    );
    if (mfa.rowCount !== 1) throw new Error('A confirmed Google Authenticator factor is required before password bootstrap');
    const existing = await client.query(
      'SELECT 1 FROM mahgold_private.admin_login_credentials WHERE user_id=$1 OR username=$2',
      [admin.rows[0].id, username]
    );
    if (existing.rowCount) throw new Error('Credentials already exist; bootstrap is one-time and will not overwrite them');
    await client.query(
      'INSERT INTO mahgold_private.admin_login_credentials(user_id,username,password_hash) VALUES($1,$2,$3)',
      [admin.rows[0].id, username, passwordHash]
    );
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
