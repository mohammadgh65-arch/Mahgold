# Stage 22 — pricing parity decision

Status: PARTIALLY RECONCILED / NOT CERTIFIED. Review-only. No pricing route or database write is enabled.

## Evidence reviewed

1. `migration/source-schema-inventory.md` records a read-only summary of the source database's observed pricing formula, eligibility rules, quote validation, and quote-driven repricing trigger.
2. The Library artifact `MAHGOLD_secure_order_creation_v1.sql` is an earlier source order-creation routine. It reads `products.price_toman` as the authoritative unit price; it does not calculate product prices.
3. The exact source pricing function body, trigger body, `pg_get_functiondef` output, trigger DDL, numeric typmods at every expression stage, and source-generated golden vectors were not found in the accessible artifacts.
4. The Stage 2 schema scaffold is not authoritative evidence of current production pricing semantics.

## Behaviorally recovered formula

For eligible automatic jewelry products:

- Gold base = weight × 18k quote × (karat / 18).
- Labor = weight × labor_value for `per_gram`; labor_value for `fixed`; otherwise gold base × labor_value / 100.
- Seller profit = (gold base + labor) × seller_profit_percent / 100.
- Commission = (gold base + labor + seller profit) × commission_percent / 100.
- VAT = 10% × (labor + seller profit + commission); gold base is excluded.
- Final price = whole-Toman rounding of the sum of all components.

Eligibility and quote rules recorded by the inventory:
- decorative jewelry categories only; no bullion/coins/bars;
- positive weight, karat greater than zero and at most 24;
- nonnegative labor, seller profit and commission inputs;
- positive `gold_18k` quote;
- observation age from 0? The source summary allows at most five minutes old and up to one minute future; operationally accept age in [-60,000 ms, 300,000 ms];
- manual source must have `is_live=false`; non-manual provider source must have `is_live=true`.

## Important implementation gap

The current API calculator uses a fixed 20-decimal BigInt-backed Decimal implementation. Its multiplication and division quantize each operation to 20 decimal places using half-away-from-zero division. PostgreSQL NUMERIC division chooses result precision/scale according to PostgreSQL's own expression rules. Without the source function's casts and intermediate expression types, the two engines may differ at intermediate boundaries even if current cross-engine vectors agree.

The current cross-engine vectors are regression vectors authored from the recovered summary. They are not source-generated golden vectors. The known half-Toman regression is covered, but it does not prove all intermediate scale semantics.

The calculator continues to fail closed for non-zero `markup_percent` and `vat_percent != 10`. Do not remove these guards based only on UI labels or column names.

## Stage 22 decision

- Formula order and percentage bases: behaviorally reconciled against the recorded inventory summary.
- Exact PostgreSQL numeric precision, casts, intermediate rounding and trigger side effects: unresolved.
- Full source-trigger parity: NOT CERTIFIED.
- Quote-driven product repricing and pricing writes: remain disabled.
- Required evidence to close the gate: an existing safe non-production export of the exact function/trigger definitions plus trusted source-generated golden vectors. Do not query or change Production or Supabase under the current no-touch constraint.

## Scope safety

No production query, Supabase mutation, deployment, live storefront change, or `main` branch write is authorized or performed by this review.
