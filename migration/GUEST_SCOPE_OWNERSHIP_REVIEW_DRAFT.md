# Guest checkout scope ownership — Stage 21 review draft

Status: schema + disposable PostgreSQL contract only. No HTTP middleware, cookie issuance endpoint, or production database change is implemented.

## Threat model and invariants

- A guest scope is a server-issued, opaque bearer identity for one anonymous checkout browser context.
- Knowing an Idempotency-Key is never sufficient to read or replay an order.
- A guest order is replayable only when both the key and the active server-resolved guest scope match.
- A guest scope is not a customer account and cannot read customer-owned orders.
- Request-body fields such as `guest_scope_id`, `scope_id`, or a raw guest token are never authoritative.
- Customer-owned and guest-owned orders are mutually exclusive: `customer_id` and `guest_scope_id` cannot both be set.
- Payment remains disabled. This change does not add any payment capability.

## Token issuance and cookie contract

1. Generate 32 cryptographically random bytes using Node.js `crypto.randomBytes(32)` (256 bits of entropy).
2. Encode the raw token as unpadded base64url for transport. Do not derive it from a UUID, timestamp, IP address, or client input.
3. Return it only in the cookie `__Host-mahgold_guest_scope` with `Secure; HttpOnly; SameSite=Lax; Path=/`, no `Domain`, and a fixed Max-Age aligned with the server-side expiry. The `__Host-` prefix requires Secure, Path=/, and no Domain.
4. Never return the raw token in JSON, HTML, URLs, analytics, application logs, exception text, or database columns.
5. On each request, read only the cookie, validate its strict base64url length/format, calculate HMAC-SHA-256 using a server-only secret, and resolve the matching active row. Never accept scope identity from request JSON, query parameters, headers supplied by the browser, or a client-selected UUID.
6. Apply normal CSRF defenses to cookie-authenticated mutations (Origin/Referer validation and the API's CSRF token policy). SameSite is defense-in-depth, not the sole CSRF control.

## Persistence and cryptographic controls

- `mahgold_private.guest_scopes` stores a UUID row ID, a 32-byte HMAC digest, key version, creation/expiry timestamps, revocation timestamp, and last-seen timestamp.
- The raw bearer token is not stored. HMAC is preferred to an unkeyed hash so a database-only disclosure does not permit offline validation of candidate tokens.
- HMAC key material is a high-entropy server-side secret, separate from database credentials and never committed to Git. Keep a key-version-to-secret map for rotation; old keys remain available only until all scopes issued under that version expire or are revoked.
- Use a fixed initial TTL (proposed: 7 days); do not silently extend it on every request. Cookie Max-Age and database expiry must agree.
- Scope validation requires `revoked_at IS NULL AND expires_at > now()`. Revoke by setting `revoked_at`; do not delete as a substitute for revocation.
- Store and compare the digest as BYTEA (32 bytes). Do not log the digest as a bearer credential.

## Order ownership and idempotent replay

- New guest orders store `customer_id = NULL` and the server-resolved `guest_scope_id`.
- Authenticated customer orders store `customer_id` and `guest_scope_id = NULL`.
- A guest replay lookup must include all of: `idempotency_key`, `customer_id IS NULL`, and `guest_scope_id = resolved_scope_id`.
- A key collision belonging to another scope returns a generic not-found/ownership-safe result; it must not return the other order, its fingerprint, or its response.
- The existing global unique index on non-null idempotency keys remains an additional collision guard. A collision across scopes does not transfer ownership and must fail closed.
- The durable response must remain minimal and must not include the raw guest token, session cookie, or unnecessary personal data.
- The order insert, idempotency claim, items, reservation, status event, and response remain one transaction when the actual API is implemented.

## Revocation, expiry, and cleanup

- Revoke a scope on explicit guest-session reset, suspected token compromise, or a security response.
- Expired/revoked scopes cannot create a new order or replay an existing order.
- Do not automatically delete a scope while any order references it. The FK uses RESTRICT intentionally.
- Define scope/order/idempotency retention together in the later retention stage. Cleanup must not delete an idempotency record while its order can still be retried or while order references require the scope.
- Cookie deletion must use the same name, Path, Secure, and SameSite attributes as issuance.

## Schema and CI coverage added in Stage 21

- Add private `guest_scopes` with a unique 32-byte digest, key version, expiry, revocation, and last-seen metadata.
- Add nullable `orders.guest_scope_id` FK and a constraint preventing simultaneous customer and guest ownership.
- Grant the API role only SELECT/INSERT/UPDATE on guest scopes; no direct DELETE.
- Add a two-session PostgreSQL 13.23 regression for: Guest A creates; Guest B cannot replay with A's key; A can replay; invalid token is rejected; expired and revoked scopes are rejected; body-supplied scope spoofing is ignored; raw token is not stored.

## Explicit limitations / remaining implementation work

This test verifies SQL ownership contracts and digest persistence, not a deployed cookie parser, HTTP authorization middleware, CSRF middleware, key management, secure cookie behavior, or end-to-end browser flow. The API scaffold still has business routes returning HTTP 501. Do not call guest checkout implemented until those routes and middleware exist and are tested. Do not deploy or apply this draft to the shared host without explicit owner approval.
