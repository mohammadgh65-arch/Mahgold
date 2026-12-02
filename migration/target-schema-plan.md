# Mahgold Target Schema Build Plan

Status: schema design only. This is not executable SQL and has not been applied to any database.

## Target runtime

- PostgreSQL 13.23 on the existing cPanel host.
- Node.js API is the only application writer.
- Runtime role: least privilege, no ownership, DDL, role creation, TRUNCATE, or broad inherited grants.
- Separate owner/migration role for schema installation and upgrades.
- Connection pool starts at 10 connections; tune only after observing actual load.
- SQL must remain compatible with PostgreSQL 13.

## Table disposition

| Source table | Destination disposition | Data policy |
|---|---|---|
| public.products | Migrate | Copy current catalog rows; preserve identifiers and product pricing/stock metadata after column-level mapping. |
| public.categories | Migrate | Copy current categories and ordering/visibility metadata. |
| public.market_quotes | Migrate then refresh | Copy quote history/current state needed by the storefront; refresh live values from Talasanj after deployment. |
| public.store_settings | Migrate | Copy non-secret storefront settings only; do not copy credentials or provider secrets. |
| public.site_content | Migrate | Copy content; externally hosted Unsplash URLs may remain unless separately approved for self-hosting. |
| public.profiles | Rebuild selectively | Do not copy Supabase auth identity linkage or credentials. Create independent profile records only as part of new account onboarding. |
| public.store_admins | Rebuild selectively | Recreate authorized admin membership manually after independent admin identity and MFA setup. Verify source membership before any mapping. |
| public.customer_cart_items | Do not migrate | Start with empty carts; customer identities are being rebuilt. |
| public.orders | Empty schema only | Do not import test orders. Checkout remains disabled. |
| public.order_items | Empty schema only | Do not import test line items. |
| public.order_status_events | Empty schema only | Do not import test history. |
| public.inventory_reservations | Empty schema only | Do not import test reservations. |
| private.order_admin_audit | Do not migrate | Recreate a private audit design only if needed; never expose through public API. |
| private.order_request_limits | Do not migrate | Create fresh rate-limit state in the independent system; no historical rows. |

Observed source counts in the earlier read-only inspection are historical snapshots, not migration guarantees: products 21, categories 6, market_quotes 7, store_settings 1, site_content 1. Recount immediately before any approved export.

## Required schema groups

1. Catalog: products, categories, market_quotes.
2. Store configuration/content: store_settings, site_content.
3. Independent identity: customers, customer_profiles, admin identities, admin MFA factors, sessions, OTP challenges, recovery records.
4. Cart: customer_cart_items with strict ownership checks.
5. Orders: orders, order_items, order_status_events, inventory_reservations. Create empty and keep checkout disabled until separately approved.
6. Private operations: audit events, rate-limit counters, idempotency keys, provider sync status.

Exact column definitions, constraints, indexes, foreign keys, triggers, and data transformations must be derived from a fresh source schema export. Do not infer them from table names or row counts.

## PG13 compatibility and safety gates

- Avoid PostgreSQL 15+ syntax and features, including security-invoker views.
- Use explicit transactions for multi-row catalog migration.
- Validate all foreign keys and uniqueness constraints before importing data.
- Store media outside Supabase Storage and rewrite every product image URL before cutover.
- Do not copy Supabase Auth hashes, sessions, refresh tokens, JWTs, MFA factors, or user UUIDs as proof of identity.
- Do not grant the runtime role table ownership or schema CREATE privileges.
- Never grant TRUNCATE or broad DELETE privileges to the runtime role.
- Payment state must be server-controlled. With payments disabled, no API route or SQL path may set an order to paid.
- Test backup restore on a separate database before production approval.

## Next implementation prerequisite

Obtain a fresh schema-only export of the source application tables (excluding auth secrets and all order/test data), plus the complete current Node API source. Then produce and review PostgreSQL 13 DDL and data-mapping scripts. Nothing in this document authorizes changes to the live host or Supabase project.
