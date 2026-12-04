# Stage 52 — Independent API security verification (source review)

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Scope: source and test inventory only. No live endpoint was probed, no secret was accessed, no SQL migration was executed, and no production or customer data was changed.

## Reviewed components

- `migration/api-v2/app.js`
- `migration/api-v2/auth.js` and `auth-session.test.js`
- `migration/api-v2/admin-auth.js` and `admin-auth.test.js`
- `migration/api-v2/mfa.js` and `mfa.test.js`
- `migration/api-v2/admin-business.js`
- `migration/api-v2/cors-policy.js` and `cors-policy.test.js`
- `migration/api-v2/client-ip.js` and `client-ip.test.js`
- `migration/api-v2/media-router.js`, `media-admin-router.js`, and `media-read-router.js`
- `migration/api-v2/privileges.test.js`
- `migration/003_runtime_privileges_pg13_DRAFT.sql`

## Controls found in source

### HTTP and process boundary

- Express disables `x-powered-by`, enables Helmet, limits JSON request bodies to 48 KiB, and applies a general API rate limit.
- CORS uses an exact origin allow-list. Unlisted browser origins are rejected; there is no wildcard origin. Credentials are enabled only for an explicitly allowed origin.
- `trust proxy` is disabled unless explicitly enabled by environment configuration. Client-IP rate-limit logic ignores `X-Forwarded-For` and Express-derived `req.ip`; the Passenger address header is accepted only with its separate explicit opt-in.
- Health and readiness responses do not disclose database host, credentials, schema names, SQL, or driver details.

### Customer authentication and sessions

- Customer identity is resolved from a server-issued opaque session cookie, not from client-supplied user/customer IDs.
- Session tokens are stored as digests; session lookup checks revocation, expiry, and active user status.
- Session cookies are HttpOnly, Secure, SameSite=Lax, and path-scoped.
- OTP values are HMAC-digested, short-lived, attempt-limited, destination/IP rate-limited, and consumed after verification or failure conditions.
- Customer CSRF validation compares an HMAC digest using a timing-safe comparison.

### Administrator authentication and MFA

- Admin login checks an active admin identity and password, then requires a valid TOTP factor.
- MFA secrets are encrypted using AES-256-GCM with a separately configured 32-byte key.
- Admin sessions are opaque, stored as digests, and revoked on new login/logout paths.
- Sensitive admin mutation routes require authenticated admin session, CSRF, and scoped step-up proof through `X-Admin-Step-Up`.
- MFA verification includes replay-step tracking and rate-limit controls in the implementation.

### Database privilege boundary

- The runtime privilege draft requires a non-login owner role and a separate login runtime role, both without superuser/createdb/createrole/replication privileges.
- It rejects unintended role memberships and runtime CREATE privileges on application schemas.
- The draft restricts customer identity writes so the API cannot assign or update `app_users.role`.
- It withholds order/order-item/inventory DML grants from the runtime role in the reviewed privilege test assertions.
- Private schema access and execution of sensitive trigger functions are explicitly revoked from PUBLIC/runtime where specified.
- The migration is explicitly marked REVIEW ONLY and NOT EXECUTED.

### Media and payment safety

- Media upload/read/admin routes apply the previously reviewed private-storage, metadata, CSRF, and MFA/step-up boundaries.
- Public media reads are disabled unless the private storage directory is configured and `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1`.
- Payment is not activated by the reviewed API scaffold; the existing database payment-disabled guard and workflow checks remain separate evidence and have not been re-run as part of this source review.

## Test coverage inventory observed

Existing tests include:
- customer session identity, missing/expired/revoked session and malformed cookie cases;
- CORS exact-origin, preflight, and same-origin behavior;
- client-IP spoofing resistance, Passenger header opt-in, IPv4/IPv6 normalization and /56 grouping;
- static privilege assertions and PostgreSQL privilege-catalog regression SQL;
- admin authentication/MFA helper tests;
- admin route, browser E2E, media route, and order workflow tests elsewhere in the package.

This review did not execute a new test suite. Test-file presence and assertions are not a substitute for a fresh green run against the current commit.

## Findings and unresolved verification gates

1. **Configuration correctness is unverified.** Production-like staging must prove all independent secrets are present, unique, sufficiently random, and not reused across OTP, rate-limit, recovery, guest-scope, sync, and MFA encryption purposes. Never place values in source, logs, or chat.
2. **Origin/cookie deployment behavior is unverified.** Confirm the exact Stage origin, HTTPS termination, Secure cookie round-trip, and CORS behavior using a separate Stage host. Do not add the live store origin by assumption.
3. **Proxy identity remains a host gate.** Do not enable Passenger IP-header trust until the hosting provider confirms the header is set by the trusted Passenger boundary and cannot be supplied by an external client.
4. **Database grants remain a draft.** The privilege SQL must be reviewed and applied only to a newly provisioned, isolated Stage database after ownership/role preflight. It has not been run here.
5. **No live security assessment was performed.** No external penetration test, dependency vulnerability scan, TLS configuration test, host hardening review, or production endpoint probe is claimed.
6. **Rate-limit behavior depends on database availability and schema.** Validate limits under concurrency and confirm the private rate-limit tables/functions and indexes on the isolated Stage schema.
7. **Operational secret rotation/recovery is not proven.** Document a safe rotation and recovery procedure for MFA encryption and HMAC secrets before any real admin enrollment or customer traffic.
8. **Payment-disabled state requires an isolated integration test.** Retain fail-closed behavior; do not enable payment or claim gateway readiness.

## Stage 52 disposition

**Source-side security controls and existing test coverage have been inventoried. Stage/host/database verification is still open.** No security certification or production-readiness claim is made.

Next safe step: run the existing Node test suite and PostgreSQL 13 integration checks on the development branch/ephemeral CI only, record the exact run evidence, and resolve any failures before progressing. Host-origin, secret, proxy, TLS, and runtime-role checks remain gated on authorized isolated Stage access.
