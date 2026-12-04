# Mahgold Independent Backend Migration

Status: staged backend migration in progress. Production deployment, live database changes, Supabase changes and DNS changes remain explicitly out of scope.

## Execution progress — 4 December 2026

### Completed
- Stages 43F–43J: pricing precision/parity, atomic quote persistence, concurrency, MFA-gated financial actions, audit and rollback coverage.
- Stages 47A–47B: customer and guest checkout failure-path coverage.
- Stages 48A–48C: API contract inventory, router mount reconciliation and order-state-machine alignment.
- Stage 48D: OpenAPI 3.1 contract completed on the development branch.
  - `migration/api-v2/openapi.yaml` now documents the mounted API routes, request schemas, security/CSRF/step-up headers, admin media multipart upload, and typed admin-session/MFA/order-list responses.
  - Request validation constraints were extracted from the actual customer, guest, admin-auth, admin-business and media routers.
  - Automated checks parse YAML, verify OpenAPI 3.1 metadata, resolve internal component references, require unique operation IDs and response objects, and compare mounted router paths/methods with the specification.
  - CI run 729 passed: PostgreSQL 13 / Node tests and non-superuser migration job both succeeded. The OpenAPI checks ran as part of the Node test suite.
  - The CI run was isolated; no production database, Supabase, Cloudflare configuration, DNS, secrets or published storefront was modified.

### Stage 48E — browser E2E harness (implemented; preview gate still open)
- Added an isolated Chromium browser suite at `migration/api-v2/e2e/browser-admin.cjs`, invoked only by `npm run test:e2e:browser`; the normal Node unit-test discovery remains separate.
- Added a dedicated GitHub Actions workflow restricted to pushes on `mahgold-independent-backend-migration` and manual dispatch. It uses Ubuntu 24.04, Node 22.23.0, an ephemeral Playwright 1.56.1 install, and Chromium. Playwright is not added to production runtime dependencies or the committed lockfile.
- Browser CI run 22 passed: 4/4 tests cover the independent admin redirect/RTL page, failed and successful admin login UI, content save with scoped MFA + CSRF, order status UI transition with MFA + CSRF, and the disabled payment endpoint.
- The browser suite launches the actual independent API process on loopback with test-only environment values and a deliberately unreachable disposable DB URL; API responses used for authenticated UI journeys are mocked in-browser. It does not connect to a real database, host, Preview deployment, published storefront, or production service.
- The paired PostgreSQL/Node CI run 751 passed: both `pg13-and-node-tests` and `pg13-non-superuser-migration` succeeded. The added regression test confirms the Talasanj sync limiter no longer throttles unrelated root-mounted API routes.
- Runtime issues found by browser testing were corrected: the rate-limit key generator now uses a declared `ipaddr.js` dependency and preserves IPv6 /56 grouping plus the explicitly enabled Passenger-header policy; Talasanj throttling is scoped to its sync endpoint rather than the entire root-mounted router.
- **Not yet complete:** actual browser E2E against a separate deployed Preview remains blocked because no independent Preview URL/host app has been provisioned or verified. Do not use `mah-gold.ir` for this test.

### Stage 49A — infrastructure source preflight (source-side review only)
- Confirmed source requirements: Node.js >=22.23.0; PostgreSQL 13 compatibility; API port supplied by the host; local-only DB connection; no broad trust-proxy setting by default; optional Passenger IP header accepted only after explicit host verification.
- Storage is still conditional on an absolute private `MAHGOLD_MEDIA_STORAGE_DIR` and a configured `MAHGOLD_WEB_ROOT`; public media reads remain separately gated.
- Host-side facts not verified by GitHub CI: cPanel Node runtime, Passenger app root and URL mapping, actual environment-variable provisioning, writable private media directory, disk/inode quota, TLS/reverse-proxy chain, and the isolated staging DB endpoint/role.
- No cPanel, Cloudflare, DNS, Secrets, live database, or production setting was changed. The host/Preview checks require authorized staging-host access and must not be inferred from CI.

### Next
- Stage 48E Preview gate: provision/verify a separate staging Preview host and run the same browser suite against it, without routing to the published storefront. CI run 20 is green but is not a deployed Preview test.
- Stage 49B: after the isolated host is available, verify Node/Passenger runtime, app root/URL mapping, private storage permissions, Sharp/libvips and health/readiness against a new empty staging database only. The repository contains a no-network/no-database `npm run diagnose:sharp-host` smoke test for the host's native image stack; it has not been run on the host.

- Stage 50: media-storage source hardening review recorded in `docs/STAGE_50_STORAGE_HARDENING_REVIEW.md`. Source controls were reviewed; host-side filesystem/Sharp validation remains open.
- Stage 51: existing encrypted database backup and isolated PostgreSQL 13 restore workflows audited in `docs/STAGE_51_BACKUP_RESTORE_READINESS_REVIEW.md`. The current restore is intentionally partial: it excludes Supabase-managed extensions and the Storage schema, and does not back up the independent API's private media directory. Coordinated DB + media backup/restore remains incomplete.
- Stage 52: independent API security source review recorded in `docs/STAGE_52_SECURITY_VERIFICATION_REVIEW.md`. Customer/admin sessions, OTP, MFA, CSRF, CORS, proxy/IP handling, media gates and runtime DB privilege draft were inventoried. Fresh CI and all Stage/host/secret/TLS checks remain required; no live security assessment or SQL execution is claimed.
- Stage 53: offline data migration/reconciliation engine and synthetic tests recorded in `docs/STAGE_53_DATA_MIGRATION_RECONCILIATION.md`. PostgreSQL 13 / Node CI run 757 passed; browser E2E run 33 also completed successfully. The engine compares the five allow-listed business datasets and private media SHA-256/size manifests, rejects excluded order/auth datasets, and reports missing/extra/mismatched records. Both PostgreSQL 13 / Node run 757 and browser E2E run 33 completed successfully. No real data was accessed or copied.
- Stage 54: controlled import rehearsal design and fail-closed gates recorded in `docs/STAGE_54_CONTROLLED_IMPORT_REHEARSAL_DESIGN.md`. This defines the isolated PostgreSQL 13 transaction protocol, explicit `OVERRIDING SYSTEM VALUE` handling and sequence synchronization for `market_quotes`, rollback/idempotency checks, and strict dataset exclusions. Implementation and any real-data rehearsal remain blocked pending an authorized sanitized export or synthetic import fixtures plus a verified schema mapping.
- Stage 55: paired database + private-media restore design recorded in `docs/STAGE_55_FULL_RESTORE_REHEARSAL_DESIGN.md`. Added `migration/api-v2/restore-rehearsal-stage55.js` and wired it into the isolated PostgreSQL 13 CI workflow. The synthetic harness creates source/target schemas in the disposable PG13 service, restores five synthetic allow-listed datasets transactionally, copies a generated private media fixture, verifies SHA-256/size, tests rollback and rejects unsafe media keys. The Stage 55 CI step and full PostgreSQL 13 / Node run 761 completed successfully. Browser E2E run 39 was cancelled during Chromium installation; its job was manually re-run and the retry result is pending. This proves only the synthetic CI path, not a real backup, cPanel restore, archive extraction, or production recovery.
- Stage 56: migration readiness and production cutover assessment recorded in `docs/STAGE_56_MIGRATION_READINESS_CUTOVER_GATES.md`. Disposition is NOT READY FOR PRODUCTION CUTOVER: separate Preview host, cPanel/Passenger/TLS/storage validation, authorized sanitized export, real Stage restore, backup policy/RPO/RTO, and explicit owner approval remain outstanding. The live storefront and production services must remain untouched.

## Objective

Replace Supabase with a self-hosted PostgreSQL + Node.js API on the existing cPanel account, with no hosting-plan upgrade. Preserve the approved storefront appearance and existing production domain. Keep the current storefront and Supabase project unchanged until the replacement has passed verification and the owner explicitly approves the production switch.

## Source inventory (read-only inspection)

- Supabase project: Mahsa-gold
- Source PostgreSQL: 17.11
- Schemas inspected: public, private
- Public/private application tables identified: 14
- Migration history entries: 47
- Current business data observed: 21 products, 6 categories, 7 market quotes, 1 store settings row, 1 site content row.
- The source currently contains 2 test orders and dependent test records. Owner explicitly requested that test orders and all related order-history/reservation/line-item records are NOT migrated.
- Source also contains auth-dependent customer profiles/admin references. Do not copy Supabase auth credentials or assume Supabase user UUIDs can be reused as valid independent accounts. Recreate independent customer/admin identities through the new auth system.
- Product image URLs currently reference Supabase Storage. A Supabase-independent migration must copy the actual image objects to local hosting storage (or another owner-approved non-Supabase location) and rewrite product image URLs. Do not leave Supabase Storage URLs in the final data.
- Site content contains externally hosted Unsplash images; preserve their URLs unless the owner later chooses to self-host them.

## Data migration scope

### Migrate
- products (all 21 rows, preserving active/inactive state, stock, price, weight, karat, pricing fields, attributes, and stable UUIDs where safe)
- categories (all 6 rows; preserve IDs, order, active state and metadata)
- market_quotes (7 current rows; preserve source and timestamps; live quotes must be refreshed from Talasanj after cutover, not treated as permanently current)
- store_settings (single row)
- site_content (single row)
- required non-secret configuration and media assets

### Do not migrate
- orders
- order_items
- order_status_events
- inventory_reservations
- order_admin_audit
- test checkout/idempotency/rate-limit records
- Supabase auth.users credentials, refresh tokens, MFA factors, or Supabase sessions

Keep the order-related tables in the new schema if required by the storefront/API design, but create them empty and enforce the payment-disabled rule: no order may become paid until a real payment gateway is configured and verified.

## Required independent architecture

- PostgreSQL database on the existing host, reachable only over localhost.
- Dedicated runtime database role for Node.js; no superuser, database-owner, schema-owner, or DDL privileges at runtime.
- Separate migration/owner role for schema changes.
- Node.js API as the only trusted entry point for writes and privileged operations.
- Parameterized SQL only; input validation; rate limiting; idempotency; secure cookies; CSRF protection for cookie-authenticated mutations; strict CORS; security headers; request-size limits; structured audit logs without secrets.
- Customer authentication rebuilt independently (OTP flow with server-side verification and session revocation).
- Admin authentication rebuilt independently (password hashing with Argon2id or scrypt, MFA/TOTP, recovery controls, step-up verification for financial/pricing changes).
- Explicit authorization checks for every customer-owned record; never trust a client-supplied role or user ID.
- Connection pool kept small (initial target 10 connections; tune using actual usage).
- Encrypted backups stored off-host in addition to host-level backups; restore test required.

## Business invariants to preserve

- Product price calculation and invoice breakdown must be server-authoritative.
- Automatic pricing must use a fresh, live Talasanj quote; stale quotes must not silently price a new checkout.
- Price and financial setting changes require a fresh admin step-up/MFA check.
- No client or admin action may mark an order paid while payment is disabled.
- Order status transitions must be allow-listed and audited.
- Customer data must be scoped to the authenticated customer; admin access must require verified admin membership and MFA.
- Do not expose private audit/rate-limit tables through public routes.
- Never grant broad table privileges to the runtime API role.

## Compatibility and security checks

- The source is PostgreSQL 17.11, while the current host reports PostgreSQL 13.23. All destination DDL and SQL must be tested against PostgreSQL 13 before deployment; avoid PostgreSQL 15+ features unless a compatible alternative is implemented.
- Host support reports vendor security backports for PostgreSQL 13.23, localhost-only database access, and inbound port 5432 blocked. Treat these as support statements to verify operationally where possible.
- The source security inspection reported RLS disabled on private.order_admin_audit. This table is not to be migrated; nevertheless, review and remediate the source exposure separately before any future use. Do not expose this table in the replacement.
- Storage object transfer, OTP provider credentials, Talasanj secret, Kavenegar and email provider credentials must be handled as server-side secrets only. Never commit secrets to Git.

## Cutover gates

Do not change the live storefront, admin panel, DNS, production API environment, or Supabase state until all are true:
1. Schema and functions are installed on the destination and tested on PostgreSQL 13.23.
2. Products, categories, quotes, settings and site content match the approved source inventory.
3. All referenced product media is hosted without Supabase Storage dependency.
4. Customer and admin authentication, MFA, session revocation and authorization tests pass.
5. Checkout remains safely disabled until payment integration is explicitly enabled.
6. Backup and restore tests pass, including an off-host backup.
7. Storefront and admin regression tests pass without visual changes.
8. Owner explicitly approves the production connection switch.

## Current execution boundary

The connected tools can inspect the Supabase source and repository, but do not provide direct cPanel/File Manager access. Therefore no claim is made that a database, role, API process, or file has been created on the host. Host deployment will require an authorized cPanel action or a supported hosting connection.

Stage 57: isolated Cloudflare Pages Preview → cPanel Stage API integration contract recorded in `docs/STAGE_57_ISOLATED_PREVIEW_INTEGRATION_CONTRACT.md`. This is documentation only. It defines Preview-only `MAHGOLD_API_ORIGIN`, Stage DB/runtime-role identity checks, fail-closed behavior, smoke-test order, rollback, and explicit authorization boundaries. No Cloudflare, cPanel, DNS, secrets, database, or production settings were changed. Preview remains unconfigured and unverified.


Stage 58: strict cPanel host runtime compatibility gate added in `migration/api-v2/host-runtime-compat.js`, wired into `sharp-host-smoke.js`, and covered by `host-runtime-compat.test.js`. It now enforces Node.js >=22.23.0, positively detected SSE4.2 on Linux x64, and the pinned Sharp libc minimums (glibc >=2.28 / musl >=1.2.5), failing closed on unknown values. See `docs/STAGE_58_HOST_RUNTIME_COMPATIBILITY_GATE.md`. CI was started for the change; final status is pending. Actual cPanel compatibility remains unverified.

Stage 59: added a deterministic Stage deployment allowlist and SHA-256 manifest generator in `migration/api-v2/stage-deploy-manifest.js`, five safety tests, `npm run stage:manifest`, and a CI validation step. The manifest follows the runtime dependency closure from `app.js`, includes referenced admin UI assets and npm metadata, and rejects unsafe paths/symlinks or mismatched package-lock metadata. It is an inventory only, not an archive or deployment. See `docs/STAGE_59_STAGE_DEPLOYMENT_MANIFEST.md`.


### Stage 60 — cPanel Passenger operational readiness
- Added `docs/STAGE_60_CPANEL_PASSENGER_OPERATIONAL_READINESS.md` defining the isolated Stage application layout, Node/Passenger checks, private media filesystem requirements, Stage-only restart and rollback, and explicit unverified host facts.
- Source review confirmed `migration/api-v2/package.json` uses `app.js`, `node app.js`, and Node.js `>=22.23.0`; `app.js` consumes the host-provided `PORT` and handles graceful shutdown. No checked-in `.htaccess` or Passenger configuration exists in the repository root.
- No cPanel/Passenger host was accessed. Do not invent Passenger directives or create `tmp/restart.txt`; actual app root, Node executable, environment injection, permissions, private media path, restart semantics, proxy/TLS, and database identity remain unverified.
- CI run 780 failed in three Stage 59 manifest unit tests because their synthetic lockfile fixture omitted the root package's empty dependencies map and Node engine metadata. Corrected the fixture in `migration/api-v2/stage-deploy-manifest.test.js`; CI revalidation is required.
- Browser E2E run 63 passed on commit `4103cd1c726833cb88bc2cf34a47b1227b916fc8`. PostgreSQL non-superuser migration job in run 780 passed; the main Node job failed at the manifest tests, so later workflow steps were skipped.
- Stage 60 is a documentation/source-review milestone only, not host readiness or deployment authorization. Production remains untouched.


### Stage 61 — Reproducible Stage deployment archive
- Built a deterministic allowlist-only USTAR archive from the Stage 59 SHA-256 manifest. It excludes environment files, node_modules, tests, media, backups, logs, customer/order/auth data and the storefront bundle.
- PostgreSQL/Node CI run 47387242804 passed and uploaded `mahgold-stage-deployment`. This was archive generation and integrity verification, not host deployment.
- See `docs/STAGE_61_REPRODUCIBLE_STAGE_DEPLOYMENT_ARCHIVE.md`.

### Stage 62 — Extracted package install and runtime rehearsal
- CI run 47388730028 passed both PostgreSQL/Node jobs.
- Clean install from the extracted archive installed 94 packages. Sharp/libvips 8.17.3 performed a synthetic WebP encode.
- Extracted API liveness/readiness returned HTTP 200 against disposable CI PostgreSQL 13; `/admin` redirected with 302 and admin HTML/JS returned 200.
- Archive had 34 members and 286,720 bytes; artifact `mahgold-stage-deployment` uploaded with seven-day retention. No host or Production access occurred.
- See `docs/STAGE_62_ISOLATED_PACKAGE_INSTALL_REHEARSAL.md`.

### Stage 63 — Archive and package security hardening
- USTAR headers are preflighted before extraction. Only regular files with safe unique relative paths, valid checksums and complete payloads are accepted. Symlink, hardlink, device, FIFO, directory, extension records, traversal, duplicate entries, corrupt checksums and truncated streams are rejected.
- Runtime manifest rejects undeclared external CommonJS dependencies and selected high-confidence embedded credential patterns. It includes directly served nested admin assets in the manifest closure.
- CI run 47390211935 passed both PostgreSQL/Node jobs on commit `e70ce2ea74f390f900b9752c3fa85238d2c3f30a`: 236 Node tests passed, including archive-security and manifest regressions; non-superuser migration job passed.
- Browser E2E run 47390211793 passed 4/4 Chromium tests, including admin entry redirect, content-editor MFA/CSRF flow and payment-disabled check.
- The credential scanner is heuristic, not a guarantee that every possible secret is absent. The manifest parser recognizes literal CommonJS `require()` and literal `path.join(__dirname,...)` asset references; computed/dynamic loading needs explicit review and allowlist coverage.
- The USTAR validator intentionally supports the narrow format emitted by the project package builder; it is not a general-purpose TAR parser.

### Stage 64 — Final migration readiness
- Consolidated verified CI evidence and outstanding cutover prerequisites in `docs/STAGE_64_FINAL_MIGRATION_READINESS.md`.
- **Final disposition: NOT READY FOR PRODUCTION CUTOVER.** Repository and disposable CI validation passed; separate Preview host, actual cPanel/Passenger validation, private media filesystem, authorized sanitized export, real Stage data/media restore, off-host backup/RPO/RTO evidence, deployed Preview E2E and explicit owner approval remain outstanding.
- Keep `main`, the published storefront, Supabase, Cloudflare Production configuration, DNS, secrets and payment activation unchanged.
