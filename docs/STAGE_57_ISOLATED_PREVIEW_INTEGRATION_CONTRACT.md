# Stage 57 — Isolated Preview Integration Contract

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **DESIGN ONLY — NO HOST OR CLOUDFLARE CONFIGURATION CHANGED**

## Objective

Define the minimum safe wiring between a separate Cloudflare Pages Preview deployment and the independent cPanel Stage API. The published `mah-gold.ir` storefront must continue using its existing backend until a separately approved cutover.

This stage does not create a deployment, edit Cloudflare settings, change DNS, upload files to cPanel, or set secrets.

## Component boundaries

| Component | Intended role | Isolation requirement |
|---|---|---|
| Published storefront `https://mah-gold.ir` | Existing customer-facing store | Must not receive Stage API origin or Stage assets |
| Cloudflare Pages Preview | Non-production UI integration target | Use Preview-only environment variables and a separately verified Preview URL |
| cPanel Node app `mahgold-api-stage` | Independent API test target | Must use only the Stage database and Stage secrets |
| PostgreSQL `mahgoldi_mahgold_stage` | Stage data store | Runtime login must be `mahgoldi_mahgold_api`; never owner/superuser |
| Private Stage media directory | Synthetic/test media only initially | Outside web root; never point at published media storage |

The previously documented `api.mah-gold.ir` hostname is not presumed safe for Preview. Its routing and database attachment must be verified before use. Do not select an origin merely because its name contains “api” or “stage”.

## Pages middleware behavior already present

`functions/_middleware.js` proxies `/api/*`, `/admin/*`, and `/media/*` to the origin in `MAHGOLD_API_ORIGIN`. It returns 503 when the variable is missing or malformed, requires HTTPS, rejects embedded credentials, and rejects an origin equal to the current Pages origin. It forwards the path and query string.

Important limitation: the middleware cannot prove that the configured HTTPS host is a Stage service. A syntactically valid Production API origin could still be configured accidentally. Therefore configuration review and an explicit Stage identity check are mandatory before any Preview variable is set.

## Required isolation controls

### A. Preview storefront

- Create/use a distinct Pages Preview deployment, not the production branch/deployment.
- Configure `MAHGOLD_API_ORIGIN` only in the Preview environment, never in Production environment variables.
- Keep the variable unset until the API hostname is confirmed to route exclusively to the cPanel Stage app.
- Confirm the Preview deployment's branch and URL before testing.
- Do not use `mah-gold.ir` as the Preview origin.
- Verify that a missing Preview variable fails closed with 503 for proxied routes.

### B. Stage API

Before starting the Node app, verify through cPanel that:
- application name is `mahgold-api-stage`;
- root is `/home/mahgoldi/mahgold-api-stage`;
- startup file is `app.js`;
- runtime is Node.js 22.23 or compatible;
- source package is exactly the reviewed `migration/api-v2` contents;
- `DATABASE_URL` resolves only to `mahgoldi_mahgold_stage` and authenticates as `mahgoldi_mahgold_api`;
- all required cryptographic secrets exist only in the Stage app environment and are independent random values;
- `ALLOWED_ORIGINS` contains only the exact Preview HTTPS origin after it is known;
- email, Talasanj, guest-scope and media features remain disabled unless separately validated;
- media public reads remain disabled;
- payment remains disabled.

Do not put secret values in GitHub, source files, workflow output, logs, or chat.

### C. API identity checks

After a separately approved Stage-only start:
1. `GET /api/health` must identify the expected service and non-production environment.
2. `GET /api/ready` must return 200; 503 is a hard stop.
3. Independently verify the database identity and role grants without exposing connection details.
4. Confirm the Stage API cannot connect to Production/Supabase and cannot alter production data.
5. Verify admin authentication/MFA and CSRF in Stage only.
6. Confirm no production customer/order/auth data has been imported.
7. Confirm payment is disabled.

Health and readiness responses alone do not prove hostname or database isolation; those must be checked through the host/database control plane.

## Preview smoke-test order

Only after all configuration gates above have been independently confirmed:

1. Request an intentionally unconfigured Preview API route and confirm fail-closed 503.
2. Configure the Preview-only origin to the verified Stage API hostname.
3. Check `/api/health` and `/api/ready` through the Preview proxy.
4. Verify `/admin` redirects to the independent admin editor.
5. Verify catalog read routes return only synthetic/approved Stage records.
6. Verify admin login, MFA, CSRF and role restrictions.
7. Verify media upload/read only with generated synthetic images and a private Stage directory.
8. Verify payment remains unavailable and no order can be marked paid through an unauthorized path.
9. Run browser E2E against the Preview URL and retain redacted evidence.
10. Remove temporary test records and confirm cleanup.

Any unexpected redirect to Production, unexpected customer data, wrong database identity, missing MFA/CSRF, writable public media path, or payment activation is an immediate stop.

## Rollback

- Unset the Preview-only `MAHGOLD_API_ORIGIN` to restore fail-closed 503 behavior.
- Disable/stop only the Stage app if its isolation is uncertain.
- Do not change the production Pages environment, production routes, DNS, or storefront.
- Preserve redacted logs and test evidence; do not capture secrets or customer payloads.

## Authorization boundary

This document is a configuration and test contract only. Actual cPanel inspection, Stage app upload/restart, Pages Preview environment configuration, DNS changes, secret provisioning, and Stage database changes each require separate explicit authorization. Production remains out of scope.

## Exit criteria

Stage 57 is complete only when an isolated Preview deployment has been tested end-to-end against the verified Stage API and Stage database, with payment disabled and no Production dependencies. Repository CI alone cannot satisfy this gate.
