# Stage 24 — shipping amount policy review

Status: source behavior located; business policy not configured. No shipping calculator or order API route is enabled.

## Source evidence

The Library artifact `MAHGOLD_secure_order_creation_v1.sql` is an earlier reviewed source order-creation function. It declares `v_shipping bigint := 0`, writes that value to `orders.shipping_toman`, calculates `total = subtotal + shipping`, and explicitly comments that shipping remains zero until a server-side shipping policy is configured.

The target draft schema preserves:
- `shipping_toman bigint NOT NULL DEFAULT 0 CHECK (shipping_toman >= 0)`;
- `total_toman = subtotal_toman + shipping_toman`;
- positive subtotal and total constraints.

## Decision

The only evidenced source-compatible behavior is zero shipping while no approved shipping policy exists. There is no reliable evidence for a fixed fee, free-shipping threshold, city/region tariff, courier provider, weight-based charge, or customer-paid/merchant-paid rule. Do not invent one.

Until the owner approves a real policy:
- the API must not accept a client-supplied shipping amount;
- shipping remains server-assigned zero in any future compatibility/test path;
- total must always equal subtotal plus shipping;
- negative shipping and arithmetic mismatch must be rejected;
- shipping must be included in the order transaction and idempotent response snapshot;
- any future policy must be versioned and snapshot its inputs/result on the order so later policy changes do not rewrite historical orders.

## Required decisions before a non-zero shipping implementation

1. Supported destinations and excluded regions.
2. Delivery methods and courier integration, if any.
3. Fixed, weight/size, distance, or zone-based calculation rules.
4. Free-shipping threshold and discount interaction.
5. Who pays shipping and how it is displayed.
6. Rounding/currency unit and provider quote freshness, if carrier rates are dynamic.
7. Cancellation/refund treatment and audit requirements.

Stage 24 closes only the source evidence and database arithmetic contract. It does not implement a non-zero fee or activate checkout. No production, Supabase, hosting, storefront, or `main` changes were made.
