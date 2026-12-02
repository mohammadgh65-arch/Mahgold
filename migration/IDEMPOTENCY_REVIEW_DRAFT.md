# Idempotency review — Stage 14 (draft; no endpoint)

## Current schema facts
The draft `orders` table includes nullable `idempotency_key uuid`, `idempotency_fingerprint text`, and `idempotency_response jsonb`. A partial unique index enforces uniqueness of non-null keys. This is a useful database guard, but it does not by itself implement safe replay semantics.

## Required request contract before implementation
1. The client supplies a high-entropy UUID key for one logical checkout attempt; scope should be tied to the authenticated customer (or a server-issued guest checkout identity), not globally trusted as authorization.
2. The server canonicalizes validated checkout intent and hashes it (SHA-256) into a request fingerprint. Never hash arbitrary raw JSON where key order, omitted defaults, or equivalent formats could differ.
3. In a single transaction, claim the key with a unique insert/constraint strategy. Concurrent same-key requests must serialize on the unique index.
4. If the key already exists:
   - same owner + same fingerprint + completed durable result: replay the stored result, without reserving inventory again;
   - same key + different fingerprint: return a conflict (HTTP 409) and do not mutate;
   - same key currently being processed: wait for the owning transaction or return a defined retryable response; do not create a second order.
5. The order, immutable order-item snapshots, reservation writes, initial status event, and durable idempotency result must commit together. A rollback must leave no partial order/reservation or replay record.
6. Store only the minimum response needed for deterministic replay; avoid persisting secrets, OTPs, payment credentials, or unnecessary personal data in `idempotency_response`.
7. Define retention/cleanup only after business and privacy requirements are approved. Do not silently expire keys while the order can still be retried.
8. Payment remains disabled. The request fingerprint must exclude any client-provided paid/payment status, and server logic must never accept it.

## Test matrix required before an order route exists
- Two concurrent same-key, same-payload requests => exactly one order/reservation; both callers receive the same stable result.
- Same key, different canonical payload => conflict; no second write.
- First transaction fails after key claim but before final writes => full rollback; retry may proceed.
- Response lost after commit => retry replays committed result.
- Different keys for the same last stock => stock concurrency test permits only one winner.
- Customer A cannot replay/read Customer B's result using a guessed key.
- Unique constraint remains effective under actual concurrent sessions.

## Current status / boundary
This is a schema and contract review only. No HTTP order route, idempotency service, or live database change is made. The API scaffold remains fail-closed (business routes return 501). Do not call this implementation complete until transaction-level multi-session tests pass on disposable PostgreSQL 13.23 and the guest/customer identity scope is approved.
