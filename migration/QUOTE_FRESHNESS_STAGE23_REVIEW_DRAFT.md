# Stage 23 — market quote freshness and ordering review

Status: validation contract covered by pure unit tests; persistence/concurrency behavior not implemented.

## Source-observed contract

For the `gold_18k` quote used by automatic jewelry pricing:
- price must be strictly positive;
- `observed_at` must be no more than five minutes old;
- up to one minute of future clock skew is tolerated;
- source `manual` requires `is_live=false`;
- every non-manual provider source requires `is_live=true`.

The API helper `validateGoldQuote` enforces these rules using an injectable clock. Stage 23 adds exact-boundary tests:
- exactly 300,000 ms old: accepted;
- 300,001 ms old: rejected;
- exactly 60,000 ms in the future: accepted;
- 60,001 ms in the future: rejected;
- zero quote, invalid timestamp and provider/live mismatch: rejected.

## What is not yet implemented

- There is no quote ingestion/synchronization HTTP route.
- There is no database trigger in the draft that enforces quote freshness or source/live consistency.
- There is no monotonic provider timestamp/version check to prevent a delayed older response from overwriting a newer quote.
- There is no transaction that locks the quote row and all eligible auto-priced products and recalculates them atomically.
- There is no audit record for quote updates or repricing.
- The five-minute policy is a pricing eligibility rule, not a guarantee that a quote update is continuously polled or that product prices are always refreshed within five minutes.

## Required implementation contract when API work begins

1. Validate provider signature/authentication and parse provider timestamps on the server.
2. Reject invalid, zero/negative, excessively future, or stale incoming observations according to the agreed ingestion policy.
3. Lock the symbol row and reject any observation older than the stored `observed_at` (ties require a deterministic provider sequence/version rule).
4. In one transaction, update the quote and recalculate only eligible automatic jewelry products, locking products in deterministic ID order.
5. Roll back quote and all product changes together on any calculation or persistence error.
6. Keep manual products unchanged and require fresh admin step-up for manual quote changes or sensitive pricing configuration changes.
7. Record source, provider observation time, ingestion time, actor, and outcome without storing provider secrets.

No quote sync or product repricing writes are enabled in this stage. No live database was queried or changed.
