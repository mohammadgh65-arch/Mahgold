# Automatic pricing reconciliation and repricing gate

**Status: REVIEW-ONLY DRAFT. No database or storefront changes.**

## Why quote-driven repricing is not implemented yet

The current migration branch does not contain the source pricing trigger/function. The current `002_security_triggers_pg13_DRAFT.sql` explicitly lists product price recalculation as not implemented. The pure JavaScript calculator therefore cannot yet be treated as a verified port of the source behavior.

A direct comparison of `001_initial_schema_pg13_DRAFT.sql` and `api-v2/pricing.js` also shows unresolved contract differences:

1. **Pricing mode is not enforced by the calculator.** The product schema defines `pricing_mode` as `manual` or `auto`, but `calculateAutoPrice` does not require `pricing_mode === 'auto'`. A caller could accidentally calculate a manual product.
2. **VAT configuration is not aligned.** The product schema stores `vat_percent`, while the calculator hard-codes 10%. The correct source behavior (including whether a product-level or store-level setting takes precedence) has not been verified.
3. **Markup configuration is unresolved.** The schema includes `markup_percent` and `store_settings.default_markup_percent`, but the calculator does not use either. Their interaction with seller profit, labor, and commission must be established from the source implementation rather than guessed.
4. **Rounding/precision is unverified.** PostgreSQL stores quote and pricing inputs as NUMERIC, while the JavaScript implementation converts them to IEEE-754 Number and rounds only the final total. The source trigger's intermediate rounding and numeric scale have not been compared.
5. **Product-level breakdown persistence is undefined.** The schema has financial snapshot columns on `order_items`, not on `products`. A quote sync must not invent product columns or silently overwrite order snapshots.

## Required source reconciliation before implementation

Obtain and review the exact source SQL/function/trigger and its dependent settings. Confirm, with examples, all of the following:

- formula order and exact percentage bases;
- whether markup is separate from seller profit or a legacy alias;
- VAT rate precedence and rounding;
- numeric precision/scale at each intermediate step;
- which categories are auto-priced and which are always manual;
- behavior for zero weight, missing quote, stale quote, and disabled products;
- whether the source updates only `price_toman` or also other product fields.

Do not infer these rules from column names or UI labels.

## Intended transaction contract after reconciliation

Implement only as a server-side admin action, protected by the existing admin authentication and a fresh, single-use step-up proof scoped to quote synchronization.

Within one PostgreSQL transaction:

1. Validate and normalize the incoming provider quote on the server; never accept a browser-supplied final product price.
2. Lock the singleton `market_quotes` row for `gold_18k` (or use a documented insert-on-conflict locking strategy if it does not exist).
3. Reject an older provider observation so delayed responses cannot roll the quote backward. Apply the agreed freshness/source/live checks.
4. Lock eligible products in deterministic `id` order using `SELECT ... FOR UPDATE`; select only `pricing_mode = 'auto'` and source-confirmed eligible jewelry categories.
5. Recalculate every eligible product using the source-equivalent decimal/rounding rules. Leave manual products and non-jewelry products untouched.
6. Update the quote and all affected product prices in the same transaction. Any validation or calculation error rolls back the entire operation.
7. Return counts and the quote timestamp; do not expose secrets or accept client-provided calculated amounts.

Concurrency requirements:

- serialize quote synchronization for the same symbol;
- prevent stale quote overwrites;
- use deterministic product lock ordering to reduce deadlocks;
- use parameterized SQL only;
- keep the update atomic, with no partially repriced catalog;
- add PostgreSQL 13.23 integration tests for concurrent sync, stale response ordering, rollback, and manual-product immutability.

## Current decision

**Do not implement the quote-sync route or bulk update yet.** The source trigger/formula is absent from the migration branch and the schema/calculator differences above are unresolved. The next safe action is to recover the exact source pricing trigger and reconcile it, then update the pure calculator and tests before writing any database mutation path.

No SQL has been run. No host, production database, Supabase, `main`, or published storefront has been changed.


## Recovered historical UI artifacts (2026-12-02 audit)

A Library search recovered these historical Mahgold application snapshots:

- `Mahgold_Admin_Upgrade_R2_2026-11-19.html` (saved 2026-11-19; another copy saved 2026-11-21).
- `mahgold-admin-only-preview.html` (saved 2026-11-15).
- `Mahgold_Admin_Panel_V6_Shared_Image_Rows.html` (saved 2026-11-16).
- `index.html` (saved 2026-11-29).

The recovered admin UI confirms that the product editor exposed these pricing inputs:

- `pricing_mode` (manual/auto);
- `labor_mode` (percent/per_gram/fixed) and `labor_value`;
- `seller_profit_percent`;
- `commission_percent`;
- `vat_percent` (shown with a 10% default in the saved UI);
- `weight_grams`, `karat`, and the `gold_18k` quote.

The saved UI also describes VAT as applying to labor, seller profit, and commission, with the gold principal exempt. A historical preview component displays separate amounts for gold principal, labor, seller profit, commission, tax, and final total.

**Evidence classification:** these are frontend/admin snapshots and UI labels/previews, not the source PostgreSQL function or trigger. The saved files do not establish the authoritative database formula, whether the UI preview and database calculation were identical, the exact markup/default-setting precedence, or PostgreSQL NUMERIC rounding semantics. They must not be used as proof of trigger parity.

A later saved storefront snapshot (2026-11-29) also shows that the admin save payload selected auto/manual mode from a category helper and defaulted seller profit from `store_settings.default_markup_percent` when the product field was absent. This is evidence of frontend payload construction only; it does not prove the database's effective pricing rule.

### Recovery outcome

The historical UI artifacts are now identified, but no authoritative pricing SQL/trigger was recovered from the searched Library files or current migration branch. Keep `pricing.js` fail-closed and do not add quote synchronization or bulk repricing until the exact source SQL/function is supplied or recovered from a non-production migration artifact.


## Correction: source behavior summary recovered from the migration inventory

A further review of `migration/source-schema-inventory.md` found a previously recorded read-only source-database behavior summary under **Product pricing** and **Trigger inventory observed**. This is stronger evidence than the historical UI snapshots and corrects the earlier statement that no pricing behavior had been recovered at all.

The recorded source formula is:

1. Gold base = weight × 18k rate × (karat / 18).
2. Labor = weight × labor_value for `per_gram`; `labor_value` for `fixed`; otherwise gold base × labor_value / 100.
3. Seller profit = (gold base + labor) × seller_profit_percent / 100.
4. Commission = (gold base + labor + seller profit) × commission_percent / 100.
5. VAT = 10% × (labor + seller profit + commission).
6. Final price = rounded sum of gold base + labor + seller profit + commission + VAT.

The same inventory records jewelry-only eligibility, positive weight, valid karat up to 24, nonnegative labor/profit/commission, a fresh positive `gold_18k` quote with five-minute age and one-minute future tolerance, and consistent source/`is_live` flags. It also records a `market_quotes` trigger that refreshes automatic product prices after insert or update of `price_toman`, `observed_at`, or `is_live`.

### Comparison with the current pure calculator

The current `pricing.js` formula order and percentage bases match the recovered inventory summary:

- gold base and all three labor modes match;
- seller profit is based on gold base + labor;
- commission is based on gold base + labor + seller profit;
- VAT is 10% of labor + seller profit + commission (gold principal excluded);
- the final sum is rounded to a whole Toman.

The current fail-closed checks also require `pricing_mode='auto'`, reject nonzero `markup_percent`, and reject `vat_percent` values other than 10. The inventory formula does not include a separate markup term and specifies 10% VAT. The schema nevertheless contains both `markup_percent` and `vat_percent`, and the inventory says financial settings/default markup require source AAL2. Therefore, do not remove these guards or infer that arbitrary nonzero markup/VAT configurations are supported.

### What remains unverified

The recovered inventory is a summarized source-behavior record, not the exact `pg_get_functiondef` / trigger SQL text. It does not record:

- exact PostgreSQL NUMERIC precision/scale and intermediate casts;
- the exact source rounding expression and where rounding occurs;
- edge behavior for disabled products or missing/zero-weight products beyond the stated positive-weight rule;
- the exact trigger/function names, full SQL body, and all update columns.

Accordingly, the arithmetic contract is now **behaviorally reconciled at the formula/order/percentage-base level**, but implementation parity is not fully certified. Keep the calculator pure and fail-closed; do not wire quote synchronization or product-price writes until numeric/rounding behavior and transaction semantics are confirmed from the exact source function or reliable golden examples.

No new database query was run for this correction. No SQL, production database, Supabase, hosting, `main`, or published storefront was changed.


## Decimal precision audit — 2026-12-02

A concrete regression vector demonstrates why formula-order parity is not enough:

- Inputs: weight `1.005`, karat `18`, 18k quote `100`, all labor/profit/commission values zero.
- Exact decimal arithmetic: gold base = `1.005 × 100 = 100.500`; PostgreSQL `round(numeric)` semantics would produce `101`.
- Current JavaScript binary floating-point: `Number("1.005") * Number("100")` evaluates to approximately `100.49999999999999`; `Math.round` therefore produces `100`.

This is a demonstrated one-Toman discrepancy at a half-Toman boundary. It is not safe to patch with an arbitrary epsilon because that can incorrectly round values that are genuinely below the half boundary. The exact source function's casts/precision/scale and rounding location are still required before selecting a decimal implementation.

A TODO regression vector has been added to `pricing.test.js` to preserve this known gap. It is intentionally marked TODO and is **not a passing parity test**. Keep the module isolated from write paths and do not implement quote sync/bulk repricing. Next technical prerequisite: recover the exact source function definition or obtain trusted PostgreSQL-generated golden outputs covering half-boundaries and intermediate decimal calculations.


## Isolated decimal arithmetic prototype — 2026-12-02

An independent helper now exists at `api-v2/decimal-arithmetic.js`, with focused tests in `api-v2/decimal-arithmetic.test.js`. It represents values as a BigInt coefficient plus decimal scale, accepts plain decimal strings only, and provides exact addition, subtraction, multiplication, division with an explicit target scale, and half-away-from-zero rounding. It does not convert monetary inputs through JavaScript `Number`.

The helper is deliberately **not imported by `pricing.js` and is not connected to any HTTP route, quote synchronization, or database write**. The division scale is caller-specified; the prototype's six-place example for `karat / 18` is illustrative only, not a claim about the source PostgreSQL function's NUMERIC scale or intermediate casts. The exact source function (or authoritative golden vectors) is still required to establish those details and certify parity.

Local Node test run for this isolated helper: 5 tests passed, 0 failed. This does not certify PostgreSQL parity or the full API suite.


## Cross-engine arithmetic check — 2026-12-02

The migration branch now contains `tests/pg13-pricing-regression.sql`, which evaluates four fixed formula vectors directly with PostgreSQL 13 `numeric` expressions. The Node pricing tests use the same inputs and assert the same rounded whole-Toman results:

| Vector | Karat | Labor mode | Weight (g) | Expected rounded price (Toman) |
|---|---:|---|---:|---:|
| 1 | 21.60 | percent | 2.375 | 17,491,964 |
| 2 | 14.50 | per_gram | 0.001 | 8,376 |
| 3 | 22.50 | fixed | 3.125 | 19,786,223 |
| 4 | 24.00 | percent, tiny rate | 0.001 | 0 |

The workflow runs this SQL file against the disposable PostgreSQL 13.23 service both before and after the migration re-run, alongside the Node unit tests.

The decimal parser was also tightened: fractional JavaScript `Number` values are rejected, because their original decimal JSON text may already have been lost to IEEE-754 parsing. Safe integer Number constants remain accepted for internal arithmetic operations; database NUMERIC fields should arrive as strings from node-postgres.

### Interpretation and remaining limit

These vectors are **cross-engine formula checks**, not source-trigger golden vectors. They verify the recovered formula's final rounded result across representative karat/labor configurations on PostgreSQL 13 and the current BigInt implementation. They do not prove that the absent source trigger used the same casts, intermediate rounding points, or expression types. The fixed 20-place helper may differ from PostgreSQL's dynamically selected NUMERIC division scale at very small intermediate magnitudes, even when these four final rounded prices agree.

Therefore:
- keep `pricing.js` isolated from HTTP routes and database writes;
- do not implement quote synchronization or bulk repricing;
- obtain exact source function/trigger definitions or trusted source-generated golden outputs before certifying full parity.

## Runtime enforcement added on 2026-12-12

Until the numeric/rounding parity checks above are complete, the independent admin API now fails closed:

- Manual 18k quote mutation returns HTTP 423 with `pricing_reconciliation_pending` after admin-session and CSRF validation; it does not call the SQL quote mutation function.
- Provider handoff authorization returns the same fail-closed response and creates no authorization record.
- Internal Talasanj sync is disabled by default even if provider credentials and the sync secret exist. The router requires an explicit `pricingReconciled: true` option; the production application does not set it. Isolated integration tests may set it only to exercise the underlying ingestion path.
- The admin dashboard displays the reason for the hold and removes the manual quote input/action.

This is a development-branch safeguard only. No Stage deployment, database migration, quote change, or product repricing was performed. Re-enable these paths only after source NUMERIC precision/scale, intermediate rounding, and representative golden cases are verified.

## Regression verification — 2026-12-12

- Branch head: `17adc3b26124086b2821d423942ca3ced8c88171`.
- Isolated PostgreSQL 13 workflow run `48989572047`: both the non-superuser migration job and the PostgreSQL/Node regression job completed successfully.
- Isolated Chromium browser workflow run `48989572105`: completed successfully after the catalog E2E cases were updated to assert that product stock is readonly and remains ledger-controlled.
- These results validate the current fail-closed quote controls and the stock-ledger UI/API regression coverage in isolated CI only. They do not certify source pricing parity and do not authorize deployment or quote writes.

## Remaining pricing-parity gap

The recovered historical SQL and the isolated-backup metadata provide the source formula and operand typmods. The independent JavaScript calculator still quantizes every arithmetic operation to a fixed 20-decimal scale, whereas the historical PL/pgSQL routines use PostgreSQL unconstrained `NUMERIC` intermediates. Existing CI compares the JavaScript calculator with a reproduced PostgreSQL expression over fixed and generated vectors, but those vectors are not source-generated business golden cases and do not prove every intermediate edge case. Keep the quote/repricing gate closed until this comparison is expanded and independently reviewed.

## Expanded SQL/JavaScript numeric parity — 2026-12-12

- Expanded deterministic generated vectors from 256 to 4,096.
- Broadened generated inputs to weights up to 1,000.000 g and quote rates up to 10,000,000,000.00 Toman/g, while retaining source typmod casts and safe-integer coverage.
- CI run `48990162054` completed successfully: **4,121 tests passed, 0 failed** in the PostgreSQL 13.23 historical-expression comparison.
- CI run `48990162021` completed successfully: Chromium admin/payment-safety E2E passed.
- The parity suite requires exact equality of the final rounded whole-Toman price for every vector and checks the unrounded component drift against the documented sub-half-Toman bound. The two recovered historical SQL trigger VAT expressions are also asserted numerically equivalent.
- This materially strengthens the numeric evidence, but remains deterministic generated coverage rather than a guarantee over every possible input. Quote ingestion and bulk repricing remain fail-closed pending review of the source-derived arithmetic and operational enablement decision.

## Direct recovered-trigger parity harness — 2026-12-12

- Added `.github/pricing-source-parity/backup-trigger-js-parity.test.js`. It creates deterministic quote/product cases in the isolated trigger-fixture database, executes the actual restored `mahgold_set_calculated_product_price` and `mahgold_refresh_auto_product_prices` functions, and requires exact equality of the stored whole-Toman price with the JavaScript calculator.
- Updated the migration-branch encrypted-backup verification workflow to run this direct comparison after restoring only function definitions into the disposable fixture database; the fixture contains no copied application rows.
- The first CI attempt did not reach restore or calculation: the workflow's existing 26-hour freshness guard found no successful scheduled encrypted backup within that window and intentionally stopped. The most recent available backup artifact was older than the guard window, so the guard was not weakened and no stale backup was substituted.
- Chromium admin/payment-safety E2E for commit `c1f9d51ed4af9082e57109d2fa0952c9f7bba37b` passed. Direct comparison against the actual restored backup trigger functions remains pending a fresh scheduled backup.

## Latest regression confirmation and backup pipeline diagnosis — 2026-12-12

- Branch commit `3729ee8780cf0c1248d6491bde6328973b5c7069` reran the PostgreSQL 13 historical-expression parity workflow: **4,121 passed, 0 failed** (run `48990902085`).
- Chromium admin/payment-safety E2E also passed (run `48990902095`).
- Investigated why no fresh encrypted backup was available for the direct recovered-trigger test. The latest scheduled backup run (`48865011550`, 2026-12-11) failed before producing an artifact because Docker Hub returned HTTP 504 while pulling `postgres:17`. This was an external image-registry failure, not a database credential or SQL failure.
- Did not rerun the backup job: that job performs a fresh `pg_dump` against the live Supabase database, and project constraints prohibit initiating live-database reads. Did not weaken the 26-hour freshness guard or use an older backup.
- Direct recovered-trigger vs JavaScript parity therefore remains pending. The new isolated harness is ready in the migration branch and will run only when the scheduled backup pipeline independently produces a fresh encrypted artifact.
- Pricing mutation, quote ingestion, and bulk repricing remain fail-closed. No Stage, production, DNS, Supabase, or database changes were made.

## Direct recovered-trigger parity — 2026-12-24

This section supersedes the earlier statement that direct recovered-trigger parity was still pending. No new backup was requested and no live Supabase connection was made.

- The exact `mahgold_set_calculated_product_price()` and `mahgold_refresh_auto_product_prices()` definitions were recovered from the already-existing GitHub Actions log for isolated-backup restore run `47326331032` (backup selected by that historical run: `47269095546`, snapshot date 2026-12-04).
- The schema-only definitions are now preserved in `.github/pricing-source-parity/recovered-backup-pricing-functions.sql`. No application rows, credentials, or backup payload were added to the repository.
- The parity workflow installs those definitions into a disposable PostgreSQL 13.23 database, runs the source-trigger behavior fixture, and compares the independent JavaScript calculator against both recovered trigger paths over 512 deterministic vectors per trigger (1,024 direct trigger assertions).
- Final direct-parity workflow run `51535732760` completed successfully:
  - historical PostgreSQL NUMERIC comparison: 4,122 passed, 0 failed;
  - recovered trigger behavior fixture: passed;
  - quote AFTER trigger vs JavaScript: 512 vectors, 0 mismatches;
  - product BEFORE trigger vs JavaScript: 512 vectors, 0 mismatches.
- The complete isolated PostgreSQL 13 migration/regression workflow run `51535732799` also completed successfully, including PostgreSQL 13 and 16 pricing subset rehearsals, non-superuser migration checks, and the full database/Node regression job.

### Remaining source-freshness limitation

The recovered functions are from the 2026-12-04 backup snapshot, not a newly verified current source database. The snapshot's quote trigger fires on `INSERT OR UPDATE OF price_toman, observed_at, is_live`; a `source`-only update does not invoke repricing. That behavior is covered by the fixture. This event-list limitation is specific to the historical trigger: the independent migration design does not rely on that trigger. `ingest_talasanj_gold18_quote()` and `admin_set_manual_gold18_quote()` explicitly call `reprice_products_for_quote()` in the same transaction after quote/history writes, while `admin_save_product()` calculates a changed/new auto product directly under the shared advisory lock. The independent API runtime role has no direct table mutation privileges.

Therefore the arithmetic implementation is now directly parity-tested against the recovered trigger snapshot, and the independent quote mutation paths explicitly invoke atomic repricing. What remains unestablished is whether the current source behavior or source pricing functions changed after the 2026-12-04 snapshot. Do not open the production/runtime pricing gate solely from this result. Keep quote sync and bulk repricing fail-closed until current source semantics are confirmed through an already-approved non-live artifact or an explicit owner decision. No Stage, production, Supabase, DNS, or database changes were made by this work.

## Operational pricing contract audit — 2026-12-24

Read-only review of the draft migrations, API routes, and existing PostgreSQL integration tests. No database or Stage operations were performed.

### Verified transaction and locking contract

- `023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`, `024_admin_manual_quote_pg13_DRAFT.sql`, `025_admin_talasanj_handoff_pg13_DRAFT.sql`, and `045_admin_auto_pricing_pg13_DRAFT.sql` use the same transaction-scoped advisory lock key: `mahgold:quote:talasanj:gold_18k`.
- Automatic product saves acquire the shared advisory lock before locking a product or reading the quote. Provider ingestion and manual quote changes acquire it before locking the quote and repricing products. The batch repricer locks eligible products in deterministic UUID order.
- Provider quote ingestion writes the current quote, history, any one-time handoff audit, repriced product rows, per-product provenance, batch audit, and successful provider status in one SQL function call/transaction. The manual quote path similarly writes quote, history, repricing/provenance, consumes its one-use step-up proof, and writes manual audit atomically.
- A quote is accepted for Talasanj only when it is positive, an integer within JavaScript safe-integer range, and its observation/provider timestamps are within the five-minute freshness window and one-minute future tolerance. Manual quotes are explicitly marked `source='manual'`, `is_live=false`; Talasanj quotes require `source='talasanj'`, `is_live=true`.
- Exact provider replays do not repeat history, repricing, or audit side effects. Older observations and conflicting same-timestamp observations are rejected. Provider takeover from a manual quote requires a live, unused, five-minute, one-observation handoff authorization.
- Repricing is fail-closed for any eligible auto product with invalid configuration or an out-of-range calculated price. Manual products and unsupported categories are excluded; inactive eligible auto products are included to keep their stored prices synchronized.
- The API runtime role is granted execute on approved security-definer functions, not direct mutation privileges on quote/product tables. Quote sync remains disabled by the runtime default `pricingReconciled=false`; manual quote and handoff HTTP endpoints return 423 while reconciliation is pending.

### Existing regression coverage confirmed

- `pg13-atomic-talasanj-repricing.test.js`: exact replay idempotency, eligible-category coverage, manual/unsupported-category immutability, provenance, no-op behavior, invalid configuration rollback, audit-failure rollback, and later-product-failure rollback.
- `pg13-admin-talasanj-deadlock.test.js`: both admin-save/ingest lock-order races; final quote, product price, audit, and provenance.
- `pg13-talasanj-concurrent-observations.test.js`: concurrent observations, out-of-order rejection, newest quote preservation, matching history/batch audit counts, and final product price.
- `pg13-manual-quote-admin.test.js`: admin session and one-use step-up, manual quote create/update, provider handoff guard, audit, and rollback of quote/history/repricing/proof consumption on injected failures.
- `pg13-admin-auto-pricing.test.js`: stale quote rejection on pricing-input edits, successful non-pricing edits with stale quotes, price history, manual transition, and inventory-ledger guard.
- `pg13-talasanj-sync-http-integration.test.js` and `talasanj-sync.test.js`: bearer authentication, rate limiting, body validation, parser-to-SQL path, safe error responses, and replay idempotency.
- The latest isolated regression run `51535732799` completed successfully for PostgreSQL 13, PostgreSQL 16 pricing rehearsal, non-superuser migration checks, and the full database/Node regression job.

### Operational monitoring gap (not changed)

The sync HTTP catch path logs a sanitized error code and returns HTTP 503, but does not update `store_settings.price_provider_status`. The quote-ingest SQL sets that field to `connected` only after a successful accepted provider observation. Consequently, a previous `connected` value can remain after a later provider/network/database failure. This field must not be interpreted as a live health heartbeat; actual pricing safety continues to depend on quote freshness checks, which fail closed. No UI/status semantics were changed in this audit.

### Audit conclusion

The reviewed draft paths satisfy the intended atomicity, shared-lock serialization, deterministic product lock ordering, replay handling, stale/invalid quote rejection, manual-price isolation, and audit/provenance rollback requirements in isolated CI. The remaining blockers are unchanged: the recovered trigger source is from the 2026-12-04 snapshot rather than a current source artifact; the runtime gate remains closed; provider-health freshness is not separately represented; and no Stage deployment or live quote sync is authorized by this audit.
