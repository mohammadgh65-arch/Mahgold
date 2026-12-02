# Order arithmetic and financial snapshot audit — draft

Date: 2026-12-02
Scope: `mahgold-independent-backend-migration` only. No live database, customer records, orders, inventory, payment or production service was accessed.

## Schema findings

- `orders.subtotal_toman`, `shipping_toman`, and `total_toman` are nonnegative BIGINT columns.
- `orders_total_consistency` requires `total_toman = subtotal_toman + shipping_toman`; the addition can overflow BIGINT and PostgreSQL will reject the expression rather than wrap it.
- `order_items.unit_price_toman` and `line_total_toman` are nonnegative BIGINT columns.
- `order_items_line_math_check` requires `line_total_toman = unit_price_toman * quantity`; multiplication can overflow BIGINT and PostgreSQL will reject it.
- `order_items.quantity` is a positive INTEGER without an upper bound in this draft.
- `customer_cart_items.quantity` is constrained to 1..99. The future order-creation API must explicitly enforce an approved maximum; this audit does not silently assume that the cart cap is the business rule for every order line.
- The order item schema stores price and pricing breakdown snapshots separately from the mutable product row. This is the correct structural direction for preserving order-time amounts, but no order-creation endpoint currently writes these snapshots.

## API status

The independent API scaffold deliberately returns HTTP 501 for business endpoints. There is currently no order creation, cart-to-order conversion, stock reservation, order update or admin status endpoint. Therefore no claim is made that an order transaction is implemented or safe to deploy.

## Code added

- `api-v2/money.js` adds exact BigInt-based nonnegative Toman addition and unit-price × quantity multiplication, with PostgreSQL BIGINT overflow checks.
- It only converts amounts to JavaScript Number when they fit `Number.MAX_SAFE_INTEGER`. Amounts can remain decimal integer strings for PostgreSQL binding.
- `api-v2/money.test.js` tests exact multiplication, addition, invalid input, PostgreSQL BIGINT overflow and JavaScript safe-integer conversion.
- `tests/pg13-order-arithmetic-regression.sql` checks the real PostgreSQL 13 BIGINT expression overflow behavior and confirms the relevant schema constraints and quantity column types.
- CI runs this SQL regression both before and after the migration re-run.

## Required invariants before implementing order routes

1. Re-read price and stock inside the transaction; never trust a client-supplied unit price or total.
2. Compute each line total and order subtotal using exact integer arithmetic, with explicit BIGINT and JavaScript safe-range handling.
3. Enforce an approved per-line quantity ceiling and validate stock before reserving inventory.
4. Insert order, immutable order-item snapshots, status history and inventory reservations in one database transaction.
5. Use a unique idempotency key and stable request fingerprint so retries cannot create duplicate orders.
6. Lock inventory rows in a deterministic order (or use a conditional atomic stock update) to prevent overselling under concurrent requests.
7. Revalidate quote freshness and compute the final price within the transaction when automatic pricing is enabled.
8. Keep payment disabled; never set `paid` from customer/API input.
9. Treat product edits and quote updates as independent of historical order-item snapshots.
10. Add concurrent PostgreSQL integration tests before exposing any order route.

## Gate

Arithmetic primitives and disposable-database overflow tests are added, but the order workflow is not implemented. No Production or Supabase SQL was run. Do not connect the live storefront to this scaffold.
