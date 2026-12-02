# Numeric capacity audit — migration branch

Date: 2026-12-02
Scope: `mahgold-independent-backend-migration` only. No live database was accessed or changed.

## Declared numeric columns found in schema draft 001

| Table.column | PostgreSQL type | Maximum positive value |
|---|---:|---:|
| products.weight_grams | NUMERIC(12,3) | 999,999,999.999 |
| products.karat | NUMERIC(5,2) | 999.99 (additional CHECK: <= 24 and > 0) |
| products.markup_percent | NUMERIC(7,3) | 9,999.999 |
| products.labor_value | NUMERIC(14,4) | 9,999,999,999.9999 |
| products.seller_profit_percent | NUMERIC(8,4) | 9,999.9999 |
| products.commission_percent | NUMERIC(8,4) | 9,999.9999 |
| products.vat_percent | NUMERIC(8,4) | 9,999.9999 |
| market_quotes.price_toman | NUMERIC(18,2) | 9,999,999,999,999,999.99 |
| store_settings.default_markup_percent | NUMERIC(7,3) | 9,999.999 |
| order_items.weight_grams | NUMERIC(12,3) | 999,999,999.999 |
| order_items.karat | NUMERIC(5,2) | 999.99 (additional CHECK: <= 24 and > 0) |

PostgreSQL rounds an assigned value to the declared scale before checking whether the rounded value fits the precision. The new tests cover values immediately below and above that rounding-to-overflow boundary.

## Other financial storage types

- `products.price_toman` is BIGINT.
- `order_items.unit_price_toman`, `line_total_toman`, `gold_value_toman`, `labor_toman`, `seller_profit_toman`, `commission_toman`, and `vat_toman` are BIGINT.
- `order_items.gold_rate_toman` is unconstrained NUMERIC in this draft; this is intentional in the current draft but should be reviewed against source DDL before final schema approval.
- `order_items.pricing_breakdown` is JSONB, not a numeric SQL column.

BIGINT maximum is 9,223,372,036,854,775,807. The JavaScript decimal layer deliberately rejects integer outputs beyond Number.MAX_SAFE_INTEGER (9,007,199,254,740,991), which is stricter than BIGINT and avoids silently losing integer precision before binding. Do not loosen this guard without changing the API output contract to a decimal/integer string.

## Code added

- `api-v2/numeric-typmod.js`: mirrors PostgreSQL NUMERIC(p,s) assignment rounding and overflow detection for the bounded typmods in this schema.
- `api-v2/numeric-typmod.test.js`: covers maximum values, rounding at the scale boundary, overflow after rounding, negative numeric semantics, malformed inputs and invalid typmods.
- `tests/pg13-numeric-capacity-regression.sql`: validates catalog precision/scale, actual PostgreSQL casts at boundary values, expected overflow, BIGINT storage types, and the intentionally unconstrained order snapshot rate.
- PostgreSQL workflow invokes the new SQL suite both before and after the migration re-run.

## Findings and open decisions

1. No schema typmod overflow was found in the declared NUMERIC columns; the maximums are large relative to normal jewelry weights and rates.
2. Several percentage columns permit values up to 9,999.9999. Existing CHECK constraints only enforce nonnegative values, not business-specific upper bounds. The appropriate caps must be derived from approved business rules/source constraints, not guessed here.
3. `products.price_toman` and order snapshot totals use BIGINT. API must keep final prices within JavaScript safe integer range or return integer strings end-to-end.
4. `order_items.gold_rate_toman` has no typmod. Source-schema reconciliation must determine whether this is required for historical snapshot fidelity or should be bounded.
5. The migration draft's source parity is not certified. No Production or Supabase SQL was run.

## Gate

Numeric capacity regression is now part of the isolated PostgreSQL 13.23 CI workflow. Automatic pricing remains isolated pending exact source-trigger formula/cast reconciliation and review of percentage caps and the unconstrained snapshot rate.
