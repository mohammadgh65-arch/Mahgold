# Pricing source recovery status — 2026-12-04

**Status: REVIEW-ONLY. Source routine not recovered. No runtime, pricing logic, database, hosting, or deployment changes.**

## Scope inspected

Repository: `mohammadgh65-arch/Mahgold`  
Branch: `mahgold-independent-backend-migration`  
Branch head observed before this report: `554835b7bcd39a9e493b9255bc8f3802a6d2dac2`

Read-only GitHub review covered:

- `migration/source-schema-inventory.md`
- `migration/PRICING_SOURCE_EVIDENCE_AUDIT_DRAFT.md`
- `migration/PRICING_RECONCILIATION_GATE_DRAFT.md`
- `migration/PRICING_STAGE22_PARITY_DECISION_DRAFT.md`
- `migration/api-v2/pricing.js`
- `migration/api-v2/pricing.test.js`
- `migration/001_initial_schema_pg13_DRAFT.sql`
- The active branch tree and the Git history for the published `index.html`.

Library review also located:

- `zarin_stage2_supabase_schema.sql`: an earlier scaffold. Its product trigger only updates `updated_at`; it does not contain the source auto-pricing function or quote repricing trigger.
- Historical storefront/admin HTML snapshots, including `index(20261119-081021).html` and `MAHGOLD_LUXURY_MOTION_v101_SHABNAM.html`: these contain UI/editor fields and frontend preview/payload behavior, not authoritative PostgreSQL function definitions.
- The earlier `MAHGOLD_secure_order_creation_v1.sql` artifact is an order-creation routine; the parity decision records that it consumes `products.price_toman` and does not calculate product prices.

Repository code search for likely pricing routine names/fields did not expose a source SQL function. The active migration branch contains no exact source `pg_get_functiondef` output or trigger DDL.

## What is supported by existing evidence

`migration/source-schema-inventory.md` records a read-only summary of source-database behavior:

- Jewelry-only automatic pricing; bullion, coins, and bars excluded.
- Positive weight, valid karat up to 24, and nonnegative labor/profit/commission inputs.
- A positive `gold_18k` quote with a five-minute freshness window and one-minute future tolerance.
- Manual quote source must be non-live; provider quote source must be live.
- Formula order and percentage bases:
  1. Gold base = weight × 18k quote × (karat / 18).
  2. Labor = weight × labor_value for `per_gram`; labor_value for `fixed`; otherwise gold base × labor_value / 100.
  3. Seller profit = (gold base + labor) × seller_profit_percent / 100.
  4. Commission = (gold base + labor + seller profit) × commission_percent / 100.
  5. VAT = 10% × (labor + seller profit + commission), excluding gold base.
  6. Final amount is rounded to whole Toman.
- Quote insert/update can trigger repricing of eligible automatic products.
- Financial price fields/default markup changes required AAL2 in the source.

This is behavioral inventory evidence, not the original SQL implementation.

## Current implementation assessment

The current `pricing.js` follows the summarized formula order and keeps guards for automatic mode, jewelry categories, `markup_percent = 0`, and `vat_percent = 10`.

The current tests include manually authored PostgreSQL 13 cross-engine vectors and half-Toman boundary cases. They are useful regression tests but are not source-generated golden vectors.

The exact source numeric typmods, expression casts, intermediate division scales, rounding expression/location, function and trigger names/bodies, and complete trigger side effects remain unknown. The existing decimal helper's fixed-scale arithmetic therefore cannot yet be certified as PostgreSQL-source-equivalent.

## Decision

1. Do not modify `pricing.js` or its arithmetic helper.
2. Do not remove `auto_pricing_parity_unverified` or any fail-closed guard.
3. Do not implement quote-sync, bulk repricing, or any product-price write path.
4. Do not query Production or the live Supabase database under the current no-touch instruction.
5. Resume only when an already-existing safe non-production export or separately approved isolated staging source provides:
   - exact pricing function definition(s);
   - exact trigger definitions and trigger-to-function mapping;
   - relevant source column definitions including NUMERIC precision/scale;
   - source-generated vectors for percentage/per-gram/fixed labor, fractional karat, and positive/negative half-unit boundaries.

## Next safe action

Search for an existing offline export/backup artifact containing the original pricing function and trigger definitions. If none exists, request only a separately approved isolated staging export; do not connect to or query Production. Once obtained, compare the SQL expression tree and casts step-by-step against `pricing.js`, then derive source-generated golden vectors before changing implementation.

No SQL was executed. No customer/order data was read or printed. No live database, Supabase, host, DNS, Cloudflare, deployment, `main`, or published storefront was changed.
