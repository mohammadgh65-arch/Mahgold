# Stage 43G — Product numeric input validation (DRAFT)

**Status: development implementation and isolated CI verification complete; not release-approved.**

## Scope

Harden the independent API and its SECURITY DEFINER product-write function so product numeric inputs are rejected consistently before they can be rounded, truncated, or represented imprecisely.

No live or staging database was changed. The edits affect only this development branch and disposable PostgreSQL CI.

## Findings from Stage 43F / existing code

1. `numeric-typmod.js` already emulated PostgreSQL NUMERIC assignment rounding and overflow, but it was not integrated into the product API route.
2. The product API route accepted JavaScript Number values for weight and karat, then serialized them to JSON. It did not reject over-scale values before calling SQL.
3. The SQL product-write function already checked plain-decimal syntax and scale for weight and karat, but its validation happened after the HTTP layer and could return a less precise error to the caller.
4. The SQL product-write function allowed manual `price_toman` up to BIGINT max, while the API accepted only JavaScript safe integers. This was an inconsistent application contract.
5. The product-write SQL function imposes a stricter weight ceiling of 999999999 than the raw NUMERIC(12,3) typmod maximum 999999999.999. The API must mirror the function's stricter application ceiling.

## Implemented in development branch

- Added `isExactNumericTypmodInput` to `migration/api-v2/numeric-typmod.js`. It accepts only plain decimal notation, rejects excess fractional digits without silently rounding, and checks precision overflow using the existing BigInt Decimal implementation.
- Integrated exact scale/range checks into `admin-business.js` for:
  - weight: NUMERIC(12,3), application ceiling 999999999;
  - karat: NUMERIC(5,2), application range (0,24].
- Tightened the database product-write function's manual price ceiling to 9007199254740991, matching the API's safe-integer contract.
- Tightened the atomic Talasanj quote-ingestion function to reject provider quotes above 9007199254740991; added a rollback/no-history-change regression for that boundary while preserving the separate calculated-product overflow test.
- Added unit and HTTP tests for excess scale, precision/application ceiling, and the valid upper boundary.
- Added PostgreSQL integration tests for direct SQL-function calls with over-scale weight/karat, weight above the application ceiling, and manual prices at/above the JavaScript safe-integer boundary.

## Review of adjacent numeric write paths

The development-branch audit also inspected the other API paths that accept numeric values:
- `talasanj.js` accepts provider prices only as positive JavaScript safe integers; `talasanj-sync.js` forwards the canonical decimal string to the SQL ingestion function. The SQL function is now being aligned to independently require a whole-Toman value within the same safe-integer ceiling.
- `customer-business.js` and `guest-business.js` accept only integer quantities from 1 through 99. They do not accept client-supplied unit prices or order totals.
- `money.js` uses BigInt for quantity multiplication and total addition, and exposes a separate safe-integer conversion guard.
- `catalog.js` is read-only for products and quotes.

This is a source review of the listed routes, not proof that no alternate privileged database writer exists. The live Worker-to-database integration is not implemented, so that boundary remains separately gated.

## Required CI acceptance

The full `.github/workflows/mahgold-pg13-staging-tests.yml` workflow must pass on the final Stage 43G commit. It applies the DRAFT SQL only to disposable PostgreSQL 13.23 and runs the API unit and PostgreSQL integration tests.

The separate pricing parity workflow must remain green; it verifies the Stage 43F arithmetic boundary.

## Remaining Stage 43G checks

- Confirm the new helper is actually used by the route and tests.
- Confirm API-level invalid requests return HTTP 400 without reaching the mutation SQL function.
- Confirm direct runtime-role SQL calls cannot bypass scale/range/safe-integer checks.
- Review every other write path for numeric payloads; do not assume product creation is the only numeric writer.
- Check for any existing direct SQL or migration import paths that can bypass the admin function.
- Document accepted input forms and reject ambiguous scientific notation / implicit floating-point conversions.

## CI evidence

- Full PostgreSQL 13.23 + Node.js workflow: run #645, successful.
- Both jobs passed: `pg13-and-node-tests` and `pg13-non-superuser-migration`.
- The run includes the Stage 41 product mutation integration test, API unit suite, draft migration re-runs, least-privilege checks, and all later PostgreSQL integration regressions.

## Safety gate

Automatic pricing remains disabled and `auto_pricing_parity_unverified` remains fail-closed. Migration 022/023 remain drafts. No Production, actual Stage, Supabase, Cloudflare, DNS, secrets, or published storefront changes are authorized by this work.
