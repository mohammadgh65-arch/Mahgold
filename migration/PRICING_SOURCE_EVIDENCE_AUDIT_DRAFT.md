# Pricing source evidence audit — 2026-12-02

**Status: REVIEW-ONLY. No source database was queried and no database was changed.**

## Search outcome

The available project Library artifacts and the migration branch were reviewed for an authoritative pricing routine or export:

- The migration branch contains `source-schema-inventory.md`, which records a read-only summary of observed pricing behavior and trigger inventory.
- The Library contains `zarin_stage2_supabase_schema.sql`, an earlier Stage 2 schema scaffold.
- Historical storefront/admin HTML snapshots contain UI fields and client-side preview/payload behavior, not authoritative database routine definitions.
- No exact `pg_get_functiondef` output, pricing trigger body, source database dump containing the pricing function, or authoritative numeric golden-vector set was found in the searched artifacts.

## What the earlier Stage 2 SQL actually establishes

The file `zarin_stage2_supabase_schema.sql` defines:
- `products.weight_grams numeric(12,3)`;
- `products.karat numeric(5,2)`;
- `products.price_toman bigint`;
- `market_quotes.price_toman numeric(18,2)`;
- `products.markup_percent numeric(7,3)`.

Its only product trigger is `products_set_updated_at`, which invokes `zarin_set_updated_at()`. The file does **not** define a product-price calculation function or a `market_quotes` repricing trigger. It is explicitly a Stage 2 scaffold, not evidence of the current source production schema's full pricing implementation.

These numeric declarations therefore must not be transplanted as the current source function's intermediate precision/scale contract. The more recent `source-schema-inventory.md` does not specify the exact NUMERIC typmods or casts used by the source pricing routine.

## Additional historical storefront evidence recovered (2026-12-04)

A read-only inspection of the Library snapshot `index(20261119-081021).html` found a client-side product-price preview function. It expresses this calculation order:

1. gold base = weight × 18k quote × (karat / 18);
2. labor = base × labor percentage / 100, or weight × per-gram labor, or fixed labor;
3. seller profit = (base + labor) × seller-profit percentage / 100;
4. commission = (base + labor + seller profit) × commission percentage / 100;
5. VAT = (labor + seller profit + commission) × 10 / 100;
6. displayed total = JavaScript `Math.round` of the component sum.

The same preview uses a default seller-profit value of 7%, commission default 0%, and a hardcoded VAT rate of 10%. The UI describes VAT as applying only to labor, seller profit and commission, not the gold base.

**Evidence classification:** this is historical browser-preview logic, not the authoritative database function or trigger. It uses JavaScript `Number` and `Math.round`, may be stale, and cannot establish PostgreSQL NUMERIC intermediate casts, database rounding behavior, or whether the persisted production price used exactly the same routine. The `markup_percent` field is present in the product payload but is not consumed by this preview function. Do not silently reinterpret it as an additional markup factor.

This evidence strengthens the documented formula order but does not close Stage 42 or authorize automatic repricing.

## Reconciled facts versus unresolved facts

The inventory supports the observed formula order, percentage bases, eligibility checks, quote freshness/source contract, and the existence of quote-driven repricing. It does not disclose:
- exact routine and trigger names/body;
- operand coercion and intermediate NUMERIC precision/scale;
- whether casts or rounding occur between formula stages;
- the exact final rounding expression;
- authoritative golden inputs/outputs from the source database.

The decimal helper in `api-v2/decimal-arithmetic.js` remains an isolated arithmetic prototype. Its division scale must be explicit, and no scale is claimed to match PostgreSQL until the source routine or golden vectors are recovered.

## Required next evidence

Obtain a non-production export or previously saved output containing:
1. `pg_get_functiondef(oid)` for the pricing function(s);
2. trigger definitions from `pg_trigger` / `pg_get_triggerdef`;
3. relevant column definitions from `information_schema.columns` including `numeric_precision` and `numeric_scale`;
4. a small set of source-generated test vectors covering percentage labor, per-gram labor, fixed labor, fractional karat, and half-unit rounding boundaries.

Do not query Production, even read-only, under the current project constraint. Accept only an already-existing safe export or a separately approved isolated staging source.

## Decision

Do not change `pricing.js`, add quote-sync routes, or perform bulk repricing based on the earlier Stage 2 schema. Preserve fail-closed behavior until exact source arithmetic semantics are established.
