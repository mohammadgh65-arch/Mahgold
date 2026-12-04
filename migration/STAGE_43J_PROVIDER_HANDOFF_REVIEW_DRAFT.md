# Stage 43J — Explicit MFA-gated Talasanj source handoff (DRAFT)

**Status: implementation and Stage 43J regression passed in CI run #688; full workflow conclusion is pending. Development branch only. Not release-approved.**

## Objective

Allow an administrator to explicitly restore Talasanj as the source after a manual quote override, without allowing the provider sync path to silently overwrite a manual price.

## Implemented

- Added `migration/025_admin_talasanj_handoff_pg13_DRAFT.sql`.
- Added private one-use handoff authorization and append-only handoff audit tables.
- Added SECURITY DEFINER function `admin_authorize_talasanj_gold18_handoff`.
- Added `POST /api/admin/market-quotes/gold-18k/provider-handoff`.
- Requires active admin session, CSRF, a fresh one-use `market_quotes.write` step-up proof, and a non-empty operator reason.
- Authorization is bound to the current manual `gold_18k` quote and expires after five minutes.
- Only one pending authorization per symbol is allowed. Expired authorizations are revoked before a new authorization is created.
- The next new, valid Talasanj observation consumes the authorization under the same advisory transaction lock used by manual writes and provider ingestion.
- Exact provider replay is detected before handoff consumption and does not repeat the audit or repricing.
- Provider history, handoff audit, quote ownership change, product repricing, batch audit, and authorization consumption share one transaction. Failure rolls back the full handoff and leaves the authorization available for retry.
- After the one successful handoff, subsequent provider observations use the normal Talasanj path; no reusable authorization remains.

## Regression coverage

The PostgreSQL 13 integration test verifies:
- provider ingestion is rejected when a manual quote exists and no authorization is pending;
- wrong-scope and expired MFA proofs are rejected;
- expired handoff authorizations are not accepted and are revoked when a new authorization is issued;
- an injected handoff-audit failure rolls back the quote change and authorization consumption;
- retry with the still-valid authorization succeeds;
- final quote becomes `source='talasanj'` and `is_live=true`;
- products are repriced atomically;
- actor, reason, previous manual price, and accepted provider price are recorded;
- replay does not repeat handoff side effects.
- HTTP route tests enforce an exact reason-only body and forward only digests for session/proof.

## CI

- Run #688: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47356701655
- Stage 43J migration application: **success**.
- Stage 43J explicit handoff regression: **success**.
- Full workflow conclusion must be checked before release-gate review.

## Boundaries

- This is isolated PostgreSQL 13 CI evidence only.
- Migrations 022–025 remain drafts; no live or actual Stage database was modified.
- No live Talasanj key, Cloudflare Worker/Cron, Cloudflare settings, DNS, production secrets, `main`, or published storefront was touched.
- `auto_pricing_parity_unverified` remains fail-closed. Payment remains disabled.
- A production rollout still requires a separate schema/security review, a verified Stage migration rehearsal, operational Worker schedule/retry/monitoring design, and explicit release approval.
