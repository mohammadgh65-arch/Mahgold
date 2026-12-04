# Stage 43I — Manual quote and MFA design review (DRAFT)

**Status: design review; implementation intentionally not started. No live changes.**

## 1. Verified existing capabilities

- `admin-auth.js` already allow-lists the MFA step-up scope `market_quotes.write`.
- `POST /mfa/step-up` verifies TOTP, rate-limits attempts, consumes the TOTP time step, and issues a random proof with a 120-second expiry.
- The admin step-up record stores a digest, actor, action scope, expiry, and one-use consumption state.
- The existing administrator product mutation function demonstrates the required database-side pattern: validate the admin session, consume a scoped proof inside the same transaction, perform the write, and append an audit record.
- `mfa.js` provides TOTP verification and AES-256-GCM encryption primitives.

## 2. Missing capabilities

- No HTTP route exists for manually setting the `gold_18k` quote.
- No SECURITY DEFINER SQL function exists for an authorized manual quote write.
- No manual quote audit table exists.
- No manual quote pricing-batch audit exists.
- The target migrations contain no generic market-quote trigger that reprices products for manual quote changes.
- Stage 43C's atomic quote/repricing function is provider-specific. It writes provider history, Talasanj batch audit, and product provenance in one transaction.
- Provider ingestion deliberately rejects a current quote whose source is `manual`. This is a correct fail-closed behavior; it must not be bypassed.

## 3. Critical design constraint

A manual quote update must not update only `public.market_quotes`. That would leave auto-priced product rows stale while the current quote changed. It must not call the provider-only ingestion function, because that function correctly rejects manual-to-provider source handoff.

The safe implementation requires a shared database-side product repricing primitive that can be called by both:
1. the Talasanj ingestion transaction; and
2. the MFA-authorized manual quote transaction.

The shared primitive must preserve:
- exact PostgreSQL NUMERIC formula and final whole-Toman rounding;
- the safe-integer ceiling;
- the same jewelry-category allow-list and inactive-product inclusion;
- deterministic UUID lock order;
- no-op behavior when the final integer price is unchanged;
- per-product provenance only for actual price changes;
- all-or-nothing rollback on any product, provenance, or audit failure.

## 4. Proposed manual write contract

HTTP:
- `POST /api/admin/market-quotes/gold-18k/manual`
- Admin session + CSRF required.
- `X-Admin-Step-Up` proof required, scoped to `market_quotes.write`, one-use, maximum 120 seconds.
- Accept only a plain positive integer Toman string and a non-empty operator reason.
- Reject JavaScript Number input for manual money values; keep the exact integer string through JSON and SQL binding.
- No client-supplied actor ID, timestamp, source, live flag, or product prices.

Database transaction:
1. Validate the session digest and active admin membership.
2. Acquire the same provider/symbol advisory lock used by Talasanj.
3. Lock the current `gold_18k` quote row.
4. Consume the one-use `market_quotes.write` step-up proof.
5. Upsert the quote with `source='manual'`, `is_live=false`, current transaction timestamp, and null provider timestamp.
6. Append a manual quote event/history record.
7. Invoke the shared atomic product repricing primitive.
8. Append manual actor/reason/previous-value/new-value/batch-count audit records.
9. Commit only after every write succeeds.

The audit design must not misrepresent a manual action as a Talasanj provider event. Provider observation fingerprint semantics must remain distinct from manual actor/action audit semantics.

## 5. Manual-to-provider handoff

The existing provider function rejects manual-source takeover. Keep that behavior.

A later handoff must be a separate explicit administrator action, protected by a fresh `market_quotes.write` step-up proof and an audit record. It must not silently relabel a manual price as a live provider quote. The handoff should authorize the next valid provider observation to take ownership, and pricing must remain fail-closed until that observation is accepted.

## 6. Required tests before implementation can be accepted

- Missing, expired, wrong-scope, consumed, and replayed MFA proofs.
- Non-admin session and revoked/expired session.
- Invalid price syntax, zero, negative, decimal, over-safe-integer, and malformed reason.
- Manual quote create and update.
- Manual quote write while a provider quote is current.
- Exact same-price manual update behavior and audit semantics.
- Repricing of active and inactive eligible products.
- Exclusion of manual-priced and unsupported-category products.
- Concurrent provider/manual attempts serialize on the same lock.
- Injected failure at product update, provenance, manual audit, and batch audit rolls back quote, history, and all product changes.
- Provider sync remains blocked while manual source is current.
- Explicit handoff requires a fresh scoped proof and is consumed exactly once.

## 7. Disposition

Do not add a manual quote route until the shared repricing primitive and audit schema are reviewed. A quote-only update would create stale product prices and is not acceptable.

No changes to production, actual Stage, Supabase, Cloudflare, DNS, provider secrets, or the published storefront were made. Automatic pricing remains fail-closed.
