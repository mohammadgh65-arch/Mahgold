# Isolated migration tests

These tests are intended only for a disposable PostgreSQL 13 database. They are not a migration approval and must never be pointed at the live store database.

## GitHub Actions

Workflow: \`.github/workflows/mahgold-pg13-staging-tests.yml\`

The workflow creates an ephemeral \`postgres:13.23\` service container, applies the schema and security-trigger drafts, creates CI-only \`mahgold_owner\` and \`mahgold_api\` roles, applies the runtime privilege draft, runs both SQL regression files, reapplies the migrations to check re-runnability, then runs the Node built-in test suite.

The database service uses temporary CI-only credentials and is destroyed with the job. No secrets, production endpoints, or Supabase credentials are used.

## What the SQL regression files check

\`pg13-regression.sql\`:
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

\`pg13-privileges-regression.sql\`:
- Runtime role has only the required schema access.
- Storefront catalog SELECT is available.
- Orders, order items, cart and inventory do not receive runtime access.
- Required auth/MFA table privileges are present.
- Customer role can be read but not inserted or updated.
- Rate-limit SELECT access is restricted to the columns used by the API.
- Runtime role cannot directly execute trigger functions.

All fixture writes in \`pg13-regression.sql\` are inside a transaction that ends with \`ROLLBACK\`. The privilege regression file is read-only.

## Hosting limitation

The CI role fixture runs with a temporary PostgreSQL superuser so it can create the test roles. This does **not** prove that the shared-hosting database account can create roles or transfer object ownership.

Before any host-side migration, the hosting account must be confirmed to have the required role-administration and ownership capabilities. In particular, the migration session must be able to assume \`mahgold_owner\`, and that role must have \`CREATE\` on the target database and \`public\` schema. The runtime \`mahgold_api\` role must never receive \`CREATEROLE\`, \`CREATEDB\`, or superuser privileges. The runtime privilege SQL now checks the ownership prerequisites and aborts before changing ownership if they are missing.

## Status

The workflow file and SQL regression tests have been committed to the migration branch. The GitHub Actions API has not yet returned a workflow run for the latest commits, so no successful CI execution is claimed. A visible green workflow run is required before treating these checks as passed.
