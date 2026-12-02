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
