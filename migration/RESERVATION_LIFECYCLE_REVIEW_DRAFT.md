# Reservation lifecycle contract review — Stage 16

**CI fixture only. No live database changes and no production lifecycle implementation.**

## Accounting assumption under test
The existing concurrency test decreases `products.stock` when a reservation is created. This review therefore treats stock as *currently available* inventory: release/expiry restores quantity; consume leaves the decrement in place.

## Required atomic patterns
- Expiry release: update a reservation only when `status='reserved' AND expires_at <= now()`; restore stock in the same transaction, using the returned product/quantity. Repeated workers must have one conditional-update winner.
- Explicit cancellation release: same conditional transition from reserved, but only under a separately authorized cancellation/order-state rule.
- Consumption: conditional `reserved -> consumed`; no stock restoration.
- Release and consume race: row-level lock plus conditional state update permits one terminal transition. The losing path must make no stock mutation.
- Multi-product release: process product rows in stable ID order or otherwise design and test a deadlock-safe locking strategy; all state and stock changes must commit/rollback together.
- Expiry worker: bounded batches, `FOR UPDATE SKIP LOCKED` is a candidate PostgreSQL 13 pattern, but must be implemented and load-tested before scheduling.

## Test coverage added
Two independent PostgreSQL sessions exercise duplicate expiry release and release-vs-consume competition. Assertions verify exactly one winner and resulting stock/status invariants.

## Not implemented / still requires review
No API route, worker, SQL lifecycle function, cancellation authorization, order-state coupling, reservation TTL policy, recovery of abandoned transactions, multi-item deadlock test, or operational scheduling is added here. The CI pattern does not establish a full inventory ledger or validate the business meaning of stock. Do not enable ordering until the transaction service enforces these rules and broader tests exist.
