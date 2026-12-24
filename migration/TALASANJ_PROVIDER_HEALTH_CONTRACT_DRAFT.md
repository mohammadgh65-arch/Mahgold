# Talasanj provider health contract — DRAFT

**Status: DESIGN ONLY / NOT APPROVED FOR IMPLEMENTATION.**  
**Target branch:** `work/stage-pricing-preflight-final`  
**Scope:** documentation only. No schema, API, worker, cron, secret, Stage, Production, pricing-gate, or UI changes are authorized by this document.

## 1. Purpose and non-goals

The existing `store_settings.price_provider_status` value is written as `connected` by a successful quote-ingestion transaction. It is not a live health signal: a later provider or database failure does not necessarily change it.

This contract separates three facts:

1. **Provider fetch success:** Talasanj returned a structurally and semantically valid quote.
2. **Quote sync success:** the validated quote and all required automatic repricing/audit writes committed successfully in PostgreSQL.
3. **Current health:** a derived assessment based on the most recent attempt, durable success timestamps, and the five-minute quote-freshness policy.

Non-goals:

- Do not change the gold pricing formula, rounding, trigger parity, advisory lock, transaction boundary, quote eligibility, or manual pricing behavior.
- Do not enable the quote-sync endpoint or change `pricingReconciled`.
- Do not add a scheduler, cron, background worker, or new secret.
- Do not call Talasanj or perform a real sync as part of health reads.
- Do not expose provider credentials, authorization headers, raw provider bodies, SQL text, or database connection details.
- Do not change the admin panel layout or visual design.

## 2. Existing behavior and compatibility

The current client in `migration/api-v2/talasanj.js` validates the provider response and throws stable `TalasanjError.code` values for network, timeout, authentication, HTTP, JSON, payload, and quote-validation failures.

The current router in `migration/api-v2/talasanj-sync.js` calls the provider and then calls `mahgold_private.ingest_talasanj_gold18_quote(...)`. Its catch path logs a stable error code and returns the generic `quote_sync_unavailable` response. It does not persist an independent health event.

The atomic ingestion migration writes `store_settings.price_provider_status='connected'` in the same transaction as quote and repricing work. That legacy field must remain backward-compatible and must not be reinterpreted as current health.

The existing admin `GET /api/admin/store-settings` and `PATCH /api/admin/store-settings` are for the public store name. Do not overload those endpoints or broaden their PATCH body.

## 3. Authoritative event semantics

All timestamps are UTC `timestamptz` values produced by the server/database clock, not browser time.

- `last_attempt_at`: time the latest sync attempt began. Recording this is best-effort and must not block the provider request.
- `last_provider_success_at`: time the provider returned a quote that passed client-side validation. This does **not** mean the quote was stored.
- `last_sync_success_at`: time the quote ingestion function completed successfully, including all required quote, repricing, and provenance writes. This is the authoritative success timestamp for pricing freshness.
- `last_error_at`, `last_error_stage`, `last_error_code`: most recent classified failure. Clear these only after a later complete sync success has been durably recorded.
- `last_sync_success_observed_at`: optional provider observation timestamp associated with the last completed sync; keep distinct from the server receipt/success time.

A duplicate provider observation that is accepted as an idempotent successful ingestion counts as a successful sync attempt, but must not be represented as a new price change or product repricing.

## 4. Proposed persistence model

Prefer a dedicated singleton state row per provider/symbol in a restricted schema, e.g. `mahgold_private.provider_health_state`, keyed by `(provider, symbol)`.

Proposed fields (names are logical contract names, not an approved SQL migration):

| Field | Type | Meaning |
|---|---|---|
| `provider` | text | Exact allow-listed provider identifier: `talasanj` |
| `symbol` | text | Exact quote identity: `gold_18k` |
| `last_attempt_at` | timestamptz nullable | Latest attempt start |
| `last_provider_success_at` | timestamptz nullable | Latest validated provider response |
| `last_sync_success_at` | timestamptz nullable | Latest fully committed ingestion |
| `last_sync_success_observed_at` | timestamptz nullable | Provider observation timestamp for that sync |
| `last_error_at` | timestamptz nullable | Latest failure time |
| `last_error_stage` | text nullable | One of the stable stages below |
| `last_error_code` | text nullable | Sanitized allow-listed code |

The API must derive health from these facts at read time. Do not persist a mutable `healthy` boolean or treat `price_provider_status='connected'` as a health source.

Access must be limited to the API runtime role for the required operations and the authorized admin read path. No public storefront access.

## 5. Failure taxonomy

Use a finite allow-list. The category and stage are separate from the provider's raw error message.

| Category | Stage | Examples of stable codes |
|---|---|---|
| Network/transport | `provider_network` | `talasanj_network_error`, `talasanj_timeout` |
| Authentication | `provider_authentication` | `talasanj_authentication_failed` |
| Provider HTTP response | `provider_http` | `talasanj_http_error` |
| Invalid provider response | `provider_response` | `talasanj_invalid_json`, `talasanj_invalid_quote_payload`, `talasanj_quote_rejected_*` |
| Database ingestion | `database_ingest` | `quote_ingest_failed`, `database_unavailable`, `database_constraint_failed` |
| Health-state persistence | `health_persistence` | `health_state_write_failed` |
| Unknown internal failure | `internal` | `quote_sync_failed` |

Rules:

- Preserve known `TalasanjError.code` values only when they match the allow-list.
- Do not return or persist `error.message`, stack traces, SQLSTATE details, raw provider payloads, response headers, or secrets in the admin API.
- Database errors are classified by the operation stage and a stable mapped code; do not expose raw PostgreSQL codes to the browser.
- A non-401 HTTP response is a provider HTTP failure, not a network failure.
- Health-state persistence failure must not mask the original sync failure.

## 6. Write ordering and failure isolation

The health recorder must be independent of the quote/repricing transaction.

Proposed sequence:

1. Best-effort record `last_attempt_at`; failure to record must not prevent the provider request.
2. Fetch and validate the provider quote.
3. After successful provider validation, best-effort record `last_provider_success_at`.
4. Call the existing atomic ingestion function without changing its transaction semantics.
5. After it returns success, durably record `last_sync_success_at`, its provider observation time, and clear the previous error fields.
6. If provider fetch/validation or database ingestion fails, attempt a separate health-state write recording the classified failure.
7. If PostgreSQL is unavailable, the health-state write may also fail. Log only a sanitized code to the existing server log. Never claim that this failure was durably recorded.

Health recorder writes must use separate short database operations/transactions and must never be nested inside, or required for committing, the quote/repricing transaction. Health recorder failure must not roll back an already committed quote sync.

Race handling:

- Serialize or conditionally update health events for the same provider/symbol so an older concurrent attempt cannot overwrite a newer attempt's state.
- Use server/database timestamps and a deterministic attempt identifier or monotonic attempt ordering if needed.
- A late success from an older attempt must not erase a newer attempt's failure. Define this in tests before implementation.
- A health write must not acquire locks in an order that conflicts with the pricing advisory lock `mahgold:quote:talasanj:gold_18k`.

## 7. Derived health state

Use the existing five-minute quote-freshness threshold (300 seconds) as the initial health freshness limit. This is a health-reporting rule; it does not change the quote acceptance or pricing rules.

Recommended derivation:

- **unknown:** no durable successful sync exists.
- **healthy:** the last completed sync is no older than 300 seconds and there is no later recorded failure.
- **degraded:** a later attempt failed, but the last completed sync is still no older than 300 seconds.
- **unhealthy:** no successful sync exists, or the last completed sync is older than 300 seconds.

Additional rules:

- A validated provider response followed by a database ingestion failure updates provider-fetch success but not sync success; health is degraded while the previous completed sync remains fresh, otherwise unhealthy.
- A network/authentication/invalid-response failure does not erase the previous provider-fetch or sync-success timestamps.
- A complete later sync success clears the current error and restores healthy while its sync timestamp remains within the freshness window.
- At exactly 300 seconds, treat the sync as fresh; after 300 seconds, treat it as stale. Use one database/server timestamp for the calculation.
- If the health row cannot be read, the API must return a service-unavailable response; it must not fabricate `healthy` or fall back to `connected`.
- If a database outage prevented persisting a failure, the last successful sync still becomes unhealthy by time-based expiry. While the database is unavailable, the health endpoint itself cannot promise a live answer.

## 8. Proposed admin read API

Add a separate read-only endpoint only after this contract is approved:

`GET /api/admin/market-quotes/provider-health`

Requirements:

- Reuse the existing admin session authentication and CSRF conventions used by admin GET endpoints.
- No provider call, quote sync, write, scheduler trigger, or state mutation occurs on GET.
- Do not change `GET/PATCH /api/admin/store-settings`.
- Do not change the existing dashboard layout in this phase.
- Return only allow-listed health fields.

Proposed success response:

```json
{
  "ok": true,
  "data": {
    "provider": "talasanj",
    "symbol": "gold_18k",
    "health": "degraded",
    "freshness_limit_seconds": 300,
    "last_attempt_at": "2026-12-24T10:00:00.000Z",
    "last_provider_success_at": "2026-12-24T09:59:58.000Z",
    "last_sync_success_at": "2026-12-24T09:57:00.000Z",
    "last_sync_success_observed_at": "2026-12-24T09:56:59.000Z",
    "last_error": {
      "at": "2026-12-24T10:00:01.000Z",
      "stage": "database_ingest",
      "code": "database_unavailable"
    }
  }
}
```

The example is illustrative only; timestamps and status are not live observations.

Proposed failure behavior:

- `401`: no valid admin session.
- `403`: admin session lacks the required access, if role checks apply.
- `503`: health state cannot be read or the database is unavailable.
- Never return provider secrets, raw error messages, SQL details, or connection information.

## 9. Admin UI compatibility

No UI changes are part of this contract. The first implementation should expose the API contract and tests only. A later, separately approved UI task may decide whether and where to display provider health without moving, recoloring, resizing, or redesigning existing dashboard components.

## 10. Acceptance test matrix

Tests must use synthetic fixtures and a disposable PostgreSQL database only.

| ID | Scenario | Expected result |
|---|---|---|
| PH-01 | No health row / no prior sync | `unknown` |
| PH-02 | Successful provider validation and successful ingestion | Provider and sync timestamps advance; `healthy` |
| PH-03 | Network error with a fresh previous sync | `degraded`; previous success timestamps retained |
| PH-04 | Authentication failure | Authentication category; no provider-success timestamp advancement |
| PH-05 | Invalid JSON or invalid quote payload | Invalid-response category; no sync-success advancement |
| PH-06 | Provider valid, database ingestion fails | Provider-success advances if health write succeeds; sync-success unchanged; `degraded` or `unhealthy` based on previous sync age |
| PH-07 | Database unavailable for both ingestion and health write | Original sync fails; sanitized log only; no false claim of durable error recording |
| PH-08 | Last sync age exactly 300 seconds | Still fresh |
| PH-09 | Last sync age greater than 300 seconds | `unhealthy` |
| PH-10 | Later successful sync after a failure | Error cleared; `healthy` |
| PH-11 | Health-state write fails after successful quote commit | Quote remains committed; health write failure is logged; no rollback |
| PH-12 | Older concurrent attempt finishes after newer failure | Older result cannot overwrite newer attempt state |
| PH-13 | Health GET | Read-only; no provider call and no database mutation |
| PH-14 | Unauthenticated admin health GET | `401` |
| PH-15 | Health row read fails | `503`; never fall back to legacy `connected` |
| PH-16 | API response inspection | No secrets, raw payloads, stack traces, SQL, or database details |
| PH-17 | Existing settings endpoints | Store-name GET/PATCH behavior unchanged |
| PH-18 | Pricing regression | No changes to quote ingest, formula, repricing, manual products, advisory lock, or pricing gate |

## 11. Operational and security constraints

- No cron, scheduled task, background worker, polling loop, new external service, or new secret.
- No real Talasanj request during design review or unit/integration tests; use injected fake clients and synthetic fixtures.
- Do not enable the internal sync route or alter `pricingReconciled`.
- Do not run migrations against Stage or Production.
- Do not access or modify real customer/order data.
- Keep provider health state restricted to the admin API.
- Use bounded retention if an append-only event history is proposed later; this draft proposes a single current-state row, not an unbounded event log.
- Preserve the existing manual pricing path and legacy `price_provider_status` field.

## 12. Open decisions requiring approval before implementation

1. Approve the dedicated singleton health-state table and exact field names.
2. Approve the four user-facing health states: `unknown`, `healthy`, `degraded`, `unhealthy`.
3. Approve the five-minute health freshness limit and exact boundary behavior.
4. Approve the proposed admin read endpoint and its response shape.
5. Decide whether a provider-fetch success timestamp that cannot be durably written should be omitted from the API (recommended) rather than held only in process memory.
6. Approve whether to retain only current state or later add a bounded, restricted diagnostic event history.

Until these decisions are approved, this document remains a design draft and must not be treated as implementation authorization.
