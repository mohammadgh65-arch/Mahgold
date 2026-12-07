# Mahgold — Consolidated Project Audit (2026-12-08)

## Audit scope and evidence

Read-only review of the current development branch, storefront source, independent API entrypoint and routers, bridge/middleware, project state, work log, test registry, deployment-readiness documents, and recent GitHub Actions records.

- Repository: `mohammadgh65-arch/Mahgold`
- Branch: `mahgold-independent-backend-migration`
- Audited HEAD: `155aab20a7a69408f73bd156228598abe50c3afe`
- Parent: `b014bf951af5d042f7597b16ffc6c332e1679f51`
- HEAD commit message: `Fix admin email OTP feedback and resend cooldown`
- HEAD diff against parent: one file changed, `migration/api-v2/admin-site-content.js` (57 additions, 9 deletions).
- No GitHub Actions run is recorded for the audited HEAD. The parent commit has successful isolated browser E2E run #163 (ID `47865968975`) and PostgreSQL 13/API workflow #863 (ID `47865968986`). These are parent-commit CI results, not validation of HEAD and not host deployment evidence.

No application source, deployment, database, DNS, Cloudflare configuration, production service, or customer data was changed during this audit.

## Executive status

**The independent API implementation is substantial, but the storefront is not migrated to it. The project is not ready for customer handover as an independently operated store.**

The most important release blocker is the mismatch between the live storefront code and the independent API:

- Root `index.html` is approximately 992 KB and still contains the legacy Supabase URL and publishable key.
- Its scripts still call Supabase Auth, PostgREST and Storage endpoints for customer/admin authentication, products, store settings, market quotes, orders and media.
- The inspected storefront source contains no direct `/api/` calls.
- The V102 bridge adapts only **GET** requests to legacy `/rest/v1/site_content` into `GET /api/site-content`. Its source explicitly leaves writes and all other Supabase requests unchanged.
- Therefore, the bridge is a narrow compatibility shim, not a completed Supabase-to-independent-API migration.

## Component-by-component status

| Component | Repository/source evidence | Actual status |
|---|---|---|
| Storefront visual design | Existing large `index.html`; Shabnam stylesheet override and approved black/gold design elements are present | Preserve. No redesign is required for backend integration. |
| Independent API foundation | `migration/api-v2/app.js`, package lock, route modules, SQL drafts, tests and OpenAPI contract | Implemented and extensively CI-tested; not proof of cPanel deployment. |
| Product/catalog read | API exposes `GET /api/products`; storefront still reads `/rest/v1/products` | Not switched. |
| Store settings | API exposes `GET /api/store-settings`; storefront still uses PostgREST `store_settings` | Not switched. |
| Market quotes | API exposes `GET /api/market-quotes/gold-18k`; admin APIs support manual/provider handoff flows; storefront still uses PostgREST `market_quotes` | Not switched; live provider operation remains unverified. |
| Site content | API exposes `GET /api/site-content` and protected `PATCH /api/admin/site-content`; V102 bridge only adapts legacy GET; editor writes through the independent API | Partially integrated. Storefront write path and full rendering contract are not migrated. |
| Customer authentication | API exposes OTP request/verify, session read and logout under `/api/auth`; storefront still uses Supabase signup/password-token/logout | Not switched. The authentication contracts are different. |
| Customer cart/orders/checkout | API exposes cart, order history and checkout routes; checkout/payment must remain disabled | Storefront still uses legacy data calls/local state; end-to-end integration is not evidenced. |
| Guest checkout | Independent guest-scope routes exist conditionally when the Stage secret is configured | Conditional and not host-verified. Do not enable real checkout/payment. |
| Admin authentication | Independent `/api/admin-auth` supports password and email-OTP/TOTP login, MFA enrollment/step-up and sessions | Source exists. No proof that the administrator identity/MFA bootstrap has been completed on the isolated Stage DB. |
| Admin content editor | `/admin/site-content-editor` and independent API client exist; latest HEAD changed OTP request/resend feedback and client countdown | Source exists. Latest HEAD has no recorded CI run; no real email delivery proof. |
| Admin orders | Independent `/admin/orders` UI and `GET /api/admin/orders` projection exist | CI evidence exists on earlier commits; browser/host operation against real Stage remains unverified. |
| Product/category administration | API supports create/update routes; legacy storefront still uses PostgREST create/update/delete | Not switched. Delete parity is not exposed by the inspected API route inventory; agree on safe archive/deactivation semantics rather than adding hard deletion blindly. |
| Media | Independent upload/gallery/read modules use Sharp and private storage controls; legacy storefront still uploads to Supabase Storage | Not switched. Host storage path must be proven outside web root before use. |
| Email | SMTP implicit-TLS and Resend adapters exist; adapters are selected only when environment configuration is present | Protocol/source tests are not proof of real delivery. No successful real Stage OTP delivery is evidenced. |
| Bot | No bot/Telegram router or bot worker was found in the inspected `migration/api-v2` source inventory or app route mounts | Not implemented/evidenced. Do not present as completed. |
| Payment | Project constraints and source contracts keep payment disabled | Must stay disabled. No payment activation or paid-order marking. |
| Bia2Host deployment | Readiness docs explicitly block install/restart pending host-specific checks | Not proven deployed from current repository evidence. |
| Backup/restore | Prior Stage export was reported; a real restore was not verified | Open release gate. |
| Cloudflare Preview | Middleware fails closed with 503 when Preview `MAHGOLD_API_ORIGIN` is missing | Safe by default, but not end-to-end integrated. Do not point it at `api.mah-gold.ir` until isolation is proven. |

## Confirmed integration gaps

### 1. Legacy storefront still depends on Supabase

Observed legacy paths include:

- Auth: `/auth/v1/signup`, `/auth/v1/token?grant_type=password`, `/auth/v1/logout`.
- PostgREST: `products`, `store_settings`, `site_content`, `market_quotes`, `orders`, `order_items`, and `store_admins`.
- Storage: `/storage/v1/object/product-images/...`.

Independent API equivalents use different paths, session cookies, CSRF rules, request bodies and response contracts. A global URL replacement would be unsafe and would break authentication and data operations.

### 2. Compatibility bridge has deliberately narrow scope

Root `site-content-bridge.js` intercepts only same-origin GET requests whose path is `/rest/v1/site_content` and whose hostname ends in `.supabase.co`. It returns a PostgREST-shaped array from `/api/site-content`.

It does **not** translate:
- PATCH/POST/DELETE site-content requests;
- products, settings, quotes, orders or auth;
- image upload/download;
- admin authorization or customer session semantics.

### 3. Latest admin email OTP UI change is not yet validated on HEAD

The latest commit modifies `migration/api-v2/admin-site-content.js` to show request status, reveal the verification form after a successful request, and enforce a 60-second client-side resend countdown. The existing editor test checks route strings and form elements; it does not exercise countdown behavior, error recovery, or a real mail provider. No Actions run is recorded for commit `155aab2...`.

### 4. Host and isolation gates remain separate from CI

Prior project records report a Stage cPanel Node 22.23.5 runtime, PostgreSQL 13.23, a successful Stage `/api/ready` check, and a synthetic Sharp/WebP test. Those are historical host observations, not a fresh inspection of the current application root or current environment.

The media path was previously found to resolve inside the web root. A private directory was subsequently created at `/home/mahgoldi/mahgold-media-stage`, but the currently configured environment value and canonical-path separation have not been freshly verified. Do not enable media upload/public reads until that is proven.

The Stage backup/restore procedure, Stage hostname/database isolation, cPanel application root contents and current environment variables remain unverified. The public `api.mah-gold.ir` endpoint must not be assumed to be isolated Stage.

## Prioritized remediation plan

### P0 — Complete the storefront/API contract before deployment

1. Build a route-by-route integration matrix from the exact current `index.html` call sites and API/OpenAPI contracts.
2. Identify field/shape differences for products, settings, quotes, site content, cart, orders and customer identity.
3. Implement a small, testable API client/adapter for each domain; do not rewrite the 1 MB storefront or change its CSS/markup.
4. Switch read-only catalog/settings/quote/content paths first, with safe failure behavior and explicit tests.
5. Switch customer authentication/session and cart only after cookie, CSRF, ownership and response contracts pass.
6. Keep checkout disabled; do not migrate the two test orders or dependent order history.
7. Replace legacy admin calls with the independent admin pages and APIs. Do not preserve an alternate Supabase admin login as an undocumented fallback.

### P1 — Validate admin and email

1. Add behavioral tests for OTP request/resend countdown, server cooldown errors, duplicate clicks, invalid email, failed request recovery and verification visibility.
2. Run CI on the current HEAD.
3. Verify SMTP or Resend configuration in isolated Stage without sharing secrets in chat or Git.
4. Only then perform a controlled test delivery to the approved administrator address.
5. Create/verify the Stage administrator identity and MFA only after Stage DB isolation and restore safety are proven.

### P1 — Close host and storage gates

1. Read current cPanel Stage application root and environment without changing Production.
2. Confirm `MAHGOLD_MEDIA_STORAGE_DIR` canonical path is outside `MAHGOLD_WEB_ROOT`, owner/mode are restrictive, and public reads remain off.
3. Verify exact Stage API hostname and database identity/role. Never use `api.mah-gold.ir` as Stage without proof of isolation.
4. Complete a real isolated backup/restore rehearsal before migration or cutover.
5. Deploy/restart only Stage after a reviewed package hash, backup and explicit Stage-only authorization.

### P2 — Operational completion

1. Verify Talasanj with a valid Stage-only credential and test-safe quote data; no live pricing claim without provider evidence.
2. Decide whether a bot is actually required; if yes, define platform, events and security contract before implementation.
3. Run browser E2E through the isolated Preview-to-Stage path.
4. Confirm payment is disabled, no customer/order data was copied, and rollback works.
5. Prepare customer handover only after all required gates pass.

## Stop conditions

- Any indication that a hostname, database, environment or session is Production-connected.
- Any proposed change to `main`, published storefront, DNS, production Cloudflare settings, Supabase production or customer/order/payment data without explicit approval.
- Any attempt to mark an order paid or enable a payment gateway.
- Any media path inside the public web root.
- Any migration or bootstrap run before Stage isolation and restore safety are established.

## Immediate next engineering task

**Create the storefront-to-API integration matrix and contract tests from the existing `index.html` call sites.** This is the highest-value code task because it addresses the main reason the store is still tied to Supabase. Do not start another deployment archive or another broad backend rewrite before this integration gap is closed.


## Detailed contract mismatches found during follow-up route inspection

The source-level route inventory shows that simply replacing the Supabase base URL with the API origin would fail. The request and response contracts differ:

| Legacy storefront expectation | Independent API contract | Required fix |
|---|---|---|
| `GET /rest/v1/products` returns a raw array | `GET /api/products` returns `{ok, products, limit}` | Adapter must unwrap `products`, preserve pagination/category behavior and normalize fields. |
| Product mutations use PostgREST POST/PATCH/DELETE | `POST /api/admin/products` and `PATCH /api/admin/products/:id`; CSRF + MFA step-up required | Build independent admin product UI/client; no hard-delete route exists. Use an approved archive/deactivation workflow, not an improvised DELETE. |
| `GET /rest/v1/store_settings` expects `store_name` and `default_markup_percent` | `GET /api/store-settings` returns `{ok, settings}` and intentionally excludes financial markup | Do not expose internal markup publicly. Keep financial settings behind a protected admin-only contract; the current admin PATCH route only updates `store_name`. |
| Legacy market quote list uses PostgREST arrays and symbol `gold18` | `GET /api/market-quotes/gold-18k` returns one `quote` object and queries symbol `gold_18k` | Normalize symbol and response shape in the adapter or data contract. Verify actual Stage rows before any data update. |
| Legacy quote admin supports generic list/create/update/delete | API exposes public single-quote read, MFA-gated manual quote and Talasanj provider-handoff actions | Build a dedicated admin quote UI and preserve audit/step-up controls; do not emulate generic PostgREST writes. |
| Legacy customer auth uses email/password signup and password-token login, stores `access_token` in JS | API customer auth is OTP request/verify using `channel` and `destination`, with server-managed session cookies | Choose the customer login UX and replace token assumptions, local session handling and logout together. Do not mix the two auth systems. |
| Legacy customer-order history sends bearer JWT and PostgREST filters | API uses same-origin session cookie and `GET /api/orders` | Replace ownership and response handling; never accept customer IDs from the browser as authorization. |
| Legacy cart uses local state and older PostgREST calls | API cart requires session cookie; writes use `PUT/DELETE /api/cart/:productId`, CSRF and UUID product IDs | Implement cookie credentials, CSRF acquisition/rotation, UUID checks and response unwrapping. |
| Legacy checkout is coupled to the old order path | API `POST /api/checkout` requires CSRF, UUID `Idempotency-Key`, customer name/phone/address and uses atomic DB logic | Keep the call disabled until separately approved; payment is not implemented and must remain disabled. |
| Legacy media uploads use Supabase Storage object paths and public URLs | API `POST /api/admin/media` is multipart, admin-session and MFA-step-up protected; storage is conditional/private | Add an authenticated upload adapter and safe media URL policy only after private storage isolation is verified. |
| Legacy site-content editor writes PostgREST PATCH | API `PATCH /api/admin/site-content` requires session, CSRF, `X-Admin-Step-Up` and body `{content}` | Keep the independent editor as the write path; the bridge is read-only compatibility only. |

### Additional admin feature gap

The active `/admin` route redirects to the independent site-content editor. Separate independent pages exist for order queue and media gallery. The inspected independent UI inventory does **not** show a matching product/category/market-quote administration page, even though corresponding protected API mutation routes exist. The old embedded admin code in `index.html` still uses Supabase for those functions. This means the customer handover would lose day-to-day product and quote administration unless an independent UI is added before cutover.

### Integration implementation order

1. Build a pure contract/normalization layer and tests first; no network or database mutation.
2. Implement public read-only catalog, settings, quote and content integration.
3. Build/verify independent product, category and quote admin UI before removing legacy admin access.
4. Replace customer authentication and session handling as one cohesive change.
5. Integrate cart only after CSRF/session E2E passes.
6. Keep checkout, payment and order creation disabled pending explicit approval.
7. Integrate media only after Stage private-path isolation and upload/read controls pass.



## Follow-up correction — storefront checkout and price calculation

The separate detailed matrix is `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`.

- Exact source inspection of `index.html:1582-1598` shows the capture-phase checkout handler calls legacy Supabase RPC `/rest/v1/rpc/create_customer_order` and uses `stopImmediatePropagation()` to suppress the earlier local-demo handler. The current branch source is therefore **not merely local-demo checkout**. If deployed with a working legacy Supabase connection/RPC, it can create an order and reserve stock. This does not prove that the branch is deployed or that any order was created. Do not execute it against a connected DB or as part of browser tests.
- `computedPrice()` at `index.html:1321` uses `pricing_mode`, gold base quote, weight, karat and `default_markup_percent` for auto-priced products. The independent public catalog query omits `pricing_mode`; the public settings endpoint deliberately omits markup; and the inspected admin settings write only accepts `store_name`. A response unwrap alone is not enough: public price parity and a protected admin-only markup contract are P0 blockers.
- The storefront cart/history still uses legacy PostgREST endpoints and browser-supplied user/customer IDs; independent API requires HttpOnly cookie sessions and CSRF.


## Follow-up correction — pricing engine and SQL dependency set

- The current browser-side display helper `computedPrice()` uses a simple gold-rate × weight × karat formula plus a markup factor. The recovered historical database pricing function uses labor mode/value, seller profit, commission and VAT. This is a comparison of the browser display helper with the historical database calculation, not proof that the simple browser helper was the authoritative old database formula. Existing `migration/api-v2/pricing.js` implements the recovered formula and has partial PostgreSQL 13 parity evidence, but it is not wired into a complete API product-save/quote-ingestion/checkout transaction. Migration 023 is an attempted atomic repricing implementation, not included in installer 900 and explicitly not deployed.
- Independent admin product SQL migration 012 explicitly rejects `pricing_mode='auto'`; customer and guest checkout functions in migration 005/006 reject auto-priced products with `auto_pricing_parity_unverified`.
- API public catalog omits `pricing_mode`, and public settings omit markup; the API admin store-settings route only writes `store_name`. Auto-price end-to-end integration is therefore not ready, despite the recovered formula and partial arithmetic evidence.
- The guarded review installer contains migrations 001–021. Migrations 023, 024 and 025 are absent; 023 is explicitly marked not deployed. Yet the current API manual-quote and provider-handoff routes call database functions introduced by 024 and 025. If the Stage DB contains only the reviewed 001–021 set, these routes have missing function dependencies. Actual cPanel DB state remains unverified; do not assume.
- The database schema/admin product validation currently allow a wider category set than the approved four store categories. Keep the storefront limited to rings, necklaces, bracelets and bangles; align validation in a separately reviewed Stage-only change before product/category cutover.
- Full evidence, exact source lines and migration dependency map are in `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`.


## 2026-12-08 — Pricing contract decision follow-up

The source-level pricing contract decision is now consolidated in `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` (design only; commit `031e58e28a9f22df8c58ed123495988b7967d6d7`). It supersedes any earlier suggestion to begin with generic response normalizers before resolving pricing semantics.

Implementation must first freeze the canonical public price/provenance projection and private MFA-protected financial configuration contract, preserve the unresolved `default_markup_percent` to `seller_profit_percent` mapping, and add synthetic PostgreSQL 13 atomic repricing/rollback/concurrency tests. Automatic pricing and checkout remain fail-closed. No migration or database operation is authorized by this decision.
