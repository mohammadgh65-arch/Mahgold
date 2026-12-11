# Stage 48A — API contract inventory (DRAFT)

**Scope:** source-derived route inventory for the independent Node.js API. This is a review artifact, not a claim that the API is deployed or that every business workflow is production-ready.

**Branch:** `mahgold-independent-backend-migration`  
**Runtime target:** Node.js 22.23.x, PostgreSQL 13.x  
**Payment:** disabled; checkout creates a pending order only.

## Public customer API

| Method | Path | Contract / gate |
|---|---|---|
| POST | `/api/auth/otp/request` | Destination/IP throttles; challenge stores HMAC digest only; delivery requires a configured provider |
| POST | `/api/auth/otp/verify` | Verifies and consumes OTP; rotates sessions; returns Secure/HttpOnly session cookie and CSRF token |
| GET | `/api/auth/me` | Minimal verified customer profile |
| POST | `/api/auth/logout` | Customer session + CSRF |
| GET | `/api/site-content` | Public content projection only |
| GET | `/api/store-settings` | Public settings projection only |
| GET | `/api/categories` | Public active categories |
| GET | `/api/products` | Public active products; validated filters |
| GET | `/api/market-quotes/gold-18k` | Validated quote; missing/stale/invalid quote fails closed |
| GET | `/api/cart` | Verified customer session; owner-scoped snapshot |
| PUT | `/api/cart/:productId` | Customer session + CSRF; UUID and quantity validation |
| DELETE | `/api/cart/:productId` | Customer session + CSRF; owner-scoped mutation |
| GET | `/api/orders` | Verified customer session; owner-scoped order history |
| POST | `/api/checkout` | Customer session + CSRF + UUID `Idempotency-Key`; server-owned cart/prices/stock; pending order only |
| POST | `/api/guest-scope` | Issues a short-lived guest scope cookie; only mounted when `GUEST_SCOPE_HMAC_SECRET` is configured |
| POST | `/api/guest-scope/revoke` | Revokes the guest scope; guest cookie + CSRF; same conditional mount |
| POST | `/api/guest-checkout` | Guest cookie scope + CSRF + UUID idempotency key; strict item allow-list; server calculates all totals; same conditional mount |

## Administrator API

| Method | Path | Contract / gate |
|---|---|---|
| POST | `/api/admin-auth/login/password` | Username/password + TOTP or one-time recovery code; creates admin session |
| POST | `/api/admin-auth/login/request` | Email OTP request; delivery requires configured email provider |
| POST | `/api/admin-auth/login/verify` | Verifies admin email OTP and completes the configured login flow |
| GET | `/api/admin-auth/client-ip-diagnostic` | Admin-only diagnostic; returns resolved client IP metadata, not credentials |
| GET | `/api/admin-auth/me` | Admin session profile |
| POST | `/api/admin-auth/csrf` | Authenticated admin session; issues a fresh CSRF token for same-origin page navigation; no business mutation |
| POST | `/api/admin-auth/logout` | Admin session + CSRF |
| POST | `/api/admin-auth/mfa/enroll/start` | Authenticated admin MFA enrollment |
| POST | `/api/admin-auth/mfa/enroll/confirm` | Confirms MFA; recovery codes are one-time |
| POST | `/api/admin-auth/mfa/step-up` | Fresh TOTP; issues one-time proof bound to a specific action scope |
| GET | `/api/admin/orders` | Admin session; paginated order queue |
| PATCH | `/api/admin/orders/:orderId/status` | Admin session + CSRF + action-scoped MFA; DB state machine enforces transitions |
| POST | `/api/admin/products` | Admin session + CSRF + action-scoped MFA |
| PATCH | `/api/admin/products/:productId` | Admin session + CSRF + action-scoped MFA |
| POST | `/api/admin/categories` | Admin session + CSRF + action-scoped MFA |
| PATCH | `/api/admin/categories/:categoryId` | Admin session + CSRF + action-scoped MFA |
| POST | `/api/admin/inventory/reconcile` | Admin session + CSRF + action-scoped MFA; dry-run/apply and audit |
| POST | `/api/admin/inventory/adjust` | Admin session + CSRF + one-use `inventory.adjust` MFA proof; atomic stock update and private before/after ledger |
| GET | `/api/admin/inventory/adjustments` | Admin session + CSRF; read-only paginated history, optional product filter; private ledger access through SECURITY DEFINER function |
| GET | `/api/admin/inventory/adjustments` | Admin session + CSRF; read-only paginated history, optional product filter; private ledger access through SECURITY DEFINER function |
| POST | `/api/admin/market-quotes/gold-18k/manual` | Admin session + CSRF + fresh scoped MFA; audited manual quote |
| POST | `/api/admin/market-quotes/gold-18k/provider-handoff` | Admin session + CSRF + fresh scoped MFA; one-use handoff authorization |
| PATCH | `/api/admin/site-content` | Admin session + CSRF + `store_content.write` proof |
| PATCH | `/api/admin/store-settings` | Admin session + CSRF + `store_settings.public` proof; public name only |
| POST | `/api/admin/media` | Admin session + CSRF + `media.upload` proof; multipart stream, one file, image re-encode |
| GET | `/api/admin/media` | Admin session; cursor-paginated inventory |
| GET | `/api/admin/media/:key` | Admin session; metadata for generated WebP key |
| DELETE | `/api/admin/media/:key` | Admin session + CSRF + `media.delete` proof; tombstone first, private unlink second |

**Conditional media routes:** upload requires a configured private storage directory; media inventory, metadata and deletion are mounted only when `MAHGOLD_MEDIA_STORAGE_DIR` is configured. Public `/media/:key` reads additionally require `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1`. The admin gallery HTML routes are conditional on the same storage directory.

## Internal / operational API

| Method | Path | Contract / gate |
|---|---|---|
| GET | `/api/health` | Liveness only; does not imply database readiness |
| GET | `/api/ready` | Readiness; confirms database connectivity without exposing connection details |
| POST | `/internal/market-quotes/gold-18k/sync` | Server-side Talasanj adapter; separate `TALASANJ_SYNC_SECRET`; persistence path remains governed by Stage 42 parity gate |
| POST | `/internal/market-quotes/gold-18k/sync` | Server-side Talasanj adapter; separate `TALASANJ_SYNC_SECRET`; mounted by the app but fails closed unless provider client and secret are configured |
| Worker | `npm run worker:reservations` | Bounded reservation-expiry batches; invoked by an externally configured scheduler, not a public HTTP route |

## Cross-cutting request rules

- JSON request bodies are strict and globally limited to 48 KiB. Multipart media upload has its own streaming 8 MiB file limit.
- Customer and administrator state-changing routes require CSRF validation. Sensitive administrator mutations additionally require a fresh, one-use MFA proof scoped to the action.
- Client-supplied owner IDs, prices, totals, order statuses, stock values and payment state are not trusted inputs.
- Checkout uses a UUID idempotency key. A durable replay returns HTTP 200; a newly created order returns HTTP 201; a conflicting payload returns HTTP 409.
- Expected checkout business failures map to stable non-sensitive responses: empty cart / unavailable product / insufficient stock / amount overflow / idempotency conflict are conflict responses; unverified auto-pricing parity returns HTTP 503.
- Payment remains disabled. No route or administrator action in this contract authorizes a client or admin to mark an order as paid.
- Unknown API routes return `501 route_not_implemented` from the final `/api` fallback; unexpected server failures return a generic 500 response. Internal exception text is not returned to clients.

## Verification status and limitations

- The route names above were cross-checked against the current router source and the app mount points on the development branch.
- Customer checkout and guest checkout have HTTP tests for strict input allow-lists, CSRF, idempotency replay, ownership scope and fail-closed price parity.
- PostgreSQL 13 CI covers atomic checkout, inventory reservation, idempotency, ownership isolation, reservation lifecycle, order-state privileges and payment-state restrictions.
- Stage 47's additional checkout error-contract regression is in `migration/api-v2/customer-business.test.js`.
- This inventory is not yet a generated OpenAPI 3.1 schema and does not establish frontend compatibility, browser rendering, staging deployment, provider delivery or host filesystem compatibility. Guest-scope routes are absent unless `GUEST_SCOPE_HMAC_SECRET` is set; media administration and gallery routes are absent unless `MAHGOLD_MEDIA_STORAGE_DIR` is set. The Talasanj sync route is mounted at the application root under `/internal/...`, not under `/api`.
- Do not use this draft to switch the published storefront or route production traffic.
