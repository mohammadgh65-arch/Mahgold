# Isolated migration tests

These tests are intended only for a disposable PostgreSQL 13 database. They are not a migration approval and must never be pointed at the live store database.

## GitHub Actions

Workflow: \`.github/workflows/mahgold-pg13-staging-tests.yml\`

The workflow creates an ephemeral \`postgres:13.23\` service container, applies the two draft migrations, runs \`pg13-regression.sql\`, reapplies the migrations to check re-runnability, then runs the Node built-in test suite.

The database service uses temporary CI-only credentials and is destroyed with the job. No secrets, production endpoints, or Supabase credentials are used.

## What the SQL regression file checks

- Required core and private tables exist.
- Both identity columns remain \`GENERATED ALWAYS\`.
- A fresh schema contains no order rows.
- The distinct \`admin_login\` OTP purpose is accepted.
- OTP attempt count cannot exceed five.
- Direct insertion of a \`paid\` order is rejected.
- Updating an order to \`paid\` is rejected.
- Allowed pending -> awaiting_payment -> cancelled transitions work.
- Invalid pending -> completed transition is rejected.
- Order status history records the expected three events.

All SQL fixture writes are inside a transaction that ends with \`ROLLBACK\`.

## Status

The workflow file and SQL regression test have been committed to the migration branch. At the time this note was written, the GitHub Actions API returned no workflow run for the commit/branch, so no successful CI execution is claimed. A visible green workflow run is required before treating these checks as passed.
