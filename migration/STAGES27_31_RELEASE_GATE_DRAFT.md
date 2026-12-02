# Stages 27–31 — transaction resilience and migration release gates

Status: implementation/test/documentation work on the development branch only. Not production-ready.

## Stage 27 — bounded deadlock and serialization retry

Implemented `api-v2/transaction.js`:
- Retry only SQLSTATE `40P01` (deadlock_detected) and `40001` (serialization_failure).
- Three attempts by default; hard maximum five.
- Exponential capped delay with jitter; injectable sleep/random for deterministic tests.
- Roll back failed transaction and always release the acquired client.
- Never retry ordinary validation, check, foreign-key, or unique-constraint errors.

Critical integration requirement: transaction callback must be replay-safe. No email, SMS, payment, courier or other external side effect may execute inside the retry callback. Use post-commit dispatch or a separately reviewed transactional outbox. The helper is not yet wired to checkout because no checkout route exists.

## Stage 28 — atomic order/stock contract revalidation

Existing disposable PostgreSQL tests collectively cover:
- Opposite cart order across two sessions, normalized UUID lock ordering.
- Conditional stock decrement and oversell prevention.
- Atomic order + item snapshot + reservation + initial status event.
- Rollback after a late check-constraint failure.
- Immutable item snapshots after later catalog edits.
- Same-key concurrent checkout: exactly one create and one replay.
- Different fingerprint conflict and rollback of the idempotency claim.

These are SQL transaction-contract tests. There is still no order HTTP route or production checkout implementation.

## Stage 29 — idempotency retention

The schema retains the idempotency key, fingerprint and response on the order record and uses a partial unique index for non-null keys. Orders have soft archive/delete markers.

No automatic TTL or purge routine is introduced. This is deliberate: no approved retention duration or privacy/legal policy was supplied. Deleting a key too early could allow a delayed retry to create a duplicate order. A future retention job must preserve replay guarantees and be reviewed for order history, refunds, disputes, audit and data minimization before implementation.

A read-only PostgreSQL regression checks the index and required columns and fails if an unreviewed expiry/purge mechanism appears.

## Stage 30 — least-privilege ownership audit

The PostgreSQL regression now checks that all application tables and trigger functions are owned by `mahgold_owner`, which must be NOLOGIN and non-privileged. Existing assertions continue to verify:
- `mahgold_api` has no role memberships, DDL, sequence privileges, order/cart/inventory DML or direct trigger-function EXECUTE.
- Public registration cannot set/promote `app_users.role`.
- Private authentication tables have only the explicitly granted access.
- Default privileges do not expose future tables, sequences or functions to PUBLIC.

The migration file remains a draft and has only been applied to the disposable CI database.

## Stage 31 — integrated regression and rerun gate

The workflow:
1. Creates a fresh PostgreSQL 13.23 service.
2. Applies schema, security triggers and runtime privileges.
3. Runs schema, arithmetic, pricing, shipping, privilege and idempotency retention assertions.
4. Reapplies migrations to test idempotent/re-runnable DDL.
5. Runs the Node.js unit/HTTP suite, including transaction retry tests.
6. Runs two-session inventory, idempotency, reservation, lock-order, atomic checkout, customer ownership and guest isolation tests.

A green run is necessary but not sufficient for release. It does not certify source pricing-trigger parity, API checkout authorization, provider delivery, hosting configuration, backup restore, or production readiness.

## Release boundary

No changes to `main`, Supabase, production PostgreSQL, cPanel, live domain, published storefront, customer records, payment gateway, or live pricing provider are performed or authorized by these stages. Do not deploy or connect the storefront until remaining business APIs and end-to-end security reviews are complete.
