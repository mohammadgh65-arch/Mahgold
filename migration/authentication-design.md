# Independent authentication design

Status: implementation plan for staging. No credentials, users, OTPs, sessions or MFA factors have been created. Not deployed.

## Account model

- Customer identity is an `app_users` row with role fixed to `customer` at registration.
- Admin access requires both an explicit owner-created admin account and an allow-list entry in `store_admins`.
- Public registration cannot create or promote an administrator.
- Do not copy Supabase password hashes, sessions, refresh tokens, MFA factors or auth user IDs. Customer accounts must be re-verified in the independent system.
- The owner must explicitly approve the first administrator bootstrap. The source inventory currently showed zero rows in `store_admins`; verify again before cutover.

## Customer OTP lifecycle

1. Client submits an email address or supported Iranian mobile number to request a code.
2. API normalizes the destination and applies rate limits before generating a cryptographically random numeric OTP.
3. API stores only an HMAC-SHA-256 digest, keyed with a secret held in the hosting environment. Never store or log the raw OTP.
4. OTP row includes destination, purpose, created/expiry timestamps, attempt count, consumed timestamp and request metadata digest.
5. Delivery occurs through the approved provider (Kavenegar for SMS; approved email provider for email). Provider credentials remain environment variables.
6. Verify endpoint compares digests using constant-time comparison, checks expiry, purpose, attempts, destination and single-use state, then consumes the OTP atomically.
7. Only after successful verification may API create/update a customer profile and issue a session.
8. Generic responses avoid revealing whether an email/phone already has an account.

Recommended initial policy (confirm with provider and UX testing before production):
- 6 numeric digits generated with a cryptographically secure RNG.
- 5-minute expiry.
- Maximum 5 verification attempts per challenge.
- 60-second resend cooldown.
- Per-destination and per-IP rate limits, with additional daily caps.
- One active challenge per destination and purpose; resend invalidates the previous challenge.
- OTP is single-use and verification updates must be atomic.

## Session model

- Generate at least 256 bits of random session token material.
- Send token only in a Secure, HttpOnly cookie; store only SHA-256 token digest in `mahgold_private.auth_sessions`.
- Cookie should use SameSite=Lax (or stricter where compatible), Path=/, and an expiry consistent with server-side session expiry.
- Rotate session after login and privilege elevation; revoke on logout, password/identity changes, account suspension, and administrator revocation.
- Check expiry and revocation server-side on every authenticated request.
- Do not put session tokens in localStorage, URLs, analytics, or logs.
- Use CSRF tokens or strict Origin validation for cookie-authenticated mutations.

## Administrator authentication / step-up

- Admin login requires the owner-provisioned admin identity and a verified primary factor.
- Require TOTP MFA for privileged admin access and sensitive operations; use a fresh, short-lived, single-use step-up proof.
- Store TOTP secrets encrypted at rest using an environment-held encryption key. Store recovery codes only as salted hashes; show them once.
- Never reuse Supabase AAL2 flags or old factor records as proof. Enroll a new factor in the independent system.
- Sensitive actions requiring step-up: financial settings, product price/labor/profit changes, manual market quote changes, admin creation/revocation, order status changes, and any archive/delete action.
- Do not bootstrap an admin by hardcoding email, password, OTP or TOTP seed in source code or SQL.

## Endpoint contract (to implement after schema review)

- `POST /api/auth/otp/request`: request challenge; generic success response.
- `POST /api/auth/otp/verify`: consume valid challenge and issue customer session.
- `GET /api/auth/me`: return minimal current account profile.
- `POST /api/auth/logout`: revoke current session and clear cookie.
- Admin login and TOTP enrollment/verification should be separate admin-only flows; do not expose admin registration publicly.
- `POST /api/auth/step-up`: verify TOTP and issue a short-lived proof bound to user + action scope.

All request bodies need strict schemas, size limits and rate limits. Responses must not disclose whether a destination is registered. Never trust a client-supplied user ID or role.

## Migration and rollout

- Do not migrate old Supabase auth credentials, sessions, MFA or OTP state.
- Keep the existing Supabase login flow untouched until the independent auth system passes staging tests.
- Test OTP replay, expiry, attempt lockout, resend invalidation, enumeration, concurrent verification, session rotation/revocation, CSRF, TOTP replay and admin authorization.
- Do not create the initial admin until the owner explicitly approves the identity and bootstrap method.
- No live customer or order data is required for the initial auth test. Use synthetic staging-only accounts.


## Database enforcement additions (draft schema)

The initial PostgreSQL draft now includes:

- `mahgold_private.auth_rate_limits`: distributed rate-limit windows keyed only by keyed digests, not raw IP addresses or destinations.
- `auth_otps`: maximum five attempts, request IP digest, and a partial unique index allowing only one unconsumed challenge per destination/purpose. The API must invalidate an old or expired challenge transactionally before inserting a replacement.
- `admin_mfa_factors`: TOTP ciphertext, key version, confirmation/revocation timestamps, and `last_used_step` for replay prevention. The API must encrypt the seed using authenticated encryption (for example AES-256-GCM) with a key held only in the hosting environment; never store the seed in plaintext.
- `admin_recovery_codes`: unique keyed digests, single-use timestamps, and revocation.
- `admin_step_up`: mandatory `action_scope`, expiry, revocation, and `consumed_at`; proof must be bound to the exact sensitive action and consumed atomically.

No MFA factor, recovery code, user, OTP or session has been created. These are schema definitions only.


## API implementation status (branch-only, staging scaffold)

The independent API now has a customer OTP/session router in `migration/api-v2/auth.js`:

- Email normalization and Iranian mobile normalization.
- Database-backed per-destination and per-IP rate counters using keyed digests.
- A per-destination PostgreSQL advisory transaction lock to serialize concurrent OTP issuance.
- Six-digit cryptographically random OTPs, five-minute expiry, sixty-second resend cooldown, five-attempt ceiling, HMAC-only OTP storage, and single-use consumption.
- Delivery is injected as `sendOtp`; it is deliberately not configured in the app, so the endpoint returns `503 otp_delivery_not_configured` rather than disclosing or returning a code.
- Customer-only identity creation/verification, previous-session revocation, random 256-bit session token, SHA-256 token digest in the database, Secure/HttpOnly/SameSite=Lax cookie, and CSRF digest returned once to the browser.
- `/me` and CSRF-protected logout.

A separate `migration/api-v2/mfa.js` module contains RFC 6238 TOTP generation/verification, Base32 encoding, AES-256-GCM encryption/decryption for TOTP seeds, and otpauth provisioning URI generation. It is not yet wired to HTTP routes. No admin login, factor enrollment, recovery-code redemption, or step-up endpoint is active.

The API requires two different environment-only secrets (`OTP_HMAC_SECRET`, `RATE_HMAC_SECRET`), each at least 32 bytes. TOTP integration will additionally require `MFA_ENCRYPTION_KEY`, Base64-encoded 32-byte key material. No secrets have been generated or stored by this work.


## Administrator MFA and step-up API progress

The staging API now includes `migration/api-v2/admin-auth.js`:

- Admin login uses a unique username, scrypt password verifier and either a fresh TOTP code or a one-time recovery code; it is accepted only for an active `app_users.role='admin'` identity that also exists in `store_admins`.
- Admin session issuance requires the password plus either TOTP or a single-use recovery code. Admin sessions last eight hours and prior sessions are revoked at login.
- TOTP enrollment stores only AES-256-GCM ciphertext. Enrollment confirmation sets `last_used_step` immediately to prevent replay of the enrollment code.
- Ten random recovery codes are shown once and stored only as keyed HMAC digests.
- MFA enrollment and step-up attempts have database-backed rate limits.
- Step-up proofs are random, short-lived (two minutes), bound to one explicit scope, and atomically consumed once. The helper is exported for future business routes, along with reusable admin-session middleware.
- The allowed scopes are explicit: product pricing, market quote writes, financial store settings, order status, admin membership, and order archive.

Initial admin TOTP enrollment is intentionally an owner-operated CLI task (`migration/api-v2/bootstrap-admin-mfa.js`) because there is no public admin bootstrap endpoint. It refuses to proceed unless the admin identity and `store_admins` allow-list entry already exist. Administrator email OTP login is not implemented; customer email OTP remains a separate flow. No administrator account or factor has been created by this implementation.


## Current administrator login decision (December 2026)

The administrator login is username + scrypt-verified password + one fresh six-digit Google Authenticator TOTP. A single-use recovery code may replace the TOTP when the authenticator device is unavailable. The admin email OTP request/verify endpoints are not mounted. Customer email OTP remains exclusively under /api/auth/otp/request and /api/auth/otp/verify; customer authentication is unchanged. Public administrator registration remains disabled.
