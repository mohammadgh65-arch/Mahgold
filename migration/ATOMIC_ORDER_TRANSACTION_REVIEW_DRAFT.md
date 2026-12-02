# Atomic order transaction contract — Stage 18

Scope: disposable PostgreSQL 13 CI only. No order API is exposed and no live database is touched.

## Required transaction boundary
1. Validate identity, request and idempotency before writing.
2. Lock active product rows in canonical UUID order and re-read authoritative product fields and price inputs inside the transaction.
3. Recompute final server-side price with exact integer/decimal arithmetic; reject stale market quote inputs according to an approved freshness policy. Never trust client unit prices or totals.
4. Conditionally decrement available stock.
5. Insert the pending order, immutable order-item pricing/product snapshots, reservations, and initial status event in the same transaction.
6. Persist the idempotency response in the same transaction.
7. Commit only after every write succeeds; any error rolls back all writes and stock changes.

## CI test added
The regression exercises the current schema and status trigger: a successful transaction writes order, item snapshot, reservation and pending status event; a later catalog edit must not mutate the historical item snapshot. A second transaction deliberately violates the order-item line-math CHECK after stock/order writes and asserts rollback leaves no order, item, reservation, status event or stock decrement.

## Boundaries and gaps
This is a SQL transaction-pattern integration test, not an implemented service. It does not yet verify the production pricing formula against the source function, auth/customer ownership, shipping calculation, idempotency response integration, quote freshness, multi-product full order, deadlock retry, API response mapping, or payment. The payment guard remains enabled; new orders must be pending. API endpoints remain 501.
