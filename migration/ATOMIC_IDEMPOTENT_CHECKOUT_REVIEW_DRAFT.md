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


## Stage 20 — customer ownership isolation regression

A separate two-session PostgreSQL 13 test now verifies:
- A customer can retrieve the durable idempotency response for their own order.
- A different authenticated customer cannot retrieve the order ID, fingerprint, or response by presenting the same key.
- A conflicting key claim by another customer fails closed; the follow-up lookup is owner-scoped and returns no row.
- An authenticated customer's lookup cannot retrieve a guest order.

The ownership identity used by the query must come from the verified server-side session, never a customer_id supplied in the request body. This remains a SQL contract test, not API authorization proof. Guest-to-guest isolation is not yet solved by nullable customer_id: a future guest checkout contract must introduce a server-issued, high-entropy guest scope/token digest and bind idempotency replay to that scope. The global unique idempotency key currently prevents duplicate claims but does not itself establish authorization. HTTP routes remain 501; no production changes were made.
