'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const apiAuth = fs.readFileSync(path.join(__dirname, 'auth.js'), 'utf8');
const migrationRootCandidates = [
  path.resolve(__dirname, '..'),
  path.resolve(__dirname, '..', '..', 'migration'),
  path.resolve(process.cwd(), '..'),
  path.resolve(process.cwd(), 'migration')
];
const migrationRoot = migrationRootCandidates.find((root) =>
  fs.existsSync(path.join(root, '003_runtime_privileges_pg13_DRAFT.sql'))
);
if (!migrationRoot) throw new Error('migration_sql_files_not_found_from_test_directory');

const grants = fs.readFileSync(path.join(migrationRoot, '003_runtime_privileges_pg13_DRAFT.sql'), 'utf8');
const privilegeSql = fs.readFileSync(path.join(migrationRoot, 'tests', 'pg13-privileges-regression.sql'), 'utf8');

test('public customer registration relies on database customer default and never supplies role', () => {
  assert.match(apiAuth, /INSERT INTO public\.app_users \(email, email_verified_at\)/);
  assert.match(apiAuth, /INSERT INTO public\.app_users \(phone, phone_verified_at, preferred_auth_method\)/);
  assert.doesNotMatch(apiAuth, /INSERT INTO public\.app_users \([^)]*\brole\b/);
});

test('runtime role cannot insert or update app_users.role', () => {
  assert.match(grants, /GRANT INSERT \(email,email_verified_at\)\s+ON public\.app_users TO mahgoldi_mahgold_api/);
  assert.match(grants, /GRANT INSERT \(phone,phone_verified_at,preferred_auth_method\)\s+ON public\.app_users TO mahgoldi_mahgold_api/);
  assert.doesNotMatch(grants, /GRANT INSERT \([^)]*\brole\b[^)]*\)\s+ON public\.app_users/);
  assert.doesNotMatch(grants, /GRANT UPDATE \([^)]*\brole\b[^)]*\)\s+ON public\.app_users/);
});

test('runtime role receives no order, order-item, or inventory DML grants', () => {
  assert.doesNotMatch(grants, /GRANT (?:SELECT, )?(?:INSERT, )?(?:UPDATE|DELETE).*ON public\.(?:orders|order_items|inventory_reservations)\b/);
});

test('private schema is not PUBLIC-accessible and trigger functions are not callable by runtime role', () => {
  assert.match(grants, /REVOKE ALL ON SCHEMA mahgold_private FROM PUBLIC/);
  assert.match(grants, /REVOKE ALL ON FUNCTION mahgold_private\.reject_paid_while_payment_disabled\(\) FROM PUBLIC, mahgoldi_mahgold_api/);
  assert.match(grants, /ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA mahgold_private\s+REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC/);
  assert.match(grants, /ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA public\s+REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC/);
});

test('PostgreSQL integration assertions cover table, column, and function privilege catalogs', () => {
  assert.match(privilegeSql, /has_table_privilege\(/);
  assert.match(privilegeSql, /has_column_privilege\(/);
  assert.match(privilegeSql, /has_function_privilege\(/);
});

test('runtime privilege migration preflights ownership-transfer capabilities', () => {
  assert.match(grants, /pg_has_role\(current_user, 'mahgoldi_mahgold_stage', 'MEMBER'\)/);
  assert.match(grants, /has_database_privilege\('mahgoldi_mahgold_stage', current_database\(\), 'CREATE'\)/);
  assert.match(grants, /has_schema_privilege\('mahgoldi_mahgold_stage', 'public', 'CREATE'\)/);
});
