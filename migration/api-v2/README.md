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

## Database connection
The host support team confirmed PostgreSQL is local-only and reachable from Node on localhost. This scaffold uses `ssl: false` for that local connection only. Do not reuse this setting for a remote database. If local TLS is required by the host, configure the correct CA and certificate verification.

## Install and test (staging only)
1. Use a separate staging Node app directory and a newly created empty staging database.
2. Upload this directory as a separate application; do not replace the existing `mahgold-api`.
3. Install dependencies through cPanel's Node.js App interface / supported npm command.
4. Set environment variables. Do not paste credentials into chat or GitHub.
5. Start the app and check `/api/health`, then `/api/ready`.
6. Confirm the API database role cannot perform DDL, DELETE, TRUNCATE, or set paid order status.

## Not implemented yet
Authentication/OTP, sessions, MFA, customer/admin authorization, product/catalog endpoints, cart, order transactions, inventory reservation, price calculation, market quote synchronization, media storage and backups.

All business endpoints return HTTP 501 intentionally. Do not point the live storefront at this scaffold.
