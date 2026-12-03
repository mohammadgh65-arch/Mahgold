# Stage 49 — PostgreSQL 13 Role Compatibility Audit (Draft)

Date: 2026-12-04
Branch: `mahgold-independent-backend-migration`
Audited base commit: `7851d987fad95ed01f3cc9e22b3e90cec3adf237`

## Scope and evidence

The complete SQL set `migration/001_*` through `migration/021_*` was retrieved from the active branch and scanned for role references, ownership transfers, grants/revokes, SECURITY DEFINER functions, and PostgreSQL-specific constructs.

The branch head was independently checked and still points to the audited base commit above. CI run 476 (workflow `Mahgold isolated PostgreSQL 13 tests`) completed successfully on that commit. Its job used a disposable PostgreSQL 13.23 service and a CI-only role fixture.

This is a repository audit only. No live database was contacted or changed; no migration was executed on Stage or Production.

## Confirmed host role mapping

| Purpose | Host role |
|---|---|
| Stage database owner | `mahgoldi_mahgold_stage` |
| Node API runtime | `mahgoldi_mahgold_api` |
| phpPgAdmin connection reported by the operator | `mahgoldi` |

The repository currently uses the unprefixed logical names `mahgold_owner` and `mahgold_api`.

## Role references across migrations 001–021

- `001_initial_schema_pg13_DRAFT.sql`: no explicit role-name references. Creates the extension, schemas, tables and indexes; intentionally grants no privileges.
- `002_security_triggers_pg13_DRAFT.sql`: defines trigger/security functions; comments defer ownership and explicit execution grants until roles exist.
- `003_runtime_privileges_pg13_DRAFT.sql`: defines the role contract and performs the bulk ownership transfer and runtime privilege matrix. It explicitly requires `mahgold_owner` to be NOLOGIN and `mahgold_api` to be LOGIN, without elevated attributes or role memberships.
- `004`–`010`: transfer SECURITY DEFINER function ownership to `mahgold_owner`; revoke PUBLIC/runtime execution and selectively grant execution to `mahgold_api`.
- `011`: transfers the inventory reconciliation view, audit table and admin function to `mahgold_owner`; selectively grants the function to `mahgold_api`.
- `012`–`017`: transfer admin audit tables/functions to `mahgold_owner`; selectively grant the intended admin function to `mahgold_api`.
- `018`–`020`: transfer public-media and admin-order functions to `mahgold_owner`; selectively grant execution to `mahgold_api`.
- `021`: transfers admin login credential table to `mahgold_owner`; grants only SELECT and UPDATE to `mahgold_api`.

All 21 files are present. The role mismatch is systemic, not isolated to Migration 003.

## Blocking compatibility findings

### P0 — The current role contract does not match cPanel names

Migration 003 looks up `mahgold_owner` and `mahgold_api`. The real Stage roles are `mahgoldi_mahgold_stage` and `mahgoldi_mahgold_api`. As written, Migration 003 stops at its required-role checks on the actual Stage database. Later migrations also contain literal `OWNER TO mahgold_owner` and grants/revokes against `mahgold_api`; changing only Migration 003 would not fix the chain.

### P0 — Do not blindly map the database-owner role to the owner contract

Migration 003 requires the owner role to be NOLOGIN and requires the migration session to be superuser or a member of that role. The host database owner is known, but its `rolcanlogin` state and the migration connection's exact ability to assume that role must be taken from the complete live Preflight result before any ownership transfer is approved.

If the actual database-owner role is LOGIN, it must not simply be accepted as equivalent to the intended non-login owner. Do not issue `ALTER ROLE ... NOLOGIN`, transfer ownership, or create/alter memberships until the cPanel consequences and required privileges are confirmed. The existing read-only Preflight includes fields for the actual owner's login/elevated attributes and the connected user's membership/admin option/grantor.

### P1 — CI currently validates only synthetic, unprefixed role names

The CI fixture `migration/tests/pg13-role-fixture.sql` creates `mahgold_owner` and `mahgold_api`. The privilege regression also asserts those names. This is appropriate for isolated tests but does not validate cPanel-prefixed role resolution or the host's ownership/membership constraints. A green CI result therefore proves PostgreSQL 13 behavior under the synthetic fixture, not compatibility with the actual Stage roles.

### P1 — Explicit schema CREATE revocation should be defensive

Migration 003 revokes CREATE on `public` from PUBLIC and revokes all on `mahgold_private` from PUBLIC, then grants schema USAGE to the API. It does not explicitly revoke schema CREATE from the API role itself. The latest Stage audit reported the API currently has no CREATE on `public`, but the migration should enforce the intended invariant directly by revoking CREATE from the runtime role on both schemas before granting USAGE. The isolated CI fixture does not reveal this gap because its runtime role starts without such direct grants.

### P1 — Ownership/grant execution must be validated as one ordered chain

Migration 003 transfers schema/table/function ownership and sets default privileges. Migrations 004–021 subsequently create or replace privileged functions and transfer their ownership. Any role-binding fix must update the entire chain, its test fixture, and privilege assertions together. Partial string replacement is unsafe.

## PostgreSQL 13 compatibility observations

- The audited DDL uses identity columns and other syntax supported by PostgreSQL 13.
- CI 476 ran against the PostgreSQL 13.23 service and passed all listed schema, migration, privilege, regression, concurrency, and Node tests.
- This does not substitute for a host-specific role/ACL test. The CI fixture is deliberately different from cPanel.
- The extension creation in Migration 001 and ownership changes in Migration 003 must be tested under the actual Stage migration principal, not inferred from a CI superuser run.

## Required remediation sequence

1. Preserve the current branch head and keep Production/main/storefront untouched.
2. Obtain the complete, current read-only Preflight result from the actual Stage database, especially:
   - actual owner `rolcanlogin`, `rolsuper`, `rolcreatedb`, `rolcreaterole`, `rolreplication`;
   - whether the migration connection is a member of the actual owner role, including admin option and grantor;
   - actual API login/elevated attributes, memberships, owner inheritance, schema CREATE/USAGE and ACLs.
3. Choose the supported ownership model based on those facts. If cPanel cannot provide a dedicated NOLOGIN owner and the migration principal cannot safely assume it, stop and request a hosting-side role provision rather than weakening the contract.
4. Implement a single consistent role-binding strategy across Migrations 003–021 and the CI role fixture/assertions. Do not hard-code an unverified login-capable owner as the security owner.
5. Explicitly enforce no runtime schema CREATE, no unintended role memberships, no direct DML on protected order/cart/inventory tables, and only function-level EXECUTE grants required by the API.
6. Run the full PostgreSQL 13.23 CI suite on the resulting commit.
7. Only after CI and role/ACL review, perform a separately approved, read-only Stage preflight. Do not execute migrations until that gate passes.

## Current decision

**NOT READY for execution on Stage.** The current migrations are review drafts, and their role names do not match the host. No SQL migration was changed or run as part of this audit. Production, `main`, the published storefront, customer records and payment configuration remain untouched.
