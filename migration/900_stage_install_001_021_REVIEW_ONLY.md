# Stage-only installer package (review required)

Installer: `migration/900_stage_install_001_021_REVIEW_ONLY.sql`

## Scope

- Target database is hard-coded and guarded as `mahgoldi_mahgold_stage`.
- PostgreSQL 13 is required.
- The login must be `mahgoldi`, a non-superuser member of `mahgoldi_mahgold_stage`.
- The script executes `SET ROLE mahgoldi_mahgold_stage` before any migration DDL. This ensures tables, sequences, and SECURITY DEFINER functions are owned by the NOLOGIN owner role, not by the login role.
- It checks the verified cPanel role attributes, database owner, database/schema CREATE, API restrictions, PUBLIC CREATE revocation, absence of the private schema, and zero pre-existing application relations/routines before the first DDL.
- It verifies PostgreSQL 13 core SHA-256 and UUID support. It does not install or require pgcrypto.
- It contains migrations 001 through 021, in order, and no data import.
- Payment remains disabled. No customer accounts, orders, payment records, or production data are inserted or changed.

## Execution

1. Do not execute this file against production. The hard guard rejects every database except `mahgoldi_mahgold_stage`.
2. Connect to the Stage database in phpPgAdmin as `mahgoldi`.
3. Review the complete SQL file before execution.
4. Submit the complete file as one SQL script so the `SET ROLE` session state is retained across all 21 migration transactions.
5. The script prints a preflight-passed notice before applying the first migration.
6. If any statement errors, stop. Do not proceed to API cutover, auth migration, media migration, or customer data transfer. Inspect the first error and the committed migration boundary before retrying.

## Verification

The exact installer was executed in CI against a disposable PostgreSQL 13 database named `mahgoldi_mahgold_stage`, with cPanel-shaped roles and ACLs. CI verifies that all application relations and private functions are owned by `mahgoldi_mahgold_stage`, that the runtime API cannot CREATE in either schema or assume the owner role, and that pgcrypto remains absent.

This is a reviewed Stage package, not authorization to execute it. No real Stage or production database has been modified by this package.
