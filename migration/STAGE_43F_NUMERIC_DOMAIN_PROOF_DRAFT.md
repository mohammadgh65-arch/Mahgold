# Stage 43F — Numeric domain and rounding proof (DRAFT)

**Status: DEVELOPMENT EVIDENCE ONLY. Not a release approval.**

Reviewed source files:
- `migration/001_initial_schema_pg13_DRAFT.sql`
- `migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`
- `migration/api-v2/pricing.js`
- `migration/api-v2/decimal.js`
- `.github/pricing-source-parity/pricing-source-parity.test.js`

All conclusions below are limited to the checked-in draft schema and source expressions. No live database, staging host, production data, Cloudflare configuration, DNS, or secret was accessed or changed.

## 1. Verified draft column typmods

| Field | Draft column | SQL typmod representational maximum | Additional effective rule |
|---|---|---:|---|
| Product weight | `products.weight_grams NUMERIC(12,3)` | 999999999.999 | Nonnegative in DDL; admin product-write function imposes the stricter ceiling 999999999; auto pricing requires > 0 |
| Gold quote | `market_quotes.price_toman NUMERIC(18,2)` | 9999999999999999.99 | Talasanj parser and atomic-ingestion function impose the stricter application ceiling 9007199254740991 |
| Product karat | `products.karat NUMERIC(5,2)` | 999.99 by typmod | DDL domain is > 0 and <= 24; effective scale values range 0.01..24.00 |
| Labor value | `products.labor_value NUMERIC(14,4)` | 9999999999.9999 | Nonnegative |
| Seller profit percent | `products.seller_profit_percent NUMERIC(8,4)` | 9999.9999 | Nonnegative |
| Commission percent | `products.commission_percent NUMERIC(8,4)` | 9999.9999 | Nonnegative |
| Markup percent | `products.markup_percent NUMERIC(7,3)` | 9999.999 | Nonnegative; auto-pricing contract requires exactly zero |
| VAT percent | `products.vat_percent NUMERIC(8,4)` | 9999.9999 | Nonnegative; auto-pricing contract requires exactly 10 |
| Stored product price | `products.price_toman BIGINT` | 9223372036854775807 | Admin product-write function and automatic repricing gate restrict application values to JS safe integer |
| Final API integer | JavaScript safe integer | 9007199254740991 | Values above this are rejected |

The rate and product-price columns have different storage domains: the quote is NUMERIC(18,2), while the final product price is BIGINT. The calculation gate is narrower than either SQL storage maximum because the JavaScript API returns a safe integer Number.

## 2. Formula and rounding contract

The reviewed SQL expression and API calculator use:
- gold base = weight × 18k quote × (karat / 18)
- labor = weight × labor value for `per_gram`; labor value for `fixed`; otherwise gold base × labor percent / 100
- seller profit = (gold base + labor) × seller profit percent / 100
- commission = (gold base + labor + seller profit) × commission percent / 100
- VAT = 10% of labor + profit + commission
- final price = round the complete sum once to whole Toman

PostgreSQL `round(numeric)` and the Decimal implementation's integer rounding both use half-away-from-zero behavior for the positive values in this domain. The test matrix checks values below, exactly at, and above a half-Toman boundary.

## 3. Safe-integer boundary

The SQL repricing function explicitly rejects a rounded result above 9007199254740991 before BIGINT conversion. The JavaScript Decimal implementation independently rejects rounded integers outside Number's safe-integer range.

The Stage 43F parity tests now include:
- exactly 9007199254740991: must be accepted;
- 9007199254740992: must be rejected by the API and recognized as above the SQL gate;
- half-Toman neighbors 100.49, 100.50, and 100.51 with expected final prices 100, 101, and 101.

## 4. Important PostgreSQL typmod behavior

A PostgreSQL NUMERIC typmod does not reject every excess fractional digit. It rounds to the declared scale before storing/casting. For example:
- 0.0009 cast to NUMERIC(12,3) becomes 0.001;
- 0.0004 cast to NUMERIC(12,3) becomes 0.000;
- 0.009 cast to NUMERIC(18,2) becomes 0.01;
- 0.004 cast to NUMERIC(18,2) becomes 0.00.

Values that exceed the precision capacity raise numeric field overflow (SQLSTATE 22003). This distinction matters: application-level validation must not assume NUMERIC typmods reject excess scale. The API calculator uses a 20-digit fixed-scale Decimal and does not itself enforce each source column's typmod scale. Stage 43G must therefore validate/normalize incoming field scales before writes and must calculate from values read back in their database-normalized form, or reject over-scale input consistently. No change to that behavior is claimed in this Stage 43F report.

## 5. Proof boundary and exclusions

The proof is limited to the explicit source typmods and formulas above, plus the synthetic vectors exercised by the isolated PostgreSQL 13.23 CI job. It is not a proof over every mathematically possible combination of all maximum column values. The effective accepted domain is the intersection of:
1. each field's typmod and CHECK constraint;
2. the product auto-pricing validation rules;
3. quote freshness/source requirements;
4. the calculated final price being a nonnegative JavaScript safe integer.

This document does not establish:
- that Migration 022 or 023 has been applied;
- that the Talasanj Worker is connected to the database function;
- that provider event identity exists;
- that manual quote updates or MFA step-up are implemented;
- that automatic pricing is safe to enable in any live environment.

**Gate remains closed:** `auto_pricing_parity_unverified` must remain fail-closed until all Stage 43F tests pass and subsequent integration/security gates are completed.
