#!/usr/bin/env bash
set -euo pipefail

# Disposable PostgreSQL 13/16 pricing-install rehearsal only.
# Deliberately excludes migration 046 (customer SMS OTP) and 047 (customer checkout auto pricing).
: "${PGHOST:?PGHOST is required}"
: "${PGPORT:?PGPORT is required}"
: "${PGUSER:?PGUSER is required}"
: "${PGPASSWORD:?PGPASSWORD is required}"
: "${PGDATABASE:?PGDATABASE is required}"

if [[ "$PGDATABASE" != "mahgold_ci" ]]; then
  echo "Refusing pricing rehearsal outside disposable mahgold_ci database" >&2
  exit 2
fi

psqlx() { psql -X -v ON_ERROR_STOP=1 "$@"; }

echo "== PostgreSQL pricing-only migration rehearsal =="
psqlx -Atc "SHOW server_version_num" | awk '$1 >= 130000 && $1 < 140000 || $1 >= 160000 && $1 < 170000 { ok=1 } END { exit !ok }'

# Recreate the Stage 001-021 baseline without the later SMS-OTP migration.
psqlx -f migration/001_initial_schema_pg13_DRAFT.sql
psqlx -f migration/002_security_triggers_pg13_DRAFT.sql
psqlx -f migration/tests/pg13-role-fixture.sql
psqlx -f migration/003_runtime_privileges_pg13_DRAFT.sql
psqlx -f migration/004_customer_business_functions_pg13_DRAFT.sql
psqlx -f migration/005_customer_checkout_pg13_DRAFT.sql
psqlx -f migration/006_guest_checkout_pg13_DRAFT.sql
psqlx -f migration/007_admin_order_status_pg13_DRAFT.sql
psqlx -f migration/008_reservation_expiry_worker_pg13_DRAFT.sql
psqlx -f migration/009_admin_reservation_release_pg13_DRAFT.sql
psqlx -f migration/010_reservation_terminal_semantics_pg13_DRAFT.sql
psqlx -f migration/011_inventory_reconciliation_pg13_DRAFT.sql
psqlx -f migration/012_admin_product_mutations_pg13_DRAFT.sql
psqlx -f migration/035_admin_product_inventory_ledger_guard_pg13_DRAFT.sql
psqlx -f migration/013_admin_category_mutations_pg13_DRAFT.sql
psqlx -f migration/014_talasanj_quote_persistence_pg13_DRAFT.sql
psqlx -f migration/015_admin_site_content_pg13_DRAFT.sql
psqlx -f migration/016_media_upload_audit_pg13_DRAFT.sql
psqlx -f migration/017_admin_public_store_settings_pg13_DRAFT.sql
psqlx -f migration/018_public_media_read_pg13_DRAFT.sql
psqlx -f migration/019_media_admin_lifecycle_pg13_DRAFT.sql
psqlx -f migration/036_product_gallery_pg13_DRAFT.sql
psqlx -f migration/037_product_gallery_media_in_use_pg13_DRAFT.sql
psqlx -f migration/038_admin_product_gallery_read_pg13_DRAFT.sql
psqlx -f migration/039_public_media_storefront_references_pg13_DRAFT.sql
psqlx -f migration/020_admin_order_list_pg13_DRAFT.sql
psqlx -f migration/021_admin_login_credentials_pg13_DRAFT.sql

echo "== Read-only preflight against pre-pricing baseline =="
psqlx -f migration/041_stage_pricing_compatibility_preflight_read_only.sql

echo "== Install pricing/admin quote subset only =="
psqlx -f migration/022_talasanj_observation_dedup_pg13_DRAFT.sql
psqlx -f migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql
psqlx -f migration/044_admin_product_price_history_pg13_DRAFT.sql
psqlx -f migration/045_admin_auto_pricing_pg13_DRAFT.sql
psqlx -f migration/024_admin_manual_quote_pg13_DRAFT.sql
psqlx -f migration/030_admin_manual_quote_session_authorization_pg13_DRAFT.sql
psqlx -f migration/025_admin_talasanj_handoff_pg13_DRAFT.sql
psqlx -f migration/032_admin_talasanj_handoff_session_authorization_pg13_DRAFT.sql

echo "== Install isolated API test dependencies =="
npm ci --prefix migration/api-v2 --no-audit --no-fund

echo "== Pricing subset regression tests =="
psqlx -f migration/tests/pg13-pricing-regression.sql
node migration/tests/pg13-talasanj-quote-persistence.test.js
node migration/tests/pg13-atomic-talasanj-repricing.test.js
node migration/tests/pg13-admin-auto-pricing.test.js
node migration/tests/pg13-talasanj-concurrent-observations.test.js
node migration/tests/pg13-admin-talasanj-deadlock.test.js
node migration/tests/pg13-quote-mutation-privileges.test.js
node migration/tests/pg13-manual-quote-admin.test.js
node migration/tests/pg13-manual-provider-concurrency.test.js
node migration/tests/pg13-provider-handoff.test.js

echo "== Read-only post-migration verification =="
psqlx -f migration/041_stage_pricing_compatibility_preflight_read_only.sql

echo "PASS: pricing-only migration rehearsal completed; customer SMS OTP and auto-checkout migrations were not installed."
