# Atomic inventory reservation concurrency test — review note

**Stage 13 · isolated CI only · not an order API implementation**

The test uses two independent PostgreSQL clients, released to attempt the same reservation at once. Each transaction performs a conditional stock decrement:

`UPDATE products SET stock = stock - quantity
 WHERE id = product_id AND is_active AND stock >= quantity
 RETURNING stock`

The row-level update lock serializes concurrent writers for the same product. The transaction inserts its reservation only when exactly one product row was updated, then commits both changes together. If no row is returned, the transaction rolls back and reports insufficient available stock.

## What this test establishes
- A genuine two-session race on PostgreSQL 13.23, not a single-session simulation.
- With stock 5 and two simultaneous requests for 4 units, exactly one transaction may reserve; resulting stock is 1 and reserved quantity is 4.
- Product stock decrement and reservation insert are atomic in the tested pattern.

## What it does not establish
- It does not implement or expose a customer order endpoint.
- It does not prove complete inventory accounting if stock is intended to mean physical stock rather than available stock; that business definition must be confirmed.
- It does not implement reservation expiry/release, consumption on fulfillment, cart validation, or price snapshot creation.
- It does not test deadlock behavior across multiple products or establish a canonical multi-product lock ordering.
- It does not implement semantic idempotency. The current schema has a unique nullable order idempotency key and fingerprint/response columns, but no verified request replay contract or conflict handling.
- It is CI fixture code and must never be run against a live database.

## Transaction boundary recommended for later reviewed implementation
One transaction should encompass: validate/lock products in deterministic UUID order; re-read active status and authoritative price/stock; compute exact line and order totals; decrement/reserve inventory; insert order and immutable item snapshots; insert initial status event; persist idempotency result. Any error must roll back all writes. Payment stays disabled and client-supplied `paid` remains rejected.

No business route should be enabled until the source schema, stock semantics, reservation lifecycle, quantity cap, pricing parity and idempotency response contract are reviewed.
