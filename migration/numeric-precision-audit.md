# Numeric precision audit — Mahgold independent backend

Status: implementation and isolated regression coverage added on the migration branch; final source-trigger parity is still pending.

## Scope and safety

- Reviewed and changed only `mahgold-independent-backend-migration`.
- No SQL was executed on Supabase, cPanel, Production, or the published storefront.
- PostgreSQL regression SQL is intended only for the disposable GitHub Actions PostgreSQL 13.23 service.
- No live data or order rows are created by these tests.

## Numeric columns in the current target schema draft

| Relation.column | Target type | Intended meaning |
|---|---|---|
| `products.weight_grams` | `NUMERIC(12,3)` | product weight |
| `products.karat` | `NUMERIC(5,2)` | gold purity/karat |
| `products.markup_percent` | `NUMERIC(7,3)` | markup percentage |
| `products.labor_value` | `NUMERIC(14,4)` | labor configuration |
| `products.seller_profit_percent` | `NUMERIC(8,4)` | seller profit percentage |
| `products.commission_percent` | `NUMERIC(8,4)` | commission percentage |
| `products.vat_percent` | `NUMERIC(8,4)` | VAT percentage |
| `market_quotes.price_toman` | `NUMERIC(18,2)` | provider quote in toman |
| `order_items.gold_rate_toman` | `NUMERIC` | financial snapshot rate |
| `order_items.pricing_breakdown` | `JSONB` | calculation snapshot |

The above is the destination draft inventory. Exact source expression casts and every source numeric typmod must still be compared against the complete source DDL before schema sign-off.

## Defect found

The previous `pricing.js` converted financial inputs to JavaScript `Number` and rounded with `Math.round`. IEEE-754 binary floating point can represent decimal midpoint inputs imprecisely. In particular, `1.005 * 100` may become `100.49999999999999` and round to 100, while PostgreSQL exact `NUMERIC` evaluates the decimal product as 100.500 and `round(numeric)` returns 101.

## Change made

- Added `migration/api-v2/decimal.js`: fixed-scale (20 decimal places) base-10 arithmetic using `BigInt`; parsing, add, multiply, divide, comparison and midpoint rounding do not use IEEE-754.
- Updated `pricing.js` to calculate with the decimal helper.
- Financial breakdown values are now decimal strings, suitable for parameterized PostgreSQL `NUMERIC` bindings without a Number round-trip.
- Final `price_toman` remains a safe integer Number for API compatibility; values outside JavaScript's safe integer range fail closed.
- The calculation remains restricted to jewelry categories and the existing unreconciled markup/VAT configurations remain rejected.

## Boundary coverage added

Node tests cover exact decimal parsing, 0.1 + 0.2, positive/negative midpoint rounding, values just below midpoint, exponent notation, division precision, invalid input, divide-by-zero, safe-integer overflow, and pricing integration at 100.5 toman.

The PostgreSQL 13.23 regression SQL now checks:
- `1.005::numeric * 100` and positive/negative `round(numeric)` behavior.
- `NUMERIC(18,2)` and `NUMERIC(12,3)` typmod assignment rounding.
- exact decimal addition and numeric division.
- catalog-reported precision/scale for selected product and quote columns.

## Important limitation / next gate

A 20-place decimal helper is substantially safer than binary floating point, but it is not yet a formal proof of identical results for every PostgreSQL NUMERIC expression. PostgreSQL's division result scale and intermediate rounding must be compared for the exact source trigger expressions, especially non-18 karat products and percentage calculations. Keep automatic pricing unavailable until that parity review and the new PostgreSQL CI run pass.
