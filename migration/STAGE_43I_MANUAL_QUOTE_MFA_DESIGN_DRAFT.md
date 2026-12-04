# Stage 43I — Manual quote and MFA implementation review (DRAFT)

**Status: implemented on the isolated development branch; CI run #669 passed. Expanded no-op/audit-rollback and two-session provider/manual concurrency regressions passed in CI run #675. Not release-approved.**

## Implemented

- Added `migration/024_admin_manual_quote_pg13_DRAFT.sql`.
- Added `POST /api/admin/market-quotes/gold-18k/manual`.
- Requires an active admin session, CSRF, and a one-use `market_quotes.write` step-up proof.
- Accepts only a positive whole-Toman decimal string; rejects Number input, fractions, malformed values, and values above 9007199254740991.
- Requires a non-empty operator reason and records actor, reason, previous/new quote values, action type, and repricing counts.
- Serializes manual writes with provider ingestion using the same transaction advisory lock.
- Writes `source='manual'`, `is_live=false`, and clears provider timestamp.
- Appends a manual history row with a distinct manual fingerprint namespace. It does not claim that the fingerprint is a provider-issued event ID.
- Calls the shared Stage 43C repricing primitive, preserving formula, product lock ordering, provenance, safe-integer guard, and all-or-nothing transaction semantics.
- Provider ingestion continues to reject takeover of a manual quote. No implicit handoff is allowed.
- Migration 014's history source constraint now admits `manual` as well as `talasanj`, so manual events can be represented without mislabeling them.

## PostgreSQL integration coverage

The isolated PostgreSQL 13 test covers:
- manual quote create and update;
- active admin session and correct one-use MFA scope;
- wrong-scope, replayed, expired, fractional, and over-safe-integer proof/input rejection;
- manual history, actor/reason audit, and product provenance;
- provider overwrite rejection while the current source is manual;
- same-price manual action preserves history/audit but performs no product repricing/provenance write;
- injected product-update failure rolls back quote, history, product, provenance, audit, and MFA consumption;
- injected manual-audit failure rolls back the transaction and leaves the MFA proof unconsumed.

The HTTP test covers strict input types, positive whole-Toman string validation, safe-integer ceiling, CSRF/admin middleware, and digest-only SQL arguments.

## CI evidence

- Run #669: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47350980007
- Both `pg13-and-node-tests` and `pg13-non-superuser-migration`: **success**.
- Run #675: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47355165875
- Both jobs passed: `pg13-and-node-tests` and `pg13-non-superuser-migration`.
- Same-price/no-op, audit-insert rollback, and two-session provider/manual race tests all passed.

## Remaining boundaries

- Provider/manual concurrency is serialized by the shared advisory transaction lock; a dedicated two-session race regression passed. The manual write remained authoritative regardless of lock winner.
- Manual-to-provider source handoff is implemented separately in Stage 43J. It requires a fresh `market_quotes.write` proof, a reason, a five-minute one-use authorization, and an append-only handoff audit. See `migration/STAGE_43J_PROVIDER_HANDOFF_REVIEW_DRAFT.md`.
- No live Talasanj credential, Cloudflare Worker scheduler, actual Stage/Production database, production data, Cloudflare configuration, DNS, secrets, `main`, or published storefront was accessed or changed.
- Migration 022/023/024 remain drafts and have only been applied to disposable PostgreSQL 13 CI.
- `auto_pricing_parity_unverified` remains fail-closed. Payment remains disabled.

## Disposition

Do not deploy this migration or enable automatic pricing based only on isolated CI. Complete the provider/manual concurrency regression and the separately reviewed provider handoff decision, then run the independent schema/security/release gate. No production authorization is implied by this draft.
