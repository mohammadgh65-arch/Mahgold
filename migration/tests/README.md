# Isolated migration tests

These tests are intended only for a disposable PostgreSQL 13 database. They are not a migration approval and must never be pointed at the live store database.

## GitHub Actions

Workflow: `.github/workflows/mahgold-pg13-staging-tests.yml`

The workflow creates an ephemeral `postgres:13.23` service container, applies the schema and security-trigger drafts, creates CI-only `mahgold_owner` and `mahgold_api` roles, applies the runtime privilege draft, runs both SQL regression files, reapplies the migrations to check re-runnability, then runs the Node built-in test suite.

The database service uses temporary CI-only credentials and is destroyed with the job. No secrets, production endpoints, or Supabase credentials are used.

### If no workflow run appears

1. Open the repository on GitHub and select **Actions**.
2. If GitHub shows that Actions are disabled, open **Settings -> Actions -> General**, enable Actions for the repository, and save. Do not change repository secrets or deployment settings for this test.
3. Return to **Actions -> Mahgold isolated PostgreSQL 13 tests**.
4. Select **Run workflow**, choose branch `mahgold-independent-backend-migration`, and start the run.
5. Wait for the complete job. A successful result must show the PostgreSQL 13 checks, repeat-migration/idempotency checks, and Node tests all green.

The workflow also runs automatically on pushes that change files under `migration/**` or this workflow file on the migration branch. If the Actions tab still shows no workflow, verify that the workflow file is present on the selected branch and that repository Actions are enabled.

Do not run the draft SQL against the shared-hosting database as a substitute for this isolated CI run.

## What the SQL regression files check

`pg13-regression.sql`:
- Required core and private tables exist.
- Both identity columns remain `GENERATED ALWAYS`.
- A fresh schema contains no order rows.
- The distinct `admin_login` OTP purpose is accepted.
- OTP attempt count cannot exceed five.
- Direct insertion of a `paid` order is rejected.
- Updating an order to `paid` is rejected.
- Allowed pending -> awaiting_payment -> cancelled transitions work.
- Invalid pending -> completed transition is rejected.
- Order status history records the expected three events.

`pg13-guest-ownership-isolation.test.js`:
- Uses two independent PostgreSQL sessions and independent guest tokens.
- Guest A's idempotency key and stored response are not visible to Guest B.
- The original guest scope can replay its own durable response.
- Invalid, expired, and revoked guest scopes cannot resolve or replay.
- Request-body scope spoofing is ignored by the server-scope lookup contract.
- Persists only a 32-byte HMAC digest, never the raw bearer token.

`pg13-privileges-regression.sql`:
- Runtime role has only the required schema access.
- Storefront catalog SELECT is available.
- Orders, order items, cart and inventory do not receive runtime access.
- Required OTP, session, step-up, MFA-factor, recovery-code and rate-limit privileges are present.
- The administrator allow-list is readable but not writable by the runtime role.
- The runtime role has no DELETE on authentication tables and no application sequence privileges.
- Future tables, functions and sequences created by the owner do not grant privileges to PUBLIC by default.
- Customer role can be read but not inserted or updated.
- Rate-limit SELECT access is restricted to the columns used by the API.
- Runtime role cannot directly execute trigger functions.
- Runtime role attributes and role membership are constrained.
- Future functions created by the owner are not executable by PUBLIC by default.

All fixture writes in `pg13-regression.sql` are inside a transaction that ends with `ROLLBACK`. The privilege regression file is read-only.

## Hosting limitation

The CI role fixture runs with a temporary PostgreSQL superuser so it can create the test roles. This does **not** prove that the shared-hosting database account can create roles or transfer object ownership.

Before any host-side migration, the hosting account must be confirmed to have the required role-administration and ownership capabilities. In particular, the migration session must be able to assume `mahgold_owner`, and that role must have `CREATE` on the target database and `public` schema. The runtime `mahgold_api` role must never receive `CREATEROLE`, `CREATEDB`, or superuser privileges. The runtime privilege SQL checks the ownership prerequisites and aborts before changing ownership if they are missing.

## Status

The workflow file and SQL regression tests are committed to the migration branch. The latest commit had no visible GitHub Actions run or commit status when checked, so no successful CI execution is claimed. A visible green workflow run is required before treating these checks as passed.

## Stage 21 guest scope boundary

The guest scope schema and contract are review-only. The CI test uses random 256-bit tokens and an ephemeral test HMAC key; it does not implement or prove production cookie middleware, CSRF defenses, or API authorization. See `migration/GUEST_SCOPE_OWNERSHIP_REVIEW_DRAFT.md`. A successful CI run is required before accepting the SQL contract, and HTTP/API implementation remains a separate gate.

## Stage 22–24 pricing, quote freshness, and shipping contracts

- `api-v2/pricing.test.js` covers exact quote freshness boundaries: five minutes old and one minute future are accepted inclusively; values one millisecond beyond either boundary are rejected. Zero prices, invalid timestamps, and source/live mismatches are rejected.
- `pg13-pricing-regression.sql` compares representative recovered formula vectors against PostgreSQL 13 NUMERIC. These are migration-authored cross-engine vectors, not source-trigger golden vectors; see `PRICING_STAGE22_PARITY_DECISION_DRAFT.md`.
- `pg13-shipping-contract.sql` uses a temporary table to verify zero-fee compatibility, nonnegative shipping, and total = subtotal + shipping. It changes no application rows.
- Shipping remains zero until an approved server-side policy is supplied. See `SHIPPING_POLICY_STAGE24_REVIEW_DRAFT.md`.
- Quote freshness tests do not imply that a quote ingestion route, monotonic update guard, or atomic product repricing path exists. See `QUOTE_FRESHNESS_STAGE23_REVIEW_DRAFT.md`.


## Stages 27–31 — transaction resilience and release gates

- `api-v2/transaction.test.js` covers deadlock/serialization-only retry, bounded attempts, rollback, client release, and no retry for ordinary constraint errors. The retry utility is not yet wired to checkout routes.
- `pg13-multi-product-lock-order.test.js` uses two independent PostgreSQL sessions with opposite product input order and verifies canonical UUID lock ordering.
- `pg13-atomic-order-transaction.test.js` verifies order/item/reservation/status-event atomicity, rollback after a constraint failure, and immutable item snapshots.
- `pg13-idempotent-atomic-checkout.test.js` verifies same-key concurrent replay, changed-payload conflict, exactly-once inventory reservation, and rollback of the idempotency claim after failure.
- `pg13-idempotency-retention.sql` asserts durable key/fingerprint/response schema and deliberately rejects unreviewed TTL/purge mechanisms. No cleanup schedule is implemented until retention policy approval.
- `pg13-privileges-regression.sql` additionally checks ownership of application tables and trigger functions by non-login `mahgold_owner`.
- Workflow reruns shipping arithmetic and idempotency-retention checks after migration reapplication, alongside the full PostgreSQL 13.23 and Node.js test suites.

These tests prove only the tested database contracts. They do not prove an HTTP checkout implementation exists; all order/cart/inventory write routes remain 501 and production remains untouched.
