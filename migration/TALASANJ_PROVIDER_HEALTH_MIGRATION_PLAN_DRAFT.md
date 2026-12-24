# Talasanj provider health persistence and migration plan — DRAFT

**Status: DESIGN ONLY / NOT APPROVED FOR EXECUTION.**  
**Target branch:** `work/stage-pricing-preflight-final`  
**Companion contract:** `migration/TALASANJ_PROVIDER_HEALTH_CONTRACT_DRAFT.md`

This document completes the database/API implementation design. It is not an executable migration and does not authorize schema changes, API deployment, Stage access, provider calls, sync activation, pricing-gate changes, or UI work.

## 1. Decisions carried forward from the contract

The design uses:

- One current-state row for provider `talasanj` and symbol `gold_18k`; no event-history table in the first version.
- Four derived states: `unknown`, `healthy`, `degraded`, `unhealthy`.
- A 300-second freshness limit, with age exactly 300 seconds treated as fresh.
- A separate read-only admin endpoint: `GET /api/admin/market-quotes/provider-health`.
- The existing admin session and CSRF middleware conventions.
- No changes to `store_settings.price_provider_status`, `GET/PATCH /api/admin/store-settings`, dashboard UI, pricing calculations, ingestion SQL, advisory locking, or `pricingReconciled`.

These are proposed defaults pending owner approval.

## 2. Logical table contract

Proposed relation: `mahgold_private.provider_health_state`.

Primary key: `(provider, symbol)`.

| Column | Proposed type | Nullability | Constraint / meaning |
|---|---|---|---|
| provider | text | NOT NULL | Check constraint permits only `talasanj` |
| symbol | text | NOT NULL | Check constraint permits only `gold_18k` |
| active_attempt_id | uuid | NOT NULL | Identifier of the most recently started attempt; row is created on first attempt |
| last_attempt_at | timestamptz | NULL | Database clock time of latest attempt start |
| last_provider_success_at | timestamptz | NULL | Latest provider response validated by the client and accepted for the current attempt |
| last_sync_success_at | timestamptz | NULL | Latest complete successful quote-ingestion transaction |
| last_sync_success_observed_at | timestamptz | NULL | Provider observation timestamp associated with that committed sync |
| last_error_at | timestamptz | NULL | Latest failure recorded for the active attempt |
| last_error_stage | text | NULL | Finite stage allow-list |
| last_error_code | text | NULL | Finite sanitized code allow-list |
| updated_at | timestamptz | NOT NULL | Database clock time of last successful state mutation |

Required constraints:

1. Primary key on `(provider, symbol)`.
2. `provider = 'talasanj'` and `symbol = 'gold_18k'` for this first deployment.
3. `last_error_stage` is NULL or one of `provider_network`, `provider_authentication`, `provider_http`, `provider_response`, `database_ingest`, `health_persistence`, `internal`.
4. Error timestamp, stage, and code are either all NULL or all non-NULL.
5. `last_sync_success_observed_at` cannot be set without `last_sync_success_at`.
6. Timestamp columns are written from PostgreSQL `clock_timestamp()` (or a single captured database timestamp per operation); browser timestamps are never accepted.

Do not add a persisted `health` or `is_healthy` boolean. Health is derived at read time.

## 3. Attempt ordering and concurrency protocol

Each sync request creates a cryptographically random UUID attempt ID in the API process before any provider request.

### 3.1 Begin attempt

A short, independent statement inserts or updates the singleton row:

- Set `active_attempt_id` to the new attempt ID.
- Set `last_attempt_at` to the database clock.
- Update `updated_at`.
- Do not clear prior error or success timestamps merely because a new attempt started.

The upsert must serialize on the primary-key row. The attempt becomes the only attempt allowed to update the current-attempt fields.

### 3.2 Provider validation success

After `fetchGold18kQuote()` resolves, record `last_provider_success_at` only with a conditional update whose predicate includes the matching `active_attempt_id`.

If a newer attempt has already started, the older attempt's update affects zero rows and is discarded. Do not retain process-local success as authoritative API state.

### 3.3 Complete ingestion success

Call the existing `mahgold_private.ingest_talasanj_gold18_quote(...)` exactly as today. Do not wrap the health update into its SQL function or transaction.

Only after the ingestion query resolves successfully, perform a separate conditional update for the same attempt ID:

- Set `last_sync_success_at` to the database clock.
- Set `last_sync_success_observed_at` to the validated quote's `observed_at`.
- Clear the current error triple.
- Update `updated_at`.

If the conditional update affects zero rows, a newer attempt owns current state. The quote transaction remains committed; never attempt to roll it back.

### 3.4 Failure

Map the failure to an allow-listed `stage` and `code`, then write the error triple only if `active_attempt_id` still matches.

An older attempt must not overwrite a newer attempt's success or failure. A failure from the active attempt must not erase the previous successful-sync timestamps.

If the health write fails, preserve the original sync outcome and log only a stable sanitized code. A health persistence error must not mask the provider/ingestion error. If the database is unavailable, no durable health failure can be claimed.

### 3.5 Lock-order rule

Health writes must not acquire the pricing advisory lock `mahgold:quote:talasanj:gold_18k`, must not lock quote/product rows, and must not be called from inside the ingestion transaction. The health singleton row is the only row they may contend on.

This prevents introducing a reverse lock edge into the existing pricing transaction graph.

## 4. Derived state algorithm

Use one database timestamp per read, captured once as `as_of`.

Let `age_seconds = EXTRACT(EPOCH FROM (as_of - last_sync_success_at))`.

1. If `last_sync_success_at IS NULL`: `unknown`.
2. Else if `age_seconds > 300`: `unhealthy`.
3. Else if `last_error_at IS NOT NULL AND last_error_at > last_sync_success_at`: `degraded`.
4. Else: `healthy`.

The ordering is intentional: stale success is `unhealthy` even if a recent failure is also recorded. Exactly 300 seconds remains fresh. A future sync-success timestamp should be treated as invalid state and fail closed as `unhealthy` (and surfaced only as a sanitized diagnostic, not silently clamped).

A provider fetch success followed by ingestion failure updates provider success but not sync success. It is therefore `degraded` if the prior complete sync remains fresh, otherwise `unhealthy`.

A successful sync clears the current error triple only when its attempt ID is still active.

## 5. Error classification contract

The recorder receives structured classifications; it must never persist arbitrary `error.message`.

| Failure source | Stage | Allowed public code |
|---|---|---|
| Abort/timeout | provider_network | `talasanj_timeout` |
| Fetch transport failure | provider_network | `talasanj_network_error` |
| HTTP 401 | provider_authentication | `talasanj_authentication_failed` |
| Other non-success HTTP | provider_http | `talasanj_http_error` |
| JSON parsing | provider_response | `talasanj_invalid_json` |
| Invalid payload | provider_response | `talasanj_invalid_quote_payload` |
| Quote validation rejection | provider_response | Explicit allow-listed `talasanj_quote_rejected_*` reason codes only |
| Ingestion SQL call failure | database_ingest | `quote_ingest_failed` or `database_unavailable` from an explicit internal mapping |
| Health write failure | health_persistence | `health_state_write_failed` |
| Unclassified exception | internal | `quote_sync_failed` |

The API returns only the persisted allow-listed code and stage. Never expose raw HTTP status text, provider response bodies, headers, SQLSTATE, SQL text, stack traces, hostnames, credentials, or connection strings.

Do not classify every PostgreSQL exception as database unavailable. Only map known connection-class failures to `database_unavailable`; map other ingestion failures to the stable generic `quote_ingest_failed`.

## 6. Proposed migration sequencing

The eventual migration must be a new, forward-only numbered migration after the current latest migration. The exact next number must be selected only after inspecting the repository's migration registry and ordering.

The migration should:

1. Create `mahgold_private.provider_health_state` with the constraints above.
2. Revoke all privileges from `PUBLIC`.
3. Grant only the minimum required SELECT/INSERT/UPDATE privileges to the API runtime role, using the exact role name confirmed by the current migration conventions.
4. Grant no privileges to anonymous/customer roles.
5. Add no trigger on `market_quotes`, `products`, or `store_settings`.
6. Seed no fake `healthy` row. No row means `unknown`.
7. Include an explicit down/rollback procedure in the migration documentation; rollback drops only this new health relation and must not touch quote/product/pricing data.

Do not assume the runtime role name or migration number from this document. Confirm both from the live branch files before authoring executable SQL.

## 7. API implementation contract

The router already uses `createRequireAdmin(pool)` and the local `csrf` middleware in `migration/api-v2/admin-business.js`. The new route belongs in that existing router, adjacent to the current admin market-quote routes; do not create a second admin authentication mechanism.

Route: `GET /admin/market-quotes/provider-health` within the existing API router mount.

Behavior:

- Middleware order: `requireAdmin`, then `csrf`, then handler, matching existing admin GET endpoints.
- Query only the singleton health row; no provider client is injected or called.
- Capture `as_of` once in SQL and derive health in that same statement.
- Return `{ ok: true, data: { provider, symbol, health, freshness_limit_seconds, as_of, last_attempt_at, last_provider_success_at, last_sync_success_at, last_sync_success_observed_at, last_error } }`.
- `last_error` is null or contains only `at`, `stage`, and `code`.
- If no row exists, return a valid `unknown` response with null timestamps; do not treat no row as a database error.
- If the query fails, pass the error to the existing centralized error handler; the HTTP layer must return a generic 503 for health-state read unavailability without exposing internals.
- No writes, provider requests, rate-limit bypass, sync triggering, or mutation on GET.

The existing dashboard summary remains unchanged. The admin frontend is explicitly out of scope.

## 8. Required automated tests before any Stage proposal

All tests use fake provider clients, synthetic data, and disposable PostgreSQL only.

### Unit tests

- Every stable `TalasanjError.code` maps to the expected stage and sanitized code.
- Unknown error codes map to `internal / quote_sync_failed`.
- Raw messages, headers, payloads, and stack traces never appear in persisted state or HTTP JSON.
- Health derivation covers no row, no success, 299.999s, exactly 300s, 300.001s, stale success, later failure, recovery, and future timestamp.
- The API response omits non-allow-listed properties.

### PostgreSQL integration tests

- Table constraints reject unknown provider/symbol and invalid stage/code combinations.
- Runtime role can perform only the required operations; public/anonymous roles cannot read or write.
- No seeded row yields `unknown`.
- Attempt start, provider success, sync success and failure update the expected fields.
- A failed health write after successful ingestion does not roll back the committed quote transaction.
- A failed ingestion does not advance `last_sync_success_at`.
- Health write failure does not mask the original sync failure.
- An older attempt completing after a newer attempt starts cannot mutate current-attempt state.
- An older attempt's late success cannot clear a newer attempt's error.
- Health operations do not acquire the pricing advisory lock.
- Existing quote, repricing, audit, provenance, manual-product, and lock-order regression suites remain unchanged and pass.

### HTTP integration tests

- Valid admin session plus valid CSRF receives the read-only health document.
- Missing/invalid admin session receives 401.
- Invalid CSRF receives 403.
- Database read failure returns generic 503 with no SQL/error details.
- GET does not call the provider client and does not mutate any row.
- Existing `GET/PATCH /admin/store-settings` behavior and dashboard response are unchanged.
- The sync route remains disabled unless the existing explicit `pricingReconciled === true` gate is supplied by isolated tests; production defaults remain fail-closed.

## 9. Rollout gates (not authorized)

Before a Stage change is even proposed:

1. Owner approves the contract decisions in section 12 of the companion document.
2. Executable migration and API changes are reviewed on the branch.
3. PostgreSQL 13 and 16 migration rehearsals pass on disposable databases.
4. Full Node, PostgreSQL, HTTP, and pricing regression suites pass.
5. PR mergeability/conflicts and required CI checks are understood.
6. Owner separately authorizes a Stage deployment.

No step in this document authorizes merge, Stage migration, service restart, real provider fetch, sync, pricing-gate opening, or Production activity.

## 10. Explicitly unchanged

- Pricing formula and rounding implementation.
- Automatic and manual pricing modes.
- Shared advisory lock and transaction boundaries.
- Quote acceptance and freshness validation.
- `pricingReconciled` and all fail-closed quote controls.
- Legacy `store_settings.price_provider_status`.
- Admin UI, dashboard layout, store settings routes, and public storefront.
- Supabase, Cloudflare Production, DNS, customer/order/payment/OTP data.


## 11. Implementation status (branch-only)

The first implementation slice is now present on `work/stage-pricing-preflight-final`:

- `migration/048_talasanj_provider_health_state_pg13_DRAFT.sql`: isolated health-state table and least-privilege runtime grants.
- `migration/api-v2/provider-health.js`: attempt-scoped, best-effort recorder and finite failure classification.
- `migration/api-v2/talasanj-sync.js`: health events recorded outside the quote-ingestion transaction; the existing pricing reconciliation gate is unchanged.
- `migration/api-v2/admin-business.js`: read-only, administrator-session and CSRF-protected health endpoint.
- `migration/api-v2/provider-health.test.js` and `migration/tests/pg13-provider-health.sql`: unit/HTTP and database privilege coverage.
- OpenAPI and API README updated. No admin UI was changed.

CI is being run against disposable PostgreSQL instances only. A successful CI run is not approval to apply migration 048 to Stage. The PR remains draft and unmerged.
