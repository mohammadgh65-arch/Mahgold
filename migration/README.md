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

### Next
- Stage 48E: browser E2E in a separate preview environment. Initial repository inspection found no Playwright/Puppeteer dependency or browser-test script in `migration/api-v2/package.json`; the current test command is Node's built-in test runner. Select/add an open-source browser runner on the development branch, then exercise the independent preview only. Do not point tests at the published storefront.
- Stages 49–56: remain pending. Work is limited to the approved sequence for infrastructure/host verification, storage, backup and restore, security hardening, data transfer/reconciliation, rehearsal and eventual cutover gates. Production cutover still requires separate explicit owner approval.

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