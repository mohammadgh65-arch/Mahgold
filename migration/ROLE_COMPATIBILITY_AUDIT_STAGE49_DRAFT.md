# Stage 49 — PostgreSQL 13 Role Compatibility Audit

Date: 2026-12-04
Branch: `mahgold-independent-backend-migration`
Verified branch head: `13931e140aec78e071c9cd6fcb379aa08e61ffb8`

## Scope and evidence

This audit covers the cPanel PostgreSQL role preflight supplied by the operator and the full SQL migration chain `001`–`021`. It also records the dedicated non-superuser CI job.

No live Stage migration was executed. Production, `main`, the published storefront, Supabase, and customer/order/payment data remain untouched.

## Actual Stage role preflight

The operator executed `migration/000_stage_role_preflight_compact_read_only.sql` while connected to `mahgoldi_mahgold_stage`:

| Property | Observed value |
|---|---|
| PostgreSQL | 13.23 |
| Database | `mahgoldi_mahgold_stage` |
| Connected login | `mahgoldi` |
| Database owner | `mahgoldi_mahgold_stage` |
| Owner LOGIN | false |
| Owner SUPERUSER / CREATEDB / CREATEROLE / REPLICATION | all false |
| `mahgoldi` member of owner | true |
| Membership ADMIN OPTION | false |
| Membership grantor | `postgres` |
| Runtime role | `mahgoldi_mahgold_api` |
| Runtime LOGIN | true |
| Runtime SUPERUSER / CREATEDB / CREATEROLE / REPLICATION | all false |
| Runtime inherited memberships | none |
| Runtime inherits owner privileges | false |
| Runtime database CONNECT | true |
| Runtime public schema USAGE / CREATE | true / false |
| PUBLIC and runtime public-schema ACL | USAGE only |

The earlier read-only owner preflight also confirmed the owner role has database CREATE and public-schema CREATE, and the hosting provider granted public-schema CREATE to the owner on this isolated Stage database. The public schema's PUBLIC CREATE privilege was absent in the operator's compact ACL output.

## Role mapping used by migrations

| Purpose | Exact host role |
|---|---|
| Non-login owner of application objects | `mahgoldi_mahgold_stage` |
| Runtime Node API | `mahgoldi_mahgold_api` |
| Migration connection | `mahgoldi` |

Migrations `003`–`021` consistently use these exact role names. Migration `003` checks role attributes and migration-session membership before ownership transfers. It revokes schema CREATE from the API and now fails closed if PUBLIC still has CREATE on `public` or the API can CREATE in either application schema.

## Non-superuser PostgreSQL 13.23 validation

GitHub Actions run 540 completed successfully:

- The dedicated job provisioned the cPanel-shaped owner/API roles and a separate non-superuser migration login that was only a member of the owner role.
- Migrations `001`–`021` all executed successfully as that non-superuser login.
- The privilege regression confirmed application-object ownership by `mahgoldi_mahgold_stage`.
- The runtime API could not create a table and could not `SET ROLE` to the owner.
- The full existing PostgreSQL/Node test job also completed successfully.

Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47209880299

The disposable PostgreSQL 13.23 CI run also created `pgcrypto` successfully as the non-superuser owner member. This proves the extension path in the CI image, not its availability/trust configuration on the cPanel host.

## Remaining Stage gate

Run the new read-only query `migration/000_stage_extension_preflight_read_only.sql` on the actual Stage database. It reports whether `pgcrypto` is installed, available, and trusted, and rechecks owner CREATE privileges. This is the final host capability check before preparing the Stage-only installation package.

## Decision

**Role compatibility: validated for the observed cPanel role model and PostgreSQL 13.23 CI.**

**Live Stage installation: not yet authorized or performed.** The Stage extension preflight is still pending. No migration package should be run against the live database until the extension check, package guard review, backup/restore plan, and explicit operator approval are complete.
