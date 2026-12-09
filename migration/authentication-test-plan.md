# Authentication acceptance tests (staging)

Status: test specification. Execute only after the auth schema and handlers are implemented in a separate staging app/database.

## Customer OTP

| Test | Expected result |
|---|---|
| Request OTP for valid normalized destination | Generic success; provider delivery attempted |
| Request OTP for malformed destination | 400 validation error; no OTP row |
| Request OTP repeatedly inside cooldown | 429; no additional active code |
| Verify correct code before expiry | One-time success; session issued |
| Verify wrong code | Generic failure; attempt count increments |
| Exceed challenge attempt limit | Challenge locked/invalidated |
| Verify after expiry | Rejected |
| Verify same code twice | First succeeds; replay rejected |
| Request resend | Previous challenge invalidated |
| Verify same challenge concurrently | Exactly one request succeeds |
| Compare response for registered vs unregistered destination | No account-enumeration signal |
| Inspect database/logs | No raw OTP, session token, provider secret |

## Sessions and browser security

- Session token has at least 256 bits of CSPRNG entropy.
- Only token digest is stored in PostgreSQL.
- Cookie has Secure, HttpOnly, SameSite and appropriate Path/expiry attributes.
- Session rotates after authentication and privilege elevation.
- Logout revokes server-side session; replay fails.
- Expired/revoked sessions fail on every protected endpoint.
- Cross-origin untrusted mutation is rejected; CSRF defense is verified.
- No bearer token appears in localStorage, URLs, logs or analytics.

## Administrator and MFA

- Customer cannot call any admin endpoint.
- Customer cannot change their own role or create an admin.
- Admin requires an owner-provisioned account and allow-list membership.
- Invalid TOTP is rejected; TOTP replay is rejected.
- Step-up proof expires quickly, is single-use and is bound to the intended action.
- Sensitive operations reject missing, stale, replayed or wrong-scope step-up proofs.
- Admin revocation invalidates sessions and step-up proofs.
- TOTP secret is encrypted at rest; recovery codes are stored only as hashes.

## Operational gates

- Rate limits are enforced across multiple API instances (not only in process memory) before production.
- OTP delivery failure does not create a usable challenge or leak provider response details.
- Provider timeout/retry behavior does not send duplicate codes unexpectedly.
- Database errors return generic client messages and detailed but redacted server logs.
- Test data is synthetic and isolated from live customer data.
- No production DNS, storefront API configuration or Supabase setting is changed during these tests.


## Additional database-backed MFA and throttling cases

| Test | Expected result |
|---|---|
| Insert second unconsumed OTP for same destination/purpose | Unique constraint rejects it; API must invalidate the prior challenge first |
| OTP attempt count reaches 5 | Further verification is rejected; challenge cannot be used |
| OTP request rate limit across separate API processes | Shared PostgreSQL counter enforces the same limit |
| TOTP seed stored in database | Only authenticated-encrypted ciphertext is present; no plaintext seed |
| Reuse the same TOTP time-step | Rejected by atomic `last_used_step` compare-and-set |
| Revoke active MFA factor | Factor cannot authenticate; associated sessions/step-up proofs are revoked |
| Use step-up proof for a different action scope | Rejected |
| Reuse a consumed step-up proof | Rejected |
| Use expired or revoked step-up proof | Rejected |
| Redeem recovery code twice | First redemption succeeds; second is rejected |


## Unit tests added to the API scaffold

- `auth.test.js`: email validation/normalization and supported Iranian mobile formats.
- `mfa.test.js`: Base32 round-trip, RFC HOTP counter vectors used by the TOTP primitive, AES-256-GCM round-trip/tamper rejection, and provisioning URI parameters.
- `package.json` exposes `npm test` via Node's built-in test runner.

These tests have been authored but **have not been executed** in this environment. Run them in the isolated API workspace after dependencies are installed. Passing unit tests will not replace database-backed integration, concurrency, CSRF, OTP-delivery, or PostgreSQL 13.23 staging tests.


## Administrator MFA and step-up tests

- Administrator login must not use the customer OTP flow or create an admin identity.
- Admin login must fail unless the identity is active, role is `admin`, and the user is in `store_admins`.
- Admin login requires username + password + TOTP, or username + password + one valid recovery code.
- TOTP replay must fail, including concurrent reuse of the same time-step.
- Recovery codes must be one-time, revoked on regeneration, and never returned after issuance.
- TOTP seed must remain encrypted at rest; ciphertext tampering or wrong key must fail closed.
- MFA enrollment start/confirm rate limits must be enforced in PostgreSQL.
- Step-up proof must fail for wrong user, wrong scope, expired, revoked, or already-consumed proof; concurrent consumption must yield exactly one success.
- Initial MFA bootstrap must refuse unknown/non-admin identities and existing active factors.
- Admin session must be rejected immediately after membership removal, role downgrade, account suspension, or session revocation.

The test files cover pure scope/recovery-code helpers, but full database and route integration tests remain outstanding and have not been executed.


## Current administrator login acceptance criteria (December 2026)

- Admin login accepts username + password + one fresh six-digit TOTP, or username + password + one unused recovery code.
- A recovery code is consumed atomically and cannot be replayed.
- Administrator email OTP endpoints are absent; customer OTP request/verify routes remain available and unchanged.
- Wrong password, wrong TOTP, unknown username and used recovery code fail without issuing a session.
