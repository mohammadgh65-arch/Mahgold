# Mahgold independent API scaffold

**Status: staging scaffold only. Not deployed. Not connected to the live storefront.**

## Included
- Express API process
- Read-only catalog endpoint: `GET /api/products` (active products only; category/limit filters are parameterized)
- Read-only validated quote endpoint: `GET /api/market-quotes/gold-18k` (fails closed for missing/stale/invalid quotes)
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
- `MFA_ENCRYPTION_KEY`: Base64 encoding of exactly 32 random bytes; required by the admin MFA module
- `RECOVERY_HMAC_SECRET`: a fourth independent random secret of at least 32 bytes for recovery-code digests
- `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`: optional server-only SMTP credentials; never commit them
- `SMTP_PORT=465` and `SMTP_SECURE=true`: required implicit-TLS SMTP mode when SMTP is configured
- `RESEND_API_KEY`: optional server-only Resend API key; used only when SMTP is not fully configured
- `MAHGOLD_EMAIL_FROM`: verified sender address required with either provider; use a bare address such as `noreply@mah-gold.ir` for SMTP (Resend also accepts a display-name form)
- `MAHGOLD_MEDIA_STORAGE_DIR`: absolute private media directory outside the published web root
- `MAHGOLD_WEB_ROOT`: absolute path to the Stage web root; required for media uploads
- `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED`: keep unset/`0` until the Stage upload and read flow has been verified; `1` enables public delivery of sanitized WebP objects
- `TALASANJ_KEY`: optional server-only Talasanj API key; never expose it to browser code or commit it
- `TALASANJ_SYNC_SECRET`: independent random secret of at least 32 bytes for trusted cron/scheduler calls to the quote sync endpoint; never reuse TALASANJ_KEY or commit it

Generate the HMAC secrets locally with a cryptographically secure generator (for example `openssl rand -hex 32`). Generate the MFA key as Base64 of 32 random bytes (for example `openssl rand -base64 32`). Enter values only in staging environment settings. Never send secrets in chat or store them in GitHub.

## Database connection
The host support team confirmed PostgreSQL is local-only and reachable from Node on localhost. This scaffold uses `ssl: false` for that local connection only. Do not reuse this setting for a remote database. If local TLS is required by the host, configure the correct CA and certificate verification.

## Dependency reproducibility

- The API package commits `package-lock.json` (npm lockfileVersion 3). Install dependencies with `npm ci --no-audit --no-fund`; do not use `npm install` for host deployment because it can change the resolved dependency tree.
- The lockfile was generated in GitHub Actions with Node.js 22.23.0. CI validates the lockfile installation; cPanel's native Sharp runtime still requires a separate Stage image-processing smoke test.

## Stage deployment manifest (no upload)

Run `npm run stage:manifest` from this directory to emit a deterministic JSON inventory of the application runtime closure, its directly served admin UI assets, `package.json`, and `package-lock.json`. Each included file is listed with byte size and SHA-256. The generator verifies the Node engine and lockfile metadata, follows local CommonJS runtime dependencies from `app.js`, rejects traversal and symlinks, and excludes tests, fixtures, bootstrap utilities not loaded by the app, backups, uploads, environment files, and logs.

The output is a verification manifest, **not an archive**. It does not install dependencies, copy files, upload to cPanel, or create a live application. The deployment operator must use the exact listed files and verify their hashes after transfer. Do not upload this manifest or package into the published storefront web root.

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

Customer email OTP uses the authenticated SMTP adapter when `SMTP_HOST`, `SMTP_USER`, `SMTP_PASSWORD`, `MAHGOLD_EMAIL_FROM`, `SMTP_PORT=465` and `SMTP_SECURE=true` are configured. If SMTP is not fully configured, the server may use the Resend adapter when `RESEND_API_KEY` and `MAHGOLD_EMAIL_FROM` are present. Both adapters fail closed on provider errors and do not log OTPs or credentials. SMS remains disabled. A verified sender and valid provider credentials are prerequisites; CI uses mocks and does not send live email.

### Administrator authentication (Stage-only password + MFA login)

**Current authorization policy (2026-12-13):** TOTP or a one-time recovery code is verified only during login. The resulting one-hour administrator session authorizes all existing admin modules through session validation and CSRF. Per-operation MFA step-up routes, proofs and scopes are intentionally removed. This decision supersedes older stage-history descriptions below; customer email OTP is unchanged.

- `POST /api/admin-auth/login/password`: verifies a normalized username, scrypt password verifier and either a fresh, single-use TOTP code or a one-time recovery code; creates a one-hour Secure/HttpOnly admin session and revokes older sessions. Administrator email OTP endpoints are not mounted.
- `GET /api/admin-auth/me` and `POST /api/admin-auth/logout`: admin session inspection and CSRF-protected session revocation.
- `POST /api/admin-auth/mfa/enroll/start` and `/confirm`: authenticated enrollment, encrypted TOTP seed, confirmation and ten one-time recovery codes.
- Per-operation MFA step-up is not mounted; all existing admin modules use the authenticated administrator session and CSRF protection.
- Password verifiers use Node.js scrypt; failed attempts are bounded and temporarily lock the credential. Passwords and TOTP seeds are never stored in plaintext.
- Admin login UI for catalog, orders, site content and media gallery uses the same username/password/TOTP-or-recovery-code route. Customer OTP login remains separate.

The first Stage administrator is provisioned only through owner-operated one-time scripts; there is no public admin registration:
1. `npm run bootstrap:admin-identity` creates the first admin identity and allow-list entry in an empty `*_stage` database. It refuses to promote an existing customer or add a second admin.
2. `npm run bootstrap:admin-mfa` enrolls Google Authenticator and issues recovery codes. It refuses non-Stage databases and refuses to replace an active/recent factor.
3. `npm run bootstrap:admin-password` creates the username/password verifier after confirmed MFA. It requires a privileged owner connection and refuses non-Stage databases or existing credentials.

The cPanel Stage database uses the actual roles `mahgoldi_mahgold_stage` (NOLOGIN owner) and `mahgoldi_mahgold_api` (LOGIN runtime). The identity and password bootstrap utilities require `ADMIN_BOOTSTRAP_DATABASE_URL` for a connection as `mahgoldi` (or another explicitly authorized owner member) that can `SET ROLE mahgoldi_mahgold_stage`; they verify this exact owner role before writing. Identity bootstrap also requires `ADMIN_BOOTSTRAP_EMAIL` and `ADMIN_BOOTSTRAP_FULL_NAME`; password bootstrap requires `ADMIN_BOOTSTRAP_EMAIL`, `ADMIN_BOOTSTRAP_USERNAME` and `ADMIN_BOOTSTRAP_PASSWORD`. MFA bootstrap uses the Stage runtime `DATABASE_URL`, `ADMIN_EMAIL`, `MFA_ENCRYPTION_KEY` and `RECOVERY_HMAC_SECRET`. Never place these values in Git or send them in chat. Run these utilities only against the isolated Stage database.

## Stage 43 — Talasanj provider adapter (validated, persistence intentionally gated)

- `talasanj.js` calls the documented `GET https://talasanj.info/api/v1/prices` endpoint with a server-only `Authorization: Bearer` key and Mahgold client-identification headers.
- It extracts `prices.gram18.price`, requires `unit=toman`, validates integer price/timestamp and applies the existing five-minute freshness/one-minute future tolerance.
- Authentication failures, malformed responses, stale quotes, timeout and network failures are normalized without returning credentials or provider response bodies.
- Configure `TALASANJ_KEY` only in the staging/host environment. The provider adapter is not yet wired to quote persistence or bulk repricing: Stage 42 numeric/rounding certification must pass first.
- The provider's free tier requires a visible, same-page attribution link reading `قیمت‌ها از طلاسنج` to `https://talasanj.info`. Keep that attribution visible wherever its live price is displayed.

## Stage 43A — Talasanj quote persistence (repricing remains disabled)

- `POST /internal/market-quotes/gold-18k/sync` fetches the validated provider quote server-side and persists it through `mahgold_private.ingest_talasanj_gold18_quote`.
- Requires `TALASANJ_KEY` and an independent `TALASANJ_SYNC_SECRET` (at least 32 bytes). The sync secret is supplied only as a Bearer token to a trusted scheduler; it is never sent to browser code.
- The database function atomically upserts the current `gold_18k` quote, appends a private history row, and marks provider status connected. It rejects stale/future, out-of-order and over-precision values.
- The API role receives function execution only; it has no direct quote DML or quote-history access.
- This step deliberately does **not** reprice products. Quote-triggered price updates and cron scheduling remain gated by Stage 42 exact source NUMERIC/rounding parity and separate concurrency/rollback tests.
- CI tests cover authentication, fail-closed configuration, provider validation, atomic persistence, history, monotonic timestamp and privilege boundaries. No real Talasanj request is made by CI.

## Stage 43B — Talasanj provider health observability (draft; not deployed)

- The internal quote-sync handler records attempt start, validated provider response, completed database ingestion, and sanitized failures in `mahgold_private.provider_health_state`.
- Health writes use separate, best-effort SQL statements and never share the atomic quote-ingestion transaction. A health persistence failure cannot turn a committed quote ingestion into a failed sync response.
- Attempt-ID conditional updates prevent an older overlapping sync from overwriting the state of a newer attempt.
- `GET /api/admin/market-quotes/provider-health` is an administrator-session and CSRF-protected read-only endpoint. It does not call Talasanj or trigger a sync.
- The API derives `unknown`, `healthy`, `degraded`, or `unhealthy` from the last complete sync, the most recent error, and a 300-second freshness limit. Exactly 300 seconds remains fresh.
- Legacy `store_settings.price_provider_status` remains unchanged and is not treated as live health.
- Migration `048_talasanj_provider_health_state_pg13_DRAFT.sql` and its PostgreSQL privilege tests are draft-only. No Stage/Production migration, provider request, scheduler, pricing-gate change, or admin UI work is authorized by this code.

## Stage 42A — administrator jewelry categories

- `POST /api/admin/categories` and `PATCH /api/admin/categories/:categoryId` create/update the allow-listed decorative-jewelry categories.
- Both routes require an authenticated admin session and CSRF token; no per-operation MFA prompt is used.
- Category writes use the SECURITY DEFINER function `mahgold_private.admin_save_category`; the API role has no direct category DML.
- Categories are deactivated with `is_active=false`; there is no hard-delete endpoint. Renaming is rejected while products still reference the old category name.
- Category slugs are unique. Names outside the decorative-jewelry allow-list, unknown payload fields, invalid slugs and invalid sort orders are rejected.
- Private before/after audit snapshots are retained in `mahgold_private.category_admin_audit`.

## Stage 40-41 administrator business routes

- `POST /api/admin/inventory/reconcile`: administrator-only reconciliation report and controlled repair. Requires a valid admin session and CSRF token for both dry-run and apply. Batch size is restricted to 1..500. The database worker remains the sole mechanism for eligible reservation release/stock restoration; ambiguous historical stock differences remain manual-review items.
- `POST /api/admin/products` and `PATCH /api/admin/products/:productId`: audited create/update for decorative jewelry products. Both require admin session and CSRF. Database mutation occurs only through the SECURITY DEFINER function; runtime role has no direct product DML.
- Product writes reject non-jewelry categories, unknown fields, unsafe numeric values, invalid attributes/image URL shapes, and `pricing_mode != manual`. Automatic pricing remains disabled for writes until the source numeric/rounding contract is fully certified. Deactivation is represented by `is_active=false`; there is no hard-delete endpoint.
- Private product audit records capture before/after snapshots. Runtime role has no direct access to the audit table.

The Stage 40 and Stage 41 PostgreSQL 13.23 integration tests are part of the migration workflow. A green run validates only the disposable CI database, not the shared hosting account or production deployment.

## Current route coverage (source inspection, 2026-12-03)

The older "Remaining work" note below previously overstated the missing API surface. The following routes are present in the current source tree; their presence does not mean they have been deployed or verified on Bia2Host.

### Public catalog and content
- `GET /api/site-content`
- `GET /api/store-settings` (limited public projection only)
- `GET /api/categories`
- `GET /api/products`
- `GET /api/market-quotes/gold-18k` (fails closed for missing/stale/invalid quotes)

### Customer and guest
- `POST /api/auth/otp/request`, `POST /api/auth/otp/verify`, `GET /api/auth/me`, `POST /api/auth/logout`
- `GET /api/cart`, `PUT /api/cart/:productId`, `DELETE /api/cart/:productId`
- `GET /api/orders`, `POST /api/checkout` (server-side transaction and idempotency; payment remains disabled)
- Optional guest scope: `POST /api/guest-scope`, `POST /api/guest-scope/revoke`, `POST /api/guest-checkout`; mounted only when `GUEST_SCOPE_HMAC_SECRET` is configured

### Administrator
- Admin username/password + TOTP or recovery-code login, logout, MFA enrollment and shared one-hour session under `/api/admin-auth`
- `PATCH /api/admin/site-content`
- `GET /api/admin/orders` (admin session + CSRF; status filter, bounded page size, opaque keyset cursor, order line items)
- `PATCH /api/admin/orders/:orderId/status` (admin session + CSRF; no per-operation MFA prompt)
- Independent order queue UI: `/admin/orders` (username/password + TOTP or recovery-code login, order details, status transitions, cursor pagination). This page is staging-only and does not alter the published storefront.
- `POST /api/admin/products`, `PATCH /api/admin/products/:productId`
- `POST /api/admin/categories`, `PATCH /api/admin/categories/:categoryId`
- `POST /api/admin/inventory/reconcile`
- `PATCH /api/admin/store-settings`
- `POST /api/admin/media`; gallery list/detail/delete routes are mounted only when private media storage is configured

### Internal / operational
- `POST /internal/market-quotes/gold-18k/sync` (server-side Talasanj credentials and separate sync secret)
- `GET /api/health`, `GET /api/ready`
- Reservation expiry worker is a separate one-shot process and still requires an externally configured, monitored cron schedule.

The final catch-all `501 route_not_implemented` is a deliberate response for routes that are not mounted; it does not mean that all business routes are absent. The administrator order-list/read projection is mounted at `GET /api/admin/orders` and covered by `admin-business.order-list.test.js`; the independent `/admin/orders` UI uses that paginated queue. These routes are source/CI evidence only and have not been deployed to the hosting account.

## Remaining work (reconciled against current source)

1. Deploy and verify the independent Preview host before any cPanel-specific checks; then run the Chromium browser suite against that isolated Preview and confirm the order-list/read projection and MFA-protected status UI against the actual Stage API.
2. Finish legacy storefront integration for independent catalog, cart, customer auth, checkout-disabled behavior and content contract while preserving the approved design. The legacy 6 MB `index.html` still consumes Supabase and has not been rewritten.
3. Reconcile the deployed Bia2Host v1.5.0 app and its environment with this v2 source. The deployed v1 source may not exist in GitHub.
4. Verify Node runtime, dependency installation and Sharp/libvips compatibility on Bia2Host; configure isolated private media paths only after staging isolation.
5. Provision staging-only environment secrets securely. Never commit or request them in chat.
6. Apply migrations only to a confirmed isolated staging DB; validate schema/data compatibility with the actual PostgreSQL version. Migrate only approved non-order data and required media.
7. Verify independent auth/MFA, catalog, site content, media, reservation worker/cron, backups and restore on staging.
8. Execute deployment on Bia2Host only through authorized access. Current connected tools do not provide cPanel/File Manager access.
9. Keep production cutover blocked until all gates in `migration/README.md` pass and the owner explicitly approves.

Do not point the live storefront at this scaffold. CI and source-level route coverage are not deployment evidence.


## Isolated automatic jewelry pricing module (not wired to HTTP routes)

- `pricing.js` implements the source-observed jewelry-only automatic pricing formula as a pure function.
- It rejects non-jewelry categories, invalid weight/karat/labor/profit/commission inputs, stale quotes (older than five minutes), quotes more than one minute in the future, and inconsistent manual/live source flags.
- It returns a whole-Toman rounded final price plus source-named financial snapshot fields.
- `pricing.test.js` covers the formula, labor modes, quote freshness/source checks, jewelry-only restriction, and invalid inputs.
- `money.js` and `money.test.js` provide exact BigInt-based Toman addition and unit-price × quantity multiplication with PostgreSQL BIGINT overflow checks and JavaScript safe-integer conversion guards.
- The module is deliberately not mounted in `app.js` and cannot write to PostgreSQL. Before wiring it to product/quote routes, confirm rounding and numeric precision against the exact source trigger implementation, add transaction/concurrency tests, and require admin step-up for pricing configuration changes.
- The isolated GitHub Actions run #71 completed successfully: 54/54 Node.js tests passed, and the PostgreSQL 13.23 schema, pricing, numeric-capacity, order-arithmetic, privilege and migration re-run checks passed. This CI result applies only to the disposable test database, not to the source production database.

### Fail-closed pricing safeguards (source parity pending)

The pure calculator now requires `pricing_mode === 'auto'`. It also rejects non-zero `markup_percent` and any `vat_percent` other than the current 10% baseline, because the source trigger semantics for those schema fields have not yet been recovered. This is intentionally conservative: it prevents manual products or products with non-default pricing settings from being silently repriced under an incomplete formula.

These guards are not proof of source-trigger parity. Quote synchronization and all database writes remain unimplemented. The expanded Node tests have not yet been run after this change; GitHub Actions status must be checked separately.


## Stage 25 — verified customer session boundary

- `createCustomerSessionMiddleware(pool)` is exported from `auth.js` for reuse by future customer business routes.
- It resolves the user exclusively from the opaque `mahgold_session` cookie digest and requires an unrevoked, unexpired session plus an active account.
- Request-body `customer_id` / `user_id` values are never used as identity.
- Unit tests cover valid session resolution, missing/invalid/oversized cookies, expired/revoked/inactive lookup rejection, and cookie clearing for invalid stored sessions.
- This middleware is not yet attached to order/cart routes because those routes are not implemented.

## Stage 26 — first real read-only API routes

- `GET /api/products`: returns active catalog fields only, with bounded limit and optional category filters using parameterized SQL. Internal labor/profit/commission configuration is not exposed.
- `GET /api/market-quotes/gold-18k`: returns only a quote passing the existing source/live/freshness validator; otherwise responds 503 without returning a stale price.
- Routes are mounted in `app.js` before the intentional 501 fallback.
- Tests use an ephemeral HTTP server and mock PostgreSQL pool; CI PostgreSQL suite separately verifies schema and query contracts.
- These endpoints are read-only and do not implement order, inventory, pricing-write, or payment behavior.


## Stage 27 — bounded transaction retry utility

- `transaction.js` exports `withTransaction(pool, work, options)`.
- Retries only PostgreSQL deadlock (`40P01`) and serialization failure (`40001`) SQLSTATEs.
- Uses a maximum of three attempts by default, capped exponential delay with jitter, and releases every client.
- Rolls back failed attempts; does not retry ordinary constraint/validation errors.
- The callback must be replay-safe. External effects (email, SMS, payment, carrier calls) must happen after commit or through a separately designed outbox.
- This utility is not yet wired into checkout because the order API is still unimplemented.

## Stages 28–31 — transaction, retention, privilege, and CI gates

- Stage 28 revalidates the existing PostgreSQL two-session multi-product lock-order test, atomic order snapshot/rollback test, and idempotent checkout test. These are database contract tests, not a deployed checkout handler.
- Stage 29 intentionally defines no automatic idempotency TTL. The unique key, fingerprint and stored response remain on the order record; archive/delete are soft markers. A purge policy needs explicit business/privacy approval and must preserve retry/replay guarantees.
- Stage 30 extends PostgreSQL privilege assertions to verify all application tables and trigger functions are owned by `mahgold_owner`, a NOLOGIN role. Runtime role remains unable to read/write orders, cart or inventory.
- Stage 31 executes the schema, security, grants and regression suites on a disposable PostgreSQL 13.23 service; reapplies migrations; and runs all Node unit/HTTP tests. Passing CI does not authorize deployment.


## Stages 32-33 — customer cart and order history (staging implementation)

- `GET /api/cart`, `PUT /api/cart/:productId`, and `DELETE /api/cart/:productId` are mounted behind the verified customer session. Mutations require the session CSRF token and validate UUID/quantity inputs.
- `GET /api/orders` returns only the authenticated customer's non-archived, non-deleted orders, immutable item snapshots, and status history.
- The API role receives EXECUTE only on narrowly scoped PostgreSQL `SECURITY DEFINER` functions. Each function resolves the user from the SHA-256 digest of the server-issued session cookie and independently checks that the session is active, unexpired, unrevoked, and customer-role. The API role receives no direct cart/order table access.
- Migration `004_customer_business_functions_pg13_DRAFT.sql` creates these functions. PostgreSQL assertions verify ownership, SECURITY DEFINER status, EXECUTE grants, and absence of direct table privileges. A separate disposable-PostgreSQL integration test checks customer A/B isolation, API-role execution, direct-table denial, and revoked-session rejection.
- These routes do not implement checkout or order creation. Guest Scope is not yet connected to an HTTP endpoint. Order history for guest scopes is intentionally unavailable until guest ownership middleware is implemented.
- All changes remain on `mahgold-independent-backend-migration`; no production database, Supabase project, live domain, or published storefront was changed.


## Stage 34 — authenticated atomic customer checkout (staging implementation)

- `POST /api/checkout` requires the verified customer session, CSRF header, and a UUID `Idempotency-Key`. The request accepts only customer name, contact phone, shipping address, and optional note; client-supplied user IDs, prices, totals, and item arrays are rejected.
- PostgreSQL function `mahgold_private.customer_checkout` resolves the owner from the SHA-256 digest of the server-issued session token, takes the shared per-customer cart advisory lock, serializes requests by idempotency key, locks products in canonical UUID order before cart rows (matching cart mutation lock order), validates stock and price mode, creates the pending order and immutable item snapshots, decrements stock, inserts reservations, records the initial status event through the trigger, stores the replay response, and clears the cart in one database transaction.
- Same-owner/same-key/same-contact retry returns the original order response. Reuse by another customer or with changed contact intent returns an idempotency conflict. The API role executes only this scoped SECURITY DEFINER function and has no direct order, item, inventory, product-update, or cart-delete privileges.
- **Pricing fail-closed:** only manual-priced products can be checked out. Any auto-priced product is rejected with `auto_pricing_parity_unverified` until exact parity with the source pricing logic is demonstrated. Shipping remains zero because no approved positive-shipping policy exists. Payment remains disabled; every order starts as `pending`.
- PostgreSQL 13 CI integration tests exercise the real function under `mahgold_api`, atomic order/item/reservation/status writes, cart clearing, same-key replay, changed-payload and cross-customer conflicts, insufficient-stock rollback, and auto-price fail-closed behavior.
- Reservation expiry currently records a 15-minute deadline, but an operational expiry/release worker and automatic pending-order cancellation are not yet wired. Do not treat this branch as production-ready until that lifecycle is implemented and tested.
- This remains development-branch work only. No live database, Supabase, cPanel, domain, payment provider, or published storefront has been changed.


## Stage 35 — guest scope and guest checkout (staging implementation)

- `POST /api/guest-scope` issues a 256-bit CSPRNG bearer token in the `__Host-mahgold_guest_scope` cookie (`Secure; HttpOnly; SameSite=Lax; Path=/`, no Domain) with a fixed seven-day expiry. The response exposes only a derived CSRF token and expiry, never the bearer token.
- The API stores only HMAC-SHA-256(token) as 32-byte BYTEA with key version 1. `GUEST_SCOPE_HMAC_SECRET` must be a separate server secret of at least 32 bytes. Guest routes are mounted only when this environment variable is configured; the app does not fail to start if the guest feature is not configured.
- Middleware resolves scope exclusively from the cookie, requires matching key version plus unrevoked/unexpired state, updates last_seen_at, and attaches only the server-resolved scope ID, CSRF digest, and ephemeral HMAC digest. Request-body scope IDs and raw tokens are never trusted.
- `POST /api/guest-scope/revoke` requires the derived CSRF header, revokes the database row, and clears the cookie with matching security attributes.
- `POST /api/guest-checkout` requires the active scope cookie, CSRF header, UUID Idempotency-Key, and a validated items array. It accepts no customer ID, guest scope ID, prices, totals, or client-computed order values.
- PostgreSQL function `mahgold_private.guest_checkout` re-resolves the active scope from its HMAC digest, serializes per-scope and per-key requests, canonicalizes product IDs/quantities, locks products in UUID order, and atomically creates a guest-owned pending order, immutable item snapshots, inventory reservations, status event, and replay response. It rejects missing/duplicate products, malformed quantities, cross-scope key reuse, and expired/revoked/invalid scopes.
- Guest orders have `customer_id IS NULL` and a server-resolved `guest_scope_id`; they cannot be read or replayed by another guest or a registered customer. The raw bearer token is not stored in PostgreSQL or returned in JSON.
- The PostgreSQL 13 integration test invokes the actual SECURITY DEFINER function under `mahgold_api` and verifies concurrent replay, scope isolation, expiry/revocation, HMAC-only persistence, stock rollback, and direct-DML denial. HTTP tests cover cookie attributes, CSRF, request validation, and response replay status.
- **Limitations:** key rotation is not yet implemented beyond key version 1; manual-price products only are accepted; shipping remains zero; payment remains disabled; and the 15-minute reservation expiry/release worker and pending-order cancellation are not operationally scheduled. Keep guest checkout disabled in any deployment until secrets, lifecycle worker, backup/recovery, and full release review are completed.
- All work remains on `mahgold-independent-backend-migration`; no Production, Supabase, cPanel, domain, or published storefront was changed.


## Stage 36 — MFA-gated administrator order status changes (staging implementation)

- `PATCH /api/admin/orders/:orderId/status` requires the existing administrator session cookie, CSRF header, and `X-Admin-Step-Up` proof. The request accepts only an allow-listed status and an optional note (maximum 500 characters); client-supplied administrator/user IDs are rejected.
- The existing `/api/admin-auth/mfa/step-up` flow verifies a fresh TOTP for the `orders.status` scope and issues a short-lived, one-use proof. The status route does not rely on a separate middleware-only proof consumption.
- PostgreSQL function `mahgold_private.admin_update_order_status` revalidates the live admin session, active admin role and `store_admins` membership, locks the order, validates the permitted transition, consumes the matching unexpired/unrevoked `orders.status` proof, changes status, and annotates the trigger-created status event within one transaction.
- The existing database status/payment trigger remains authoritative. `paid` cannot be set while payments are disabled; invalid transitions fail. The runtime role still has no direct UPDATE privilege on orders or direct INSERT/UPDATE privilege on status events.
- The PostgreSQL 13 integration test runs the real SECURITY DEFINER function under `mahgold_api` and checks successful transition/event note, single-use proof, wrong-scope proof, expired proof, non-admin session, invalid transition without proof consumption, and direct DML denial. HTTP tests cover authentication, CSRF, proof format, payload allow-listing, and error mapping.
- This is not a production release. The API DB credential remains a trusted service credential; protect it as a secret. Reservation expiry/release scheduling, backup/restore drills, production secret provisioning, and end-to-end deployment review remain prerequisites.
- All changes remain on `mahgold-independent-backend-migration`; no `main`, Supabase, cPanel, production database, domain, or published storefront changes were made.


## Stage 37 — reservation expiry and release worker (staging implementation)

- Migration `008_reservation_expiry_worker_pg13_DRAFT.sql` adds the bounded SECURITY DEFINER function `mahgold_private.release_expired_reservations(batch_size)`; it is owned by `mahgold_owner` and executable only by `mahgold_api`.
- The worker claims eligible orders with `FOR UPDATE SKIP LOCKED`, locks affected products in canonical UUID order, conditionally changes each `reserved` row to terminal `expired`, restores the exact reserved quantity, and cancels pending/awaiting-payment orders in the same transaction. The existing status trigger records the cancellation event.
- Already-cancelled orders are eligible immediately even if their reservation deadline has not elapsed. This closes the race where an administrator cancels an order just before the expiry worker runs. If the worker wins first, the admin transition sees the already-cancelled order and cannot restore stock a second time.
- `reservation-worker.js` is a one-shot bounded batch runner. It does not expose a public HTTP route and does not create an in-process timer. Run it from the hosting provider's cron facility (recommended every minute) with the staging API database credential; overlapping invocations are safe through row locks and `SKIP LOCKED`. If an administrator holds the order lock during a cancellation race, the current worker skips that order and the next scheduled invocation releases its reservation immediately (cancelled orders do not wait for the original expiry). Configure `RESERVATION_WORKER_BATCH_SIZE` (1–500, default 50) and `RESERVATION_WORKER_MAX_BATCHES` (1–100, default 10). Command: `npm run worker:reservations`.
- CI integration tests invoke the real PostgreSQL function under `mahgold_api`, race duplicate worker invocations, verify stock is restored exactly once, verify pending-order cancellation and its status event, and race expiry against the MFA-gated admin cancellation function. Direct runtime stock DML remains denied.
- **Operational limitation:** the cron schedule must still be configured and monitored in the actual hosting account. No cPanel task, database, production secret, deployment, Supabase project, domain, or published storefront has been changed. Until scheduling, alerting, backup/recovery, and release review are completed, this is not production-ready.


## Stage 38 — immediate administrator reservation release (staging implementation)

- Migration `009_admin_reservation_release_pg13_DRAFT.sql` replaces the MFA-gated `admin_update_order_status` function and reconciles the reservation worker function.
- When an administrator changes an eligible order to `cancelled` or `payment_failed`, the database function locks the order, then locks affected products in canonical UUID order, marks each still-reserved reservation terminal (`expired`), restores the exact reserved quantity, and updates the order/status event in the same transaction. The response includes `released_reservations` and `restored_units`.
- The admin HTTP contract remains `PATCH /api/admin/orders/:orderId/status`; it still requires the authenticated admin session, CSRF, and a fresh one-use `orders.status` MFA proof. No new public cancellation endpoint or weaker authorization path is introduced.
- Invalid transitions, missing/expired/replayed MFA proof, missing product rows, or any database error roll back the proof consumption, order status, reservation state, and stock restoration together.
- The expiry worker now also reconciles older `payment_failed` orders that still have reserved rows. It retains the same order -> canonical product -> reservation lock order and idempotent conditional update, so the cron remains a recovery path rather than the primary admin cancellation path.
- PostgreSQL 13 integration tests verify immediate stock restoration for both admin cancellation and payment failure, terminal reservation state, response counts, MFA constraints, and the worker's existing duplicate-execution/race tests.
- **Operational limitation:** the one-minute reservation cron is still required for time-expired customer reservations and for recovery of legacy terminal rows. Scheduling, monitoring, production secrets, backup/restore drills, and release review remain outstanding. This stage is not a production deployment.
- All changes remain on `mahgold-independent-backend-migration`; no `main`, Supabase, cPanel, production database, domain, or published storefront changes were made.


## Stage 38 — administrator cancellation and reservation lifecycle

- Migration `009_admin_reservation_release_pg13_DRAFT.sql` updates the MFA-gated `mahgold_private.admin_update_order_status` function and the expiry worker function.
- When an administrator transitions an eligible `pending` or `awaiting_payment` order to `cancelled` or `payment_failed`, every still-`reserved` inventory reservation is terminally marked `expired` and its exact quantity is restored to product stock in the same transaction as the status change and status event.
- The admin function preserves the existing session, active admin membership, CSRF/API gate, one-use MFA proof, action scope, status transition allow-list, and direct-DML denial. Payment remains disabled; this does not enable or accept `paid`.
- The worker also reconciles already-terminal `cancelled` and `payment_failed` orders left with reserved inventory by older code paths. Order locking serializes admin cancellation and expiry worker execution; product locks are acquired in canonical UUID order; reservation state transition is conditional and idempotent.
- PostgreSQL 13 CI now applies migration 009 and tests immediate stock restoration on admin cancellation and payment failure, terminal reservation state, MFA proof consumption, and existing worker concurrency regressions.
- **Operational limitation:** the one-shot reservation worker still requires an externally configured and monitored cron schedule. No cPanel task, production database, Supabase project, production secret, deployment, domain, or published storefront was changed. This branch remains a staging migration draft, not a production release.


## Stage 39 — reservation terminal-state semantics and lifecycle matrix

- Audit finding: the schema already distinguishes `reserved`, `consumed`, `released`, and `expired`, but Stage 38 used `expired` for administrator cancellation and payment failure even when the reservation deadline was still in the future. This was an inaccurate terminal-state classification, although stock restoration remained transactional and conditional.
- Migration `010_reservation_terminal_semantics_pg13_DRAFT.sql` corrects the distinction: explicit admin cancellation/payment failure sets a still-reserved row to `released`; the worker sets `expired` only when `expires_at <= now()`, and sets `released` for future-dated reservations attached to already-terminal cancelled/payment-failed orders. Both paths retain the order -> canonical product -> reservation lock sequence and atomic stock restoration.
- Stage 39 adds `migration/tests/pg13-reservation-lifecycle-regression.test.js`, a real PostgreSQL 13 matrix covering multi-product expiry, pending-order cancellation and exactly one status event, immediate release for already-cancelled/payment-failed orders, exclusion of processing orders, no second restoration for consumed/released reservations, exact stock totals, and bounded batch size.
- Existing admin integration tests now require the explicit `released` state after administrator terminal transitions. The worker/admin race test accepts either `expired` or `released` according to which serialized path wins, while still asserting exactly-once stock restoration.
- CI applies migration 010 after migration 009, reapplies it in the rerunnable-migration pass, and runs the new lifecycle matrix against disposable PostgreSQL 13.23.
- This remains a draft migration on `mahgold-independent-backend-migration`. Cron scheduling/monitoring, staging credential provisioning, backup/restore drills, and release review remain outstanding. No production database, Supabase, cPanel, `main`, payment configuration, domain, or published storefront was changed.


## Stage 45A — secure media intake core (staging-only)

- \`media-upload.js\` validates the actual binary signature and dimensions; only JPEG, PNG and WebP are accepted. Client MIME type and filename are not trusted.
- Default limits are 8 MiB, 6000 pixels per side and 24 megapixels. SVG/GIF and malformed or unsupported image payloads are rejected.
- Server-generated UUID object keys prevent path/name reuse from client-supplied filenames.
- A missing storage directory fails closed. This module is validation-only: it does not write files, expose an upload endpoint, or claim to compress/re-encode images.
- Host-specific storage, image decoding/optimization, cache policy, cleanup and transfer from Supabase Storage remain gated on confirmation of a writable non-executable media directory and a compatible image-processing option. No production or source media was accessed.


## Stage 46A — bounded site content API (staging-only)

- Public read endpoint: \`GET /api/site-content\`, returning the singleton JSON content and update timestamp.
- Admin write endpoint: \`PATCH /api/admin/site-content\`, requiring authenticated admin session and CSRF.
- PostgreSQL function performs the mutation atomically, enforces object JSON and a 256 KiB serialized limit, rejects HTML tags and common script/event-handler vectors, and appends before/after snapshots to a private audit table.
- Runtime role receives function execution only for writes; direct UPDATE/INSERT/DELETE on \`site_content\` remains denied.
- This is a safe generic content envelope, not yet a field-by-field storefront schema. No assumption is made about slider/gallery keys; exact source content shape and media URL rules must be reviewed before frontend wiring.


### Stage 46B — public store settings read surface

- \`GET /api/store-settings\` returns only \`store_name\`, \`currency\`, \`price_provider_status\` and \`updated_at\`.
- Financial markup, provider secrets and internal diagnostics are not selected or serialized.
- No settings mutation is enabled. Financial settings remain gated by Stage 42 formula parity and MFA/audit requirements.


## Stage 45C — administrator multipart media upload (CI-tested; staging only)

- POST /api/admin/media accepts exactly one multipart file field named file; arbitrary form fields and extra file parts are rejected.
- Requires the active administrator session, CSRF token and one-use MFA proof scoped to media.upload.
- The request stream is piped to a private temporary file with backpressure and an 8 MiB hard limit. The complete upload is not accumulated in process memory.
- The server ignores the submitted filename and MIME type, validates the staged binary signature and image dimensions from the temporary file, and accepts only JPEG, PNG and WebP.
- Storage must be configured with absolute MAHGOLD_MEDIA_STORAGE_DIR and MAHGOLD_WEB_ROOT paths; the media directory is required to resolve outside the web root. The directory is set to mode 0700 and stored files to 0600.
- Object keys are random UUIDs. The file is atomically published without replacing an existing object. A private PostgreSQL audit function validates metadata and re-resolves the admin session. If the audit write fails, the new file is removed.
- MAHGOLD_MEDIA_STORAGE_DIR and MAHGOLD_WEB_ROOT are optional until a separate staging host is provisioned; without both, upload fails closed with 503. Do not set these to the live store's public directory.
- CI runs #317, #326 and #327 passed against Node.js tests and disposable PostgreSQL 13.23, including multipart authorization, file cleanup, metadata audit and runtime DML denial.
- Image decoding, metadata stripping and WebP re-encoding are implemented in Stage 45E. The authenticated gallery is implemented in Stage 45F/45G. The existing storefront's product/category/special-offer image wiring and any Supabase Storage migration remain separate tasks; no production media or customer data was accessed.


## Stage 45D — audited public media delivery (CI only)

- Public media is served only from object keys present in the private `media_upload_audit` table.
- `GET /media/:key` accepts only UUID object keys with the `.webp` extension; unknown keys and missing files return the same 404 response.
- PostgreSQL exposes only a narrow SECURITY DEFINER metadata projection to `mahgold_api`; the runtime role receives no direct SELECT access to the private audit table.
- The API opens files without following symlinks, verifies regular-file status and recorded byte length, and emits fixed MIME, `nosniff`, restrictive CSP, immutable cache headers, an ETag and no range support.
- Public media reads are rate-limited. No filesystem path or audit row details are returned to clients.
- Configure `MAHGOLD_MEDIA_STORAGE_DIR` as an absolute directory outside the web root. Upload also requires `MAHGOLD_WEB_ROOT`.
- Public reads are additionally disabled unless `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1`. Since Stage 45E now re-encodes uploads to sanitized WebP, enable this flag only after the actual Stage host upload, audit and retrieval flow has passed.
- The private Stage directory `/home/mahgoldi/mahgold-media-stage` has been created outside the web root. The cPanel environment-variable mapping and end-to-end host upload/read flow still require verification; no live files were imported and no published storefront UI was changed.


## Stage 45E — image decode, sanitization and WebP normalization

- The multipart upload route now writes the incoming stream to a private temporary file, validates the signature/dimensions, and then decodes it with Sharp/libvips before any object is published.
- JPEG, PNG and WebP inputs are re-encoded to a single-frame WebP derivative; source bytes are never served or retained after a successful conversion.
- EXIF/XMP/IPTC metadata is not copied. Auto-orientation is applied, images are resized proportionally to a maximum 2400×2400 canvas, and WebP encoding uses quality 82.
- Decode errors, unsupported/animated images, pixel-limit violations and output-size violations fail closed. Output is re-opened and verified as WebP before atomic publication.
- The resulting WebP MIME, dimensions and byte size—not client-provided headers or source metadata—are recorded in the private media audit.
- Runtime dependency: `sharp` (libvips-backed; Node.js >=18). The staging host must support Sharp's platform binary. Verify this on the actual hosting runtime before enabling uploads there.
- Tests use real decodable image fixtures and assert the stored output is WebP, metadata is absent, appended payload bytes do not survive, and failures leave no published file.
- The Stage private directory exists, but the effective `MAHGOLD_MEDIA_STORAGE_DIR` and `MAHGOLD_WEB_ROOT` values must still be verified against the cPanel application environment. No production media has been converted or imported.


## Stage 45F/45G — authenticated media gallery lifecycle (staging/CI)

- `GET /api/admin/media?limit=50&before_id=<id>` returns a descending, cursor-paginated inventory of active audited WebP objects. The response includes dimensions, byte size, immutable public URL and a conservative `in_use` indicator.
- `GET /api/admin/media/:key` returns one audited object. Both read routes require the existing administrator session; the database SECURITY DEFINER functions independently revalidate the session and administrator membership.
- `DELETE /api/admin/media/:key` requires administrator session, CSRF and a fresh one-use MFA proof created with scope `media.delete`. The database function consumes the proof, locks the audit row, and refuses deletion with HTTP 409 when the key is referenced anywhere in product rows, category icon data or site-content JSON.
- Deletion is a database tombstone, not an audit-row erasure. A separate private `media_delete_audit` row records the deleting administrator and object key in the same transaction. Public metadata lookup excludes tombstoned objects immediately. The API then unlinks the exact generated object key from the configured private media directory; a failed unlink returns 202 and leaves a private, non-public orphan for operational cleanup.
- Migration `019_media_admin_lifecycle_pg13_DRAFT.sql` is PostgreSQL 13 compatible and grants only EXECUTE on narrowly scoped SECURITY DEFINER functions to `mahgold_api`. No direct audit-table DML or SELECT privilege is granted.
- The API mounts the gallery routes and serves a standalone Persian RTL admin page at `/admin/media-gallery` only when `MAHGOLD_MEDIA_STORAGE_DIR` is configured. The page uses username/password + TOTP or recovery-code login, keeps CSRF state in memory, and requests a fresh scoped MFA proof for upload/delete. Upload still additionally requires `MAHGOLD_WEB_ROOT`; public reads remain independently gated by `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1`. Open the page on the API origin over HTTPS.
- HTTP tests cover authenticated listing/detail, pagination validation, CSRF/MFA, tombstone/unlink behavior and refusal to delete referenced media. CI applies migration 019, reruns it for idempotency, and runs the HTTP tests.
- The isolated admin gallery page is connected to the new API and can upload, list, copy URLs and safely delete unused images. The existing monolithic storefront/admin HTML has not been edited; slider, category and special-offer content wiring is still pending a separately reviewed UI integration that preserves the approved published storefront.
- No production storage, hosting runtime, Supabase project, live customer data, domain, `main`, or published storefront was changed.


## Stage 46D — independent content editor UI (development branch)

- Added `/admin/site-content-editor`, served by the independent API process. It uses the independent username/password + TOTP or recovery-code administrator authentication and never reads or forwards the legacy storefront/Supabase session.
- The editor reads the public content projection from `GET /api/site-content` and saves a validated JSON object through `PATCH /api/admin/site-content`, protected by CSRF and a one-use `store_content.write` MFA proof.
- The editor can upload JPEG/PNG/WebP through the audited media pipeline, then returns an absolute HTTPS media URL based on the API origin for use in content JSON.
- Supported content contract keys documented in the editor: `slides`, `tiles`, and `special_offers`. Unknown existing keys are preserved because the editor updates the complete JSON object rather than replacing selected fields.
- `/admin/media-gallery` and `/admin/site-content-editor` link to each other.
- CI syntax-checks the new browser script; existing Stage 46A HTTP and PostgreSQL integration tests cover the protected content write and public content read endpoints.
- This is an independent editor UI and API persistence integration only. The legacy 6 MB `index.html` bundle still consumes Supabase content and has not been rewritten; storefront rendering of independent `slides`, `tiles`, and `special_offers` remains a separate integration task. No production files or data were changed.


Implementation verification: GitHub Actions run #404 passed for the independent content editor UI, its route mounts and syntax checks, and the complete PostgreSQL 13 regression suite. Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47061313886


## Stage 47 — administrator order queue/read projection (CI #433 passed)

- Added `GET /api/admin/orders` to the independent admin business router. It requires the authenticated administrator session and CSRF validation; it does not require a mutation step-up because it is read-only.
- Added PostgreSQL SECURITY DEFINER function `mahgold_private.admin_list_orders`. It independently revalidates the live session, active admin membership and role, returns only fulfillment-relevant order fields and line-item snapshots, excludes archived/deleted orders, and grants the runtime role EXECUTE only (no direct orders/order_items SELECT).
- Pagination is stable cursor-based on `(created_at,id)`, descending, with a default limit of 25 and a hard maximum of 100. Optional status filter is allow-listed. Cursor is opaque base64url and validated by the API.
- Migration `020_admin_order_list_pg13_DRAFT.sql` is PostgreSQL 13 compatible. API HTTP tests and a disposable PostgreSQL 13 integration test cover session/CSRF, request validation, scoped projection, line items, archive exclusion, status filter, direct table access denial and pagination.
- Workflow applies and re-applies migration 020 and runs the new integration test. First CI attempt exposed a JavaScript digit-regex escaping defect in the limit validator; it was corrected in commit `23980de790ea67ad77ac94309f0092f551d1a376`. The corrective full PostgreSQL 13 + Node CI run #433 passed, including the new Stage 47 integration test and all 167 Node tests. Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47073805145.
- This is source/CI staging work only. No Bia2Host deployment, production DB, Supabase, DNS, main branch or published storefront was changed.


## Stage 60 — cPanel Passenger operational readiness

See `docs/STAGE_60_CPANEL_PASSENGER_OPERATIONAL_READINESS.md` for the isolated Stage-only contract covering Passenger ownership, Node runtime, application root/startup, filesystem permissions, private media, restart and rollback. This is a source contract only: no cPanel or host facts have been verified. Do not create `tmp/restart.txt`, copy guessed Passenger directives, or install/restart an app until the actual Stage host details are verified and separately authorized.


### Stage 61 — reproducible Stage package

- `npm run stage:package -- . /tmp/mahgold-stage-deploy.tar` builds a verified allowlist-only USTAR archive (requires a GNU-compatible `tar` utility).
- The package includes the Stage 59 runtime manifest and excludes environment files, dependencies, tests, media, backups, logs, and customer data.
- CI creates the archive and uploads the artifact `mahgold-stage-deployment`; no cPanel upload, extraction, process restart, or database operation is performed.
- PostgreSQL/Node CI run `47387242804` passed: 230 Node tests, 3 archive tests, and the non-superuser migration job; the archive artifact was uploaded for seven days. Browser E2E run `47387240553` was still pending.
- See `docs/STAGE_61_REPRODUCIBLE_STAGE_DEPLOYMENT_ARCHIVE.md`.


### Stage 62 — extracted package install rehearsal
- Run `npm run stage:rehearse -- . /tmp/mahgold-stage-deploy.tar` in an isolated CI environment with a disposable PostgreSQL 13 database. The script packages, extracts, verifies, clean-installs, runs a synthetic WebP encode through Sharp/libvips, starts the extracted API with synthetic test-only environment values, and checks health/readiness/admin static routes.
- This is not a host/cPanel install and does not grant deployment approval. See `docs/STAGE_62_ISOLATED_PACKAGE_INSTALL_REHEARSAL.md`.
- Stage 62 harness fixes: package JSON is valid, Sharp is exercised directly from the extracted install with a synthetic WebP encode, and HTML doctype validation is case-insensitive. CI revalidation pending.

- Rehearsal now preserves the verified archive at its requested output path for the subsequent GitHub Actions artifact upload; only the temporary extracted installation is removed. CI rerun pending.

- Stage 62 CI run `47388730028` passed both PostgreSQL/Node jobs. Extracted package clean-install, Sharp/libvips WebP, API health/readiness and admin route checks succeeded; the 34-member archive was uploaded as `mahgold-stage-deployment` for seven days. cPanel/Passenger remains unverified.


## Stage 63 — USTAR archive security

The builder and install rehearsal preflight archive headers before extraction. Only regular files with safe unique paths, valid USTAR checksums and complete payloads are accepted. Links, special files, archive extensions, traversal, duplicate names and malformed/truncated streams fail closed. This is intentionally a narrow USTAR parser for archives emitted by the Stage package builder, not a general TAR extractor.


## SMTP implicit-TLS protocol verification — 2026-12-06

- Runtime adapter: \`smtp-email.js\`; transport is implicit TLS on port 465 with certificate verification enabled. No STARTTLS downgrade or plaintext transport is supported.
- The SMTP exchange now validates multiline replies as a consistent reply code and requires the server to advertise \`AUTH PLAIN\` before credentials are sent.
- Added \`smtp-email.protocol.test.js\` with an in-memory Duplex socket fixture. It simulates TLS connection establishment, greeting, multiline EHLO, AUTH PLAIN, MAIL FROM, RCPT TO (including 251), DATA acceptance, QUIT, and recipient rejection. Additional cases cover absent AUTH PLAIN and malformed multiline replies.
- The fixture uses synthetic credentials and \`.test\` recipient addresses. It never opens a network connection; no real email is sent.
- Initial CI run #825 failed because the first version of the new test fixture contained an incorrectly escaped regular expression. The fixture was corrected, and the SMTP implementation was hardened in subsequent commits. Full Node/PostgreSQL CI must pass on the corrected branch HEAD before this SMTP work is considered verified.
- This remains source and isolated-CI work only. No cPanel settings, host deployment, production service, database, domain, storefront, or payment configuration was changed.
