# Supabase Edge Function Replacement Inventory

Read-only source inspection. This document maps behavior to the independent Node.js API. No function or secret was changed.

| Current function | Existing behavior | Independent replacement |
|---|---|---|
| mahgold-create-order | Verified-customer check, bounded JSON body, required idempotency UUID, per-customer rate limit, profile upsert, server-side order RPC. It currently fails closed unless MAHGOLD_ORDERS_ENABLED=true. | Implement equivalent API route and database transaction. Keep checkout disabled by default; preserve verified-user requirement, rate limiting, idempotency, server-side price/inventory validation, and no-paid-status guard. |
| mahgold-sync-market-quote | Authenticates with a dedicated x-sync-token, fetches the Mahgold Talasanj bridge, checks quote freshness (max 5 minutes, small future tolerance), validates positive prices, upserts accepted quotes and updates provider status. | Implement protected internal route or scheduled Node task. Keep token server-side, use timeouts, validate provider timestamp and all prices, and never replace good quotes with stale/invalid data. |
| mahgold-test-talasanj | Calls Talasanj prices endpoint and validates timestamp, Toman unit, positive 18k quote and market-open flag. | Keep as an admin-only diagnostic endpoint or internal test script; do not expose provider diagnostics publicly. |
| mahgold-kavenegar-send-sms | Verifies Supabase Auth SMS webhook signature, validates Iranian mobile number and OTP, then calls Kavenegar verify/lookup. | Replace Supabase Auth hook with an API-owned OTP lifecycle: cryptographically generated one-time code, hashed storage, expiry, attempt limits, resend cooldown, single-use verification, and Kavenegar delivery. Never log or store plaintext OTP. |
| mahgold-send-transactional-email | Requires a valid verified Supabase email user; supports welcome and account_notice; sends via Mailjet. | Replace Supabase user-token verification with the new independent session and verified email state. Keep Mailjet credentials server-only; validate/escape all dynamic content and restrict templates. |

## Secrets that must be re-created in the host's protected environment

Names below are planning labels, not actual values:
- DATABASE_URL (localhost only; TLS policy based on host-supported local socket/TLS configuration)
- SESSION_SECRET / COOKIE_SIGNING_SECRET
- OTP_HMAC_SECRET or equivalent key for OTP hashing
- KAVENEGAR_API_KEY and KAVENEGAR_OTP_TEMPLATE
- MAILJET_API_KEY, MAILJET_SECRET_KEY, MAILJET_FROM_EMAIL, MAILJET_FROM_NAME
- TALASANJ_KEY (only if the Node API calls Talasanj directly) OR MAHGOLD_QUOTE_SYNC_TOKEN if retaining the existing Cloudflare bridge
- ADMIN_TOTP_ENCRYPTION_KEY or equivalent protected key for MFA secret encryption
- Any other server-only credentials found in the current host API and deployment configuration

Never copy secret values into Git, SQL dumps, browser code, logs, or this repository.

## Important implementation notes

- The current order function is deliberately disabled until payment and compliance readiness. Preserve that fail-closed behavior.
- Do not trust browser-supplied customer IDs, admin flags, price totals, stock counts, roles, or payment status.
- The independent auth system must own verification, session issuance, session revocation, and authorization. Supabase JWTs and Supabase user IDs are not an authentication mechanism after cutover.
- The current quote bridge is hosted on Cloudflare. Its continued use is optional; if retained, treat it as an external provider integration and authenticate it with a strong secret.
- The current email/SMS functions rely on Supabase Auth lifecycle hooks. Replacing the backend requires replacing those hooks, not merely changing their database client.
