# Mahgold — Server-Authoritative Pricing Contract Decision

Date: 2026-12-08
Branch: `mahgold-independent-backend-migration`
Decision status: DESIGN BASELINE / NOT IMPLEMENTED / NOT DEPLOYED

## 1. Purpose

Close the pricing contract before any storefront catalog cutover. This document consolidates the recovered historical SQL/backup evidence and the current independent API gaps. It does not authorize database writes, quote ingestion, automatic repricing, checkout, payment, or deployment.

## 2. Evidence and limits

- The historical database pricing function bodies and trigger definitions were recovered from an encrypted backup restored only into disposable PostgreSQL 13.23 CI. No live database was queried.
- The historical formula for eligible automatic jewelry is: gold base = weight × 18k quote × (karat / 18); labor depends on `labor_mode` (`percent`, `per_gram`, `fixed`); seller profit is applied to gold base + labor; commission is applied to gold base + labor + seller profit; VAT is 10% of labor + seller profit + commission; final price is rounded to whole Toman.
- Historical source columns have typmods: weight NUMERIC(12,3), quote NUMERIC(18,2), karat NUMERIC(5,2), labor value NUMERIC(14,4), seller profit and commission percentages NUMERIC(8,4). The recovered PL/pgSQL intermediate variables are unconstrained NUMERIC.
- PostgreSQL 13.23 arithmetic parity run #47326551510 passed 4/4 covered vectors. This validates those vectors and casts only; it is not complete trigger, transaction, boundary, or checkout parity.
- Synthetic trigger runtime run #47328632560 passed for the restored backup snapshot. It showed that quote-source-only UPDATE does not fire the snapshot's quote trigger (its UPDATE OF list is price_toman, observed_at, is_live), while zero quote insertion with auto products fails and rolls back through the product trigger.
- The restored backup trigger declarations differ from the earlier historical migration. Neither declaration should be copied blindly into a new migration.
- Existing `pricing.js` is a pure BigInt-backed calculator; it is not integrated into complete product-save, quote-ingestion, catalog, or checkout transactions.
- Current public catalog omits `pricing_mode`; public settings intentionally omit financial markup. Admin product request validation accepts only a subset of the pricing fields, and migration 012 rejects automatic pricing. Checkout migrations 005/006 fail closed for automatic pricing.
- The legacy browser `computedPrice()` formula based on `default_markup_percent` is not the recovered database formula. In particular, do not equate `default_markup_percent` with `seller_profit_percent` without authoritative business evidence.

## 3. Contract decisions

### 3.1 Canonical displayed and transactional price

- `products.price_toman` remains the single canonical whole-Toman unit price consumed by public catalog display and any future order-item snapshot.
- The browser must not independently calculate a sellable price from quote, weight, karat, or a public markup setting.
- Public catalog must return the persisted canonical `price_toman` and a non-sensitive pricing state/provenance projection sufficient to explain availability (for example: manual vs automatic, current vs unavailable, last successful calculation timestamp, quote observation timestamp). Exact names/types must be fixed in API schema and tests before frontend integration.
- Public responses must never expose `markup_percent`, `seller_profit_percent`, `commission_percent`, internal formula inputs, admin audit data, secrets, or private provider diagnostics.
- An automatic product with no valid fresh quote or no verified successful calculation must not be presented as a freshly priced sellable item. Keep the existing fail-closed behavior until a complete implementation is tested.

### 3.2 Historical formula and private configuration

- Automatic calculation must use the recovered historical formula and source-compatible decimal inputs, not the simplified browser formula.
- Keep labor mode/value, seller profit, commission, VAT and any other financial configuration private to the admin/API/database boundary.
- Add a dedicated admin-only read/write contract for financial pricing configuration, protected by admin session, CSRF, action-scoped MFA step-up, input typmod validation and an audit record.
- Do not expose a public `default_markup_percent` field as a workaround.
- The business meaning and mapping of legacy `default_markup_percent` to historical `seller_profit_percent` is **unresolved**. No migration or automatic conversion may assume they are equivalent. Preserve existing stored prices until an owner-approved mapping or explicit per-product configuration is available.

### 3.3 Authoritative calculation and transaction boundary

- PostgreSQL's recovered source-compatible function/trigger path is the final authority for persisted automatic prices. JavaScript `pricing.js` may provide pre-validation and explanatory output, but it must not be allowed to persist a value that disagrees with PostgreSQL.
- Product save, quote ingestion and automatic repricing must execute in a single database transaction with deterministic lock ordering. A failed quote validation or any affected product repricing must roll back the quote mutation and all product price updates.
- Quote changes that alter `source` or `is_live` must be handled deliberately. Tests must cover each field independently; source-only changes must not silently leave stale prices.
- The exact trigger event list must be chosen from recovered source behavior plus the intended corrected source-change semantics, then documented. Do not copy the backup's source-omitting UPDATE OF list or the earlier migration's broader list without explicit tests.
- Reject zero/non-positive gold quotes for auto repricing. A quote mutation that would make any eligible product invalid must fail atomically; do not partially update products.
- Use source-compatible PostgreSQL NUMERIC typmods for persisted inputs and preserve unconstrained NUMERIC intermediate arithmetic where the recovered functions do so. Avoid IEEE-754 Number conversion for financial values.

### 3.4 Admin product mutation

- Manual products may continue using an explicitly supplied canonical `price_toman`, subject to existing validation and audit.
- Automatic product creation/update remains rejected until the required financial inputs, protected admin contract, database function, migration dependencies and transaction tests are all present.
- The API must not silently default a missing `pricing_mode` to manual.
- Product/category validation must enforce the approved storefront allow-list: انگشتر، گردنبند، دستبند، النگو. Other historic database values may remain in stored records but must not be newly exposed as storefront categories without owner approval.

### 3.5 Checkout and payment

- Checkout remains disabled/fail-closed. No connected-database checkout test is permitted.
- If checkout is later authorized, it must read the canonical persisted `price_toman` within the same transaction that locks/validates cart products and writes immutable order-item price snapshots. It must not trust a browser-supplied unit price or independently re-run a different formula.
- Payment remains disabled. No payment gateway, paid status, or mark-paid behavior is in scope.
- The two test orders and dependent history are excluded from migration.

## 4. Migration dependency gate

- Installer `900_stage_install_001_021_REVIEW_ONLY.sql` currently covers 001–021 only.
- Draft 023 is the atomic repricing candidate; 024 defines the manual gold quote function; 025 defines provider handoff authorization. API quote routes depend on 024/025 functions.
- Do not append or execute 023–025 until each migration has independent PostgreSQL 13 apply/re-apply/rollback and dependency tests, then a reviewed ordered installer plan. Actual cPanel Stage schema state remains unverified.
- No migration in this document is approved for a real database.

## 5. Required implementation/test sequence

1. Freeze public response schema and private admin financial-config schema; explicitly document the unresolved legacy markup mapping.
2. Add isolated tests for manual/automatic mode validation, missing fields, exact NUMERIC typmods, all labor modes, quote freshness/source/live combinations, category allow-list and rounding boundaries.
3. Add PostgreSQL 13.23 synthetic transaction tests for insert/update of quote `price_toman`, `observed_at`, `is_live`, and `source` independently; prove affected auto products recalculate and failures roll back all writes.
4. Add concurrent quote/product update tests and deterministic lock-order/deadlock tests.
5. Add admin MFA/CSRF/audit tests for financial configuration and product pricing mutations.
6. Add public catalog tests proving canonical `price_toman` and safe provenance are returned while all private financial inputs are omitted.
7. Only after steps 1–6 pass, wire catalog and admin product APIs. Do not integrate checkout in this stage.
8. Keep the storefront unchanged visually. Replace browser-side automatic price calculation only when the server response contract is live on isolated Stage and verified.

## 6. Explicit non-goals

No production/main/Cloudflare/DNS/Supabase/real DB changes; no Stage deployment; no live quote mutation; no customer/order/payment data access; no checkout execution; no payment enablement; no UI redesign; no migration of the two test orders.

## 7. Exit criteria

This design stage is complete. The pricing implementation stage may begin only when the contract schema is fixed in code/tests and the migration/test plan above can be executed in disposable PostgreSQL 13.23 CI. The live Stage database must not be assumed to contain migrations 023–025.


## 8. Frozen API contract — implementation increment 1

### Public catalog product projection

`GET /api/products` returns the existing product display fields plus:
- `pricing_mode`: `manual`, `auto`, or `unknown` (unknown database values fail closed);
- `pricing_status`: `manual` for explicitly manual rows; otherwise `unverified`;
- `pricing_verified`: true only for an explicitly manual product with a positive whole-Toman price. This is a price-integrity flag only; it does not mean checkout or order creation is enabled.

The projection is a strict allow-list. It never returns seller profit, commission, labor value/mode, VAT, markup, or arbitrary database columns. Automatic pricing is always marked unverified until provenance/atomic repricing is implemented and certified. This status is a safety gate, not a claim that the stored auto price is current. No `is_purchasable` field is returned, and checkout remains governed by its separate fail-closed gate.

Public categories and product filters are restricted to the approved names/slugs:
- انگشتر / `rings`
- گردنبند / `necklaces`
- دستبند / `bracelets`
- النگو / `bangles`

### Private financial configuration shape (not yet an endpoint)

The future admin-only per-product financial configuration body has exactly these fields, all decimal values represented as strings:
`labor_mode` (`percent|per_gram|fixed`), `labor_value` (NUMERIC(14,4)), `seller_profit_percent` (NUMERIC(8,4)), `commission_percent` (NUMERIC(8,4)), and `vat_percent` (NUMERIC(8,4), fixed at 10 for formula version 1).

No `default_markup_percent` or `markup_percent` alias is accepted. This validator is pure and is not mounted as an HTTP route. The existing admin product API remains manual-only, requires an explicit `pricing_mode: manual`, and the database still rejects automatic writes. A protected read/write route and database audit function require a separately reviewed migration and MFA/CSRF integration.

## 9. Implementation evidence — increment 1

- Public catalog implementation and tests are in `migration/api-v2/catalog.js` and `catalog.test.js`. The response contains an explicit price verification state, not a purchase/checkout authorization flag.
- Admin product/category validation is in `admin-business.js`: product writes are explicit manual-only; category writes are limited to the four approved categories.
- The future private per-product financial configuration shape is validated by pure `pricing-contract.js`; no HTTP endpoint, database function, or persistent mutation is implemented yet.
- GitHub Actions run #873 (`47930521131`) passed on `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`: Node 257/257 and both PostgreSQL 13.23 jobs passed in disposable CI.
- Important remaining discrepancy: draft migration 023 still includes the broader recovered legacy jewelry category set in its auto-product repricing loop. It must be reconciled with the approved storefront taxonomy and reviewed before any execution; the API/public catalog allow-list does not retroactively alter historical database rows.

- Additional browser verification: workflow #214, run ID `47930521177`, same tested code commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`, completed successfully; Chromium admin/payment-safety E2E 4/4 passed. This is CI browser evidence only, not a live-host deployment.


## 8. Quote mutation boundary and category-scope reconciliation — 2026-12-08

**Review result: mutation paths are function-gated in the proposed privilege model; no generic quote trigger is required for the current design.**

Source review of the draft SQL establishes:

- Migration 003 grants the runtime API role `SELECT` on `public.market_quotes` but no direct `INSERT`, `UPDATE`, or `DELETE` privilege. It revokes inherited table privileges before applying the explicit grant matrix.
- Migration 022's Talasanj ingestion function is `SECURITY DEFINER`; migration 023 replaces it with the atomic quote/history/repricing implementation and grants the runtime role EXECUTE on that function.
- Migration 024's manual quote function is `SECURITY DEFINER`, requires an authenticated admin session plus one-use `market_quotes.write` step-up, and calls the shared repricer in the same transaction.
- Migration 025 authorizes a one-observation provider handoff; it does not itself mutate the quote. The subsequent provider ingestion consumes that authorization while performing the quote mutation and repricing.
- Therefore, the intended independent-backend mutation surface is the three explicit database functions, not arbitrary table UPDATE statements. Source and `is_live` are written together by those functions, and both Talasanj ingestion and manual quote update explicitly invoke repricing. A generic trigger should not be added merely to compensate for the historical backup's narrower UPDATE OF list.
- This conclusion depends on migration 003's privilege model actually being included and applied before these functions are exposed. The installer 900 does not include 023–025, and the live Stage schema/ACLs remain unverified. No claim is made that these functions currently exist on Stage.

**Category decision: preserve two distinct allow-lists; do not silently narrow historical repricing.**

- The four approved storefront categories remain the only categories returned/accepted by the public catalog and new admin category/product mutations.
- Migration 023's 11-category repricing allow-list matches the recovered historical database pricing function. It is an internal calculation eligibility set for already-stored auto-priced products, not a storefront navigation/category exposure list.
- Do not change the 11-category historical repricing set to four solely because the storefront exposes four categories; doing so could leave existing hidden/legacy auto-priced records with stale persisted prices. Conversely, do not expose the additional historical categories through the storefront or new admin writes.
- This separation is a compatibility decision, not approval to add or display any extra storefront category. Revisit only if an owner-approved data-retention/legacy-product policy explicitly excludes those records from pricing.

**Required implementation tests before migration approval:**

1. Verify the API role cannot directly INSERT/UPDATE/DELETE `market_quotes`, while it can execute only the intended quote functions.
2. Execute each quote mutation function in disposable PostgreSQL 13.23 and assert quote, history, product price, provenance, provider/manual audit and consumed authorization remain transactionally consistent.
3. Independently exercise changes to `price_toman`, `observed_at`, `source`, and `is_live` through the supported mutation functions; assert the expected repricing/eligibility behavior.
4. Force a late product/provenance/audit failure and assert the quote, history, all product prices and one-use authorization consumption roll back together.
5. Exercise concurrent Talasanj/manual operations and verify advisory-lock serialization, deterministic product UUID lock order, no duplicate history/provenance and no stale observation overwrite.
6. Include fixtures for all 11 historical internal repricing categories and assert that only the four approved categories are exposed by the public catalog/new admin mutation contract.

No SQL was executed. No database, host, deployment, production branch, live storefront, customer/order data, secrets, or payment settings were changed.
