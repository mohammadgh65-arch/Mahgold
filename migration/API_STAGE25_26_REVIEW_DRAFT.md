# Stages 25–26 — customer session ownership and first API routes

Status: session boundary extracted/tested; read-only catalog and quote routes implemented. Checkout and all business writes remain unavailable.

## Stage 25 — customer identity from verified session

The existing OTP auth router already validated opaque session cookies for `/me` and `/logout`, but its session middleware was nested inside the router and could not be reused by order/cart handlers. It has been extracted as `createCustomerSessionMiddleware(pool)`.

Contract:
- Read only the `mahgold_session` cookie.
- Hash the raw cookie with SHA-256 and query `mahgold_private.auth_sessions`.
- Require `revoked_at IS NULL`, `expires_at > now()`, and `app_users.is_active = true`.
- Populate `req.auth` from the database row; never trust `customer_id`, `user_id`, or role values from request body/query.
- Return a generic 401 and clear the cookie when a presented session is not valid.
- Pass database failures to the centralized error handler.

Unit tests cover valid server-derived identity, a forged body customer ID, missing cookie, malformed/oversized cookie, and an expired/revoked/inactive lookup result. These are middleware unit tests with a mocked pool; they are not end-to-end auth-provider or real database session integration tests.

The middleware is not yet attached to order/cart routes because those routes are still intentionally absent.

## Stage 26 — implemented read-only API surface

### GET /api/products

- Reads only active products.
- Optional category and bounded limit are validated.
- SQL uses parameters, not string interpolation.
- Returns storefront fields only; internal pricing inputs such as labor value, seller profit and commission are not exposed.

### GET /api/market-quotes/gold-18k

- Reads the `gold_18k` quote by parameterized symbol.
- Reuses the quote validator for positive price, timestamp window and source/live consistency.
- Returns 503 without the quote price when no valid fresh quote exists.

Both routes are mounted before the 501 fallback. HTTP tests run against an ephemeral local server with a mocked PostgreSQL pool.

## Not implemented / explicit safety boundary

- No order create/replay/history route.
- No cart read/write route.
- No guest-cookie issuance or middleware route.
- No admin product mutation, quote ingestion, or bulk repricing route.
- No inventory reservation or transactional order endpoint.
- No payment route; payment remains disabled.
- Do not point the live storefront at this staging scaffold.

## Acceptance

The unit and HTTP tests must pass in GitHub Actions. PostgreSQL schema/privilege and prior transactional regressions continue to run on disposable PostgreSQL 13.23. A green run proves only the covered staging contracts, not production readiness.
