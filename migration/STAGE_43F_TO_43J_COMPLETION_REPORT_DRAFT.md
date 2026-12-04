# Stages 43F–43J — Completion and remaining release gates

**Development branch:** `mahgold-independent-backend-migration`  
**Scope:** isolated PostgreSQL 13.23 and Node.js tests only.  
**Status:** Stages 43F–43J have implementation/evidence recorded in the development branch. This is not a production or Stage deployment approval.

## Stage results

| Stage | Purpose | Result |
|---|---|---|
| 43F | Prove numeric typmods, safe-integer limits, PostgreSQL NUMERIC behavior, and half-Toman rounding boundaries | Draft domain proof and boundary regressions present; parity remains fail-closed outside tested domain |
| 43G | Reject over-scale and unsafe numeric inputs before API/SQL mutation; align SQL/API bounds | Implemented; CI #645 passed |
| 43H | Exercise bearer-authenticated Talasanj HTTP sync through parser, restricted SQL role, persistence, repricing, audit, and replay | Implemented; CI #652 passed |
| 43I | Add admin manual quote with scoped one-use MFA, exact integer Toman input, audit, and atomic repricing | Implemented; CI #675 passed |
| 43J | Add explicit, MFA-gated one-observation handoff from manual source back to Talasanj | Implemented; CI #688 passed |

## Important evidence

- Stage 43F parity evidence: 266 deterministic vectors in CI #11.
- Stage 43G PostgreSQL 13 + Node.js evidence: CI #645.
- Stage 43H provider-to-database integration: CI #652.
- Stage 43I manual quote + MFA + rollback + provider/manual race: CI #675.
- Stage 43J explicit handoff + expiry + rollback + replay: CI #688.
- Full Stage 43J run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47356701655
- Documentation/roadmap follow-up run #692: both PostgreSQL 13.23 jobs passed: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47364498667

## Current database draft sequence

- `migration/022_talasanj_observation_dedup_pg13_DRAFT.sql`
- `migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`
- `migration/024_admin_manual_quote_pg13_DRAFT.sql`
- `migration/025_admin_talasanj_handoff_pg13_DRAFT.sql`

These migrations are applied only in disposable CI PostgreSQL 13.23. They have not been applied to the real Stage or Production database.

## Stage 42 evidence update — 2026-12-04

A historical Library storefront snapshot was inspected. Its browser-side price preview confirms the visible calculation order (gold base, labor, seller profit, commission, VAT on non-gold components, final `Math.round`). This is supplemental evidence only: it is not the source PostgreSQL function/trigger and does not prove NUMERIC casts or intermediate rounding. The exact source routine and database-generated golden outputs remain unresolved. Automatic pricing remains fail-closed.

## What remains before any live release

1. **Schema compatibility rehearsal:** compare every migration assumption against the actual Stage schema and role ownership, then rehearse on a disposable clone. No real Stage writes are authorized by this report.
2. **External Worker operations:** define and separately approve Cloudflare Worker/Cron configuration, secret handling/rotation, retry/backoff, rate limits, monitoring, alerting, and failure recovery. The existing HTTP route test uses a fake provider transport; it does not prove a live Worker schedule.
3. **Provider identity:** observation fingerprinting is deterministic deduplication, not a provider-issued immutable event ID.
4. **Full numeric-domain proof:** generated parity vectors are broad but not exhaustive across all typmod combinations. Keep `auto_pricing_parity_unverified` fail-closed until a formally bounded domain proof is independently reviewed.
5. **Release gate:** perform a separate least-privilege/security review, migration ordering and rollback review, and explicit human approval before enabling automatic pricing.

## Explicit non-changes

- No changes to `main`, published storefront, actual Stage, Production, real database contents, Cloudflare configuration, DNS, secrets, or payment settings.
- No live Talasanj credential was used.
- TinyFish was not used.
- Payment remains disabled.
- Automatic pricing remains fail-closed.
