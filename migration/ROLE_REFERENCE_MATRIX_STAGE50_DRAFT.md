# Stage 50 — PostgreSQL role reference matrix

Date: 2026-12-04
Branch: `mahgold-independent-backend-migration`
Verified branch head: `13931e140aec78e071c9cd6fcb379aa08e61ffb8`

## Confirmed host mapping

- Migration connection: `mahgoldi`
- Non-login object owner: `mahgoldi_mahgold_stage`
- Runtime API login: `mahgoldi_mahgold_api`

The actual Stage read-only preflight confirms the owner is NOLOGIN and non-privileged, the migration login is a direct member of the owner role, and the API login has no inherited memberships and does not inherit owner privileges.

## Migration reference inventory

Migration `001` creates the extension, schemas, tables and indexes. Migration `002` creates security triggers/functions. Migration `003` validates the host role contract, transfers object ownership to `mahgoldi_mahgold_stage`, and grants the restricted runtime privilege matrix to `mahgoldi_mahgold_api`.

Migrations `004`–`021` consistently transfer SECURITY DEFINER functions and related protected objects to `mahgoldi_mahgold_stage`, then selectively grant execution to `mahgoldi_mahgold_api`.

The previously audited exact reference counts across migrations `004`–`021` remain:
- 36 explicit `OWNER TO mahgoldi_mahgold_stage` transfers.
- 61 GRANT/REVOKE references to `mahgoldi_mahgold_api`.

No remaining migration uses the obsolete logical names `mahgold_owner` or `mahgold_api` as its role contract.

## Security assertions

The CI privilege regression checks:
- Owner role is NOLOGIN and has no elevated role attributes.
- API role is LOGIN and has no elevated attributes or role memberships.
- API has USAGE but no CREATE on `public` and `mahgold_private`.
- PUBLIC has no CREATE on either application schema.
- API has no direct DML on protected order/cart/inventory tables.
- Application tables and trigger functions are owned by the non-login owner.
- Default privileges do not expose future tables, sequences, or functions to PUBLIC.

Migration `003` now performs an explicit fail-closed check for PUBLIC CREATE on `public` and API CREATE on either application schema.

## Execution evidence

GitHub Actions run 540 passed both jobs:
1. Full existing PostgreSQL 13.23 and Node.js suite.
2. Dedicated non-superuser execution of migrations `001`–`021`, owner transfer checks, least-privilege assertions, and negative runtime DDL/SET ROLE tests.

https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47209880299

## Safety boundary

This matrix is evidence from read-only Stage metadata plus disposable CI. No SQL migration was executed on the actual Stage database. Production, main, the published storefront, Supabase, customer/order data, and payment configuration were not changed.
