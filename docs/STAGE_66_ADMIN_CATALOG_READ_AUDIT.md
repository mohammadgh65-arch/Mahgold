# Stage 66 — Admin catalog read and API contract reconciliation

Date: 2026-12-09  
Branch: `mahgold-independent-backend-migration`  
Audited branch commit: `14e2658a64f65ad34f3930d41d54b8429a5d4270`

## Result

**The Stage 65 admin catalog-read gate is already implemented in the current branch snapshot and passes the available CI checks.** The Stage 65 note stating that `GET /api/admin/products` and `GET /api/admin/categories` are not mounted is stale relative to this audited commit. This document supersedes that specific outstanding item; it does not claim that cPanel deployment or Stage runtime verification is complete.

## Verified API behavior

- `GET /api/admin/products` and `GET /api/admin/categories` are mounted in `migration/api-v2/admin-business.js`.
- Both routes require an authenticated administrator session and a valid CSRF header.
- Product reads are limited to the four approved categories: انگشتر, گردنبند, دستبند, النگو. Optional category filtering rejects values outside that allow-list.
- Product and category reads support `active=all|active|inactive`, bounded pagination (`limit` 1–100 and `offset` 0–10000), deterministic ordering, and a `has_more` indicator.
- Product response fields are explicitly projected. They include the operational catalog fields needed by the administrator editor and exclude unrelated internal financial columns, customer data, and audit payloads.
- Category responses are explicitly projected and limited to the four approved category names.
- Unknown query parameters and invalid filters are rejected before the catalog query executes.

## Verified administrator UI

- `/admin` redirects to `/admin/catalog`.
- The catalog workspace is served from the package-local `admin-catalog.html`, `admin-catalog.css`, and `admin-catalog.js` files.
- The UI loads product and category lists from the protected GET endpoints, supports active/inactive product filtering and bounded product paging, and edits the approved catalog fields.
- Product/category writes request fresh scoped MFA proofs and use manual-only product pricing. This audit does not enable automatic pricing or payment.

## Contract and test evidence

The successful GitHub Actions run `48280968508` on the audited commit reported:

- Main Node/PostgreSQL test suite: **266 passed, 0 failed**.
- Admin catalog API tests cover session + CSRF protection, allow-listed product projection, inactive rows, invalid filters, bounded pagination, and category allow-list behavior.
- Admin catalog UI tests confirm the catalog page/assets are mounted and that the UI uses the protected list routes and MFA-gated write endpoints.
- API route inventory tests: **3 passed, 0 failed**.
- OpenAPI 3.1 tests passed for mounted router operation coverage, request schemas/security headers, conditional route boundaries, and the four-category contract.
- The same workflow's isolated package rehearsal passed health/readiness checks against disposable CI PostgreSQL 13. It did not access the hosting account or Production.

## Boundaries and remaining gates

This is a read-only source and CI audit. No SQL migration was added or executed, no real database was queried or changed, and no cPanel, Cloudflare, DNS, production storefront, Supabase, customer/order/payment data, or secret was accessed or changed.

The following remain separate operational gates and are not cleared by this audit:

1. Verify the installed Stage application root and deployed package match the reviewed branch artifact.
2. Verify active cPanel Passenger environment values and the actual Node/Sharp runtime.
3. Verify private media storage resolves outside the Stage web root with effective ownership and permissions.
4. Verify Stage API hostname isolation and actual host-to-Stage database identity.
5. Complete a real isolated Stage backup/restore and deployed-host browser/API checks before any frontend cutover.

**Decision:** admin catalog read/API contract gate = **PASS in source + CI**. Actual Stage host deployment/readiness = **UNVERIFIED**. Production remains out of scope; payment remains disabled.
