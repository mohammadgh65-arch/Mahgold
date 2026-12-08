# Stage 65 — Category API boundary audit

Date: 2026-12-08  
Branch: `mahgold-independent-backend-migration`  
Code/test checkpoint: `b3c5695731c8b379486ce9fb9c3657e56d3b9a67`

## Scope

Read-only source audit of mounted API routes, database grants and SECURITY DEFINER mutation functions, category/product tests, API inventory and OpenAPI. All SQL integration execution remained inside disposable PostgreSQL 13.23 CI.

## Verified route and privilege boundary

| Surface | Routes | Enforcement |
|---|---|---|
| Public categories | `GET /api/categories` | Active rows only; SQL name filter is exactly the four approved categories |
| Public products | `GET /api/products` | Active rows only; SQL filter is exactly four approved categories; invalid category query returns 400 before DB access |
| Admin product writes | `POST/PATCH /api/admin/products` | Admin session, CSRF, scoped MFA proof; explicit manual pricing only; four-category allow-list |
| Admin category writes | `POST/PATCH /api/admin/categories` | Admin session, CSRF, scoped MFA proof; four names and canonical slugs |

The runtime API role has no direct INSERT/UPDATE/DELETE grants on `public.products` or `public.categories`. Product/category writes use narrowly scoped SECURITY DEFINER functions. Customer cart/checkout and guest checkout resolve products by ID and do not provide category mutation operations. Unimplemented API routes fall through to HTTP 501.

## Finding fixed

Migration 013 previously validated category names against the approved four and checked slug syntax, but did not bind each name to its canonical slug at the database-function boundary. A direct caller with execute permission could therefore submit a mismatched slug while bypassing Express.

The function now enforces these exact pairs:

- انگشتر → `rings`
- گردنبند → `necklaces`
- دستبند → `bracelets`
- النگو → `bangles`

The PostgreSQL regression invokes the function under `mahgoldi_mahgold_api` and verifies that `انگشتر/ring-products` is rejected. The rename guard fixture now uses the canonical target slug. OpenAPI product/category schemas and the public product category query declare the same four-category enum; product writes require `pricing_mode: manual`.

## Validation evidence

- PostgreSQL workflow #886 / run ID `48042208432`: both `pg13-and-node-tests` and `pg13-non-superuser-migration` passed on exact SHA `b3c5695731c8b379486ce9fb9c3657e56d3b9a67`.
- Browser workflow #271 / run ID `48042208378`: Chromium admin/payment-safety E2E passed on the same SHA.
- Historical internal repricing of all 11 legacy categories remains covered by PG13 run `48038229051`; the internal list was not narrowed or exposed.

## Explicitly not complete

No `GET /api/admin/products` or `GET /api/admin/categories` route is currently mounted. The admin router implements writes but not catalog list/read projections. The independent admin entry currently redirects to the site-content editor. Therefore a complete admin product/category browse-edit workflow is not ready for frontend cutover.

## Next gate

Design and test a protected admin catalog read projection with:
- active and inactive product visibility for admins;
- only the four approved category values;
- strict field allow-list excluding financial internals and secrets;
- bounded pagination and deterministic ordering;
- admin session and CSRF protections;
- matching OpenAPI and route-inventory tests.

Do not reuse the public catalog projection as a substitute for admin reads. Do not enable automatic pricing or checkout. No real Stage/production database, host, Cloudflare, DNS, Supabase, payment, customer/order data, or storefront visual code was changed.
