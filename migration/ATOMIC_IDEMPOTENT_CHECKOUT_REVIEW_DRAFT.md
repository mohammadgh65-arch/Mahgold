# Atomic idempotent checkout integration — Stage 19

Status: disposable PostgreSQL 13 CI contract test only. No HTTP endpoint or production service is implemented.

## Contract exercised
- Two independent PostgreSQL sessions submit the same idempotency key and canonical request fingerprint concurrently.
- The unique key claim serializes creation; exactly one transaction creates an order and the other replays its durable response.
- Order, item snapshot, inventory reservation, initial status event, and idempotency response are written in one transaction.
- The replay returns the same order ID and does not decrement stock a second time.
- Reusing the key with a different fingerprint is a conflict and does not mutate data.
- A deliberate order-item line-math constraint failure after key claim and stock decrement rolls back the order, key, item, reservation, status event, and stock change.

## Important boundaries
This remains a SQL-level contract harness. It does not prove HTTP/API behavior, customer ownership isolation, guest identity issuance, request canonicalization implementation, pricing parity with the source database function/trigger, quote freshness, shipping calculation, or production connection/security behavior. The API scaffold remains fail-closed and business endpoints remain HTTP 501. Payment remains disabled. No live database, Cloudflare deployment, store, or customer data was changed.
