# Mahgold independent API scaffold

**Status: staging scaffold only. Not deployed. Not connected to the live storefront.**

## Included
- Express API process
- PostgreSQL client pool using `pg`, pool maximum 10
- Liveness endpoint: `GET /api/health`
- Database readiness endpoint: `GET /api/ready`
- Exact-origin CORS allow-list (no wildcard)
- Basic security headers, JSON body limit and request rate limit
- Graceful shutdown

## Environment variables
Set these through cPanel's Node.js App environment-variable interface. Never commit secrets.

- `DATABASE_URL`: connection string for the new staging database and least-privilege API role
- `PORT`: supplied by cPanel/Passenger; do not hardcode in production
- `NODE_ENV=production`
- `ALLOWED_ORIGINS`: comma-separated exact origins only, for example `https://mah-gold.ir,https://admin.mah-gold.ir` only if both are confirmed
- `TRUST_PROXY=1`: enable only if the hosting provider confirms the app is behind its trusted reverse proxy
- `OTP_HMAC_SECRET`: independently generated random secret of at least 32 bytes; never commit it
- `RATE_HMAC_SECRET`: a different independently generated random secret of at least 32 bytes; never commit it
- `MFA_ENCRYPTION_KEY`: Base64 encoding of exactly 32 random bytes; required when admin TOTP enrollment/verification is integrated

Generate each secret locally with a cryptographically secure generator (for example `openssl rand -hex 32`) and enter it only in the staging app's environment settings. Do not send either value in chat or store it in GitHub.

## Database connection
The host support team confirmed PostgreSQL is local-only and reachable from Node on localhost. This scaffold uses `ssl: false` for that local connection only. Do not reuse this setting for a remote database. If local TLS is required by the host, configure the correct CA and certificate verification.

## Install and test (staging only)
1. Use a separate staging Node app directory and a newly created empty staging database.
2. Upload this directory as a separate application; do not replace the existing `mahgold-api`.
3. Install dependencies through cPanel's Node.js App interface / supported npm command.
4. Set environment variables. Do not paste credentials into chat or GitHub.
5. Run `npm test` in the API directory; then start the app and check `/api/health`, followed by `/api/ready`.
6. Confirm the API database role cannot perform DDL, DELETE, TRUNCATE, or set paid order status.

## Authentication routes currently in the staging scaffold
- `POST /api/auth/otp/request`: validates email or Iranian mobile destination, applies database-backed destination/IP throttles, stores only an HMAC digest, and calls an injected delivery adapter.
- `POST /api/auth/otp/verify`: verifies and consumes a challenge transactionally, creates/updates a customer-only identity, rotates prior sessions, and issues a Secure/HttpOnly session cookie plus a CSRF token.
- `GET /api/auth/me`: returns the minimal authenticated customer profile.
- `POST /api/auth/logout`: requires the session cookie and matching `X-CSRF-Token`, then revokes the session.

OTP delivery is intentionally unavailable: `sendOtp` is not wired until an approved provider adapter and credentials are configured. The request endpoint returns `503 otp_delivery_not_configured` and never returns an OTP. Admin login, TOTP enrollment/verification routes, recovery-code redemption, and scoped step-up endpoints are not implemented yet. The separate `mfa.js` module now contains RFC 6238 TOTP primitives, Base32 handling, AES-256-GCM secret encryption/decryption, and provisioning-URI generation; these helpers are not yet exposed as HTTP endpoints. Public auth never creates or promotes an administrator.

## Remaining work
Admin authentication/MFA, provider delivery adapter, product/catalog endpoints, cart, order transactions, inventory reservation, price calculation, market quote synchronization, media storage and backups.

All business endpoints return HTTP 501 intentionally. Do not point the live storefront at this scaffold.
