# Stage 43H — Provider-to-database integration (DRAFT)

**Status: development integration and CI verification complete; not release-approved.**

## Objective

Prove the full internal synchronization path using synthetic provider data and isolated PostgreSQL 13.23:

HTTP bearer-authenticated sync request
→ Talasanj payload parser and freshness validation
→ PostgreSQL SECURITY DEFINER ingestion function under the restricted API role
→ quote/history persistence
→ automatic product repricing
→ batch audit and per-product provenance.

This is an end-to-end test of the existing Node API adapter. It does not configure or deploy an external Cloudflare Worker scheduler.

## Existing route contract reviewed

- The route is mounted at `POST /internal/market-quotes/gold-18k/sync`.
- The route requires a dedicated bearer sync secret of at least 32 bytes.
- It rejects non-empty request bodies.
- It fetches the provider quote server-side; caller-supplied prices are never accepted.
- The parser requires Toman units, positive safe-integer price, a parseable timestamp, and the five-minute freshness / one-minute future tolerance.
- The route passes only normalized decimal/timestamp values to `mahgold_private.ingest_talasanj_gold18_quote`.
- The SQL function is granted to the restricted API role and executes as the stage owner.
- Provider/database error messages and payloads are not returned to callers.

## Development changes

- Added a dedicated per-process rate limit of 10 requests per minute to the internal sync router.
- Added an isolated PostgreSQL 13.23 HTTP integration test that:
  - rejects an invalid bearer token before provider access;
  - uses a fake provider transport with a valid synthetic Talasanj payload;
  - calls the real router and real database function under `mahgoldi_mahgold_api`;
  - verifies quote, history, product price, batch audit and provenance;
  - replays the same observation and verifies no duplicate side effects.
- Added the integration test to the full PostgreSQL CI workflow.

## CI evidence

- Full PostgreSQL 13.23 workflow run #652: successful.
- Both jobs passed: `pg13-and-node-tests` and `pg13-non-superuser-migration`.
- The new Stage 43H HTTP-to-PostgreSQL integration step passed under the restricted API role. It verified provider parsing, bearer rejection, real SQL ingestion, product repricing, audit/provenance, and idempotent replay.

## Explicit non-goals

- No live Talasanj credential is used.
- No Cloudflare Worker, Cron Trigger, production secret, DNS, domain, actual Stage or Production service is configured or changed.
- No migration is applied outside the disposable CI database.
- Manual quote operations and MFA are not implemented here.
- Automatic pricing remains fail-closed until all migration gates and external operational controls are approved.

## Remaining acceptance

- CI #652 must pass, including the new HTTP-to-PostgreSQL test.
- Review whether the 10/minute in-memory limiter is appropriate for the eventual deployment topology; it is process-local, not a distributed limiter.
- Define the external Worker schedule, retry/backoff, secret rotation, monitoring, and incident handling separately before any live connection.
