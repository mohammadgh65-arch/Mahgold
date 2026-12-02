# Source Schema and Business Logic Inventory

Read-only extraction from the connected Mahgold Supabase database. This document records observed structures and behavior for the independent PostgreSQL 13 implementation. It does not apply or authorize any database change.

## Important current observations

- `public.store_admins` currently reports **0 rows** (the earlier inventory had a conflicting count). Do not assume an administrator can be imported from this table. Recreate an admin only after the owner independently verifies the intended identity.
- Current source counts returned during this inspection: products 21, categories 6, market_quotes 7, store_settings 1, site_content 1, profiles 3, customer_cart_items 1, orders 2, order_items 2, order_status_events 4, inventory_reservations 2, private.order_request_limits 1, private.order_admin_audit 0. Counts are snapshots and must be rechecked before any export.
- **Critical source security finding:** RLS is disabled on `private.order_admin_audit`. Supabase's database advisor reports that this can expose all rows to anon/authenticated roles. This table is excluded from migration. The source issue has not been changed. The owner should review it separately; do not blindly enable RLS without defining the intended policies.

## Observed table structures

### Catalog and store content

- `public.products`: UUID PK; name, category, description, image_url, weight_grams, karat, price_toman, pricing_mode, markup_percent, stock, is_active, created_at, updated_at, tag, labor_mode, labor_value, seller_profit_percent, commission_percent, vat_percent, attributes JSONB. Checks enforce nonnegative weight/price/markup/stock, karat in (0,24], pricing_mode in manual/auto, labor_mode in percent/per_gram/fixed, and a finite category allow-list.
- `public.categories`: UUID PK; name UNIQUE, slug, description, icon, sort_order, is_active, created_at.
- `public.market_quotes`: identity bigint PK; symbol UNIQUE, title, price_toman, source, observed_at, is_live, created_at, provider_updated_at. Price must be nonnegative; observed_at has a descending index.
- `public.store_settings`: singleton integer PK constrained to id=1; store_name, currency, default_markup_percent, price_provider_status, updated_at. Provider status allow-list: not_configured/connected/stale/error.
- `public.site_content`: singleton integer PK constrained to id=1; content JSONB, updated_at, updated_by. Existing updated_by FK references Supabase auth and must be redesigned for the independent admin identity.

### Identity and cart

- `public.profiles`: PK id currently FK to auth.users; full_name, phone, role, avatar_url, created_at, updated_at, preferred_auth_method, phone_verified_at. Role allow-list customer/admin; auth method email/phone. Rebuild identities independently; do not copy Supabase auth credentials or sessions.
- `public.store_admins`: user_id PK/FK to auth.users, created_at. Current observed row count is zero. Rebuild only after owner verifies the admin identity.
- `public.customer_cart_items`: UUID PK; user_id currently FK to auth.users, product_id FK to products, quantity 1..99, created_at, updated_at; unique(user_id, product_id). Start with empty carts and bind ownership to the new account/session model.

### Orders (schema may be recreated empty only)

- `public.orders`: UUID PK; identity bigint order_number UNIQUE; customer_name/phone/email, shipping_address, customer_note, status, currency, subtotal_toman, shipping_toman, total_toman, payment_provider/reference, paid_at, created_at/updated_at, customer_id currently FK to auth.users, idempotency_key/fingerprint/response, archived_at/by, deleted_at/by. Status allow-list includes pending, awaiting_payment, paid, processing, shipped, completed, cancelled, payment_failed. Money fields have nonnegative checks. Idempotency key has a partial unique index. Supabase auth foreign keys must be replaced with new internal identity references.
- `public.order_items`: UUID PK; order_id FK, optional product_id FK (ON DELETE SET NULL), product snapshot fields, quantity, unit_price_toman, line_total_toman, pricing_mode, gold/labor/profit/commission/VAT breakdown fields and JSONB pricing_breakdown. Checks include quantity positive, nonnegative prices, and line_total = unit_price * quantity.
- `public.order_status_events`: UUID PK; order_id FK, status, note, created_at; indexed by order_id and created_at DESC.
- `public.inventory_reservations`: UUID PK; order_id/product_id FKs, quantity, status, expires_at, created_at, updated_at; status allow-list reserved/consumed/released/expired; quantity positive; expiry after creation; unique(order_id, product_id).
- `private.order_request_limits`: ip_hash PK, window_start, request_count positive, updated_at. Do not copy the existing rate-limit row.
- `private.order_admin_audit`: identity bigint PK, order_id, order_number, action, actor_id, occurred_at; action constrained to deleted_cancelled. Do not migrate; redesign as private audit storage if required.

## Observed indexes

- products: PK(id), active/category index.
- categories: PK(id), unique(name).
- market_quotes: PK(id), unique(symbol), observed_at DESC.
- store_settings/site_content: singleton PK indexes; site_content has updated_by index.
- profiles/store_admins: PK indexes.
- customer_cart_items: PK, product_id, user_id, unique(user_id, product_id).
- orders: PK, unique(order_number), partial unique idempotency key, created_at/status/customer-created indexes, archived/deleted admin list indexes and archived_by/deleted_by indexes.
- order_items: PK, order_id and product_id indexes.
- order_status_events: PK, (order_id, created_at DESC).
- inventory_reservations: PK, unique(order_id, product_id), expiry and product/status/expiry indexes.
- private tables: primary-key indexes only.

## Business logic to reimplement in the independent API/database

### Product pricing

- Automatic pricing is restricted to decorative jewelry categories, not bullion/coins/bars.
- Auto pricing requires positive weight, valid karat <=24, and nonnegative labor/profit/commission inputs.
- The gold_18k quote must be positive, have observed_at within the last 5 minutes (with 1 minute future tolerance), and have consistent source/is_live flags: manual source must be non-live; non-manual source must be live.
- Formula observed in the database:
  - gold base = weight × 18k rate × (karat / 18)
  - labor = weight × labor_value for per_gram; labor_value for fixed; otherwise gold base × labor_value / 100
  - seller profit = (gold base + labor) × seller_profit_percent / 100
  - commission = (gold base + labor + profit) × commission_percent / 100
  - VAT = 10% of labor + profit + commission
  - final price = rounded sum of base + labor + profit + commission + VAT
- Quote changes can refresh all auto-priced product prices, using the same category and freshness/source rules.
- Financial price fields and default markup changes required AAL2 in the source. In the independent system, enforce a fresh admin step-up/MFA check in the API, not Supabase JWT claims.

### Order safety and lifecycle

- Source trigger blocks every attempt to set status=paid until a real gateway is enabled and verified. Preserve this fail-closed invariant.
- Source status transitions observed: pending -> awaiting_payment/cancelled/payment_failed; awaiting_payment -> cancelled/payment_failed; paid -> processing; processing -> shipped; shipped -> completed. The paid state remains unreachable while payments are disabled.
- Cancelled/payment_failed transitions release reserved inventory.
- Status changes create customer-visible status history.
- Paid orders are protected from edits to financial/status data; only archive/soft-delete metadata may change under the source guard.
- Profile role assignment is guarded: user-created profiles always become customers; clients cannot self-promote.
- All these rules must be enforced by server-side API authorization and transactional PostgreSQL logic, not trusted to browser input.

## Trigger inventory observed

- market_quotes: refresh automatic product prices after insert or update of price_toman/observed_at/is_live.
- orders: paid-order archive guard; block unverified paid status; enforce allowed status transitions; record status history; update updated_at.
- products: update updated_at; calculate auto price; require MFA/step-up for price configuration changes.
- profiles: prevent client role escalation.
- store_settings: update updated_at; require MFA/step-up for financial setting changes.

## PostgreSQL 13 implementation cautions

- Use standard identity columns supported by PostgreSQL 13.
- Do not use PostgreSQL 15+ security-invoker view syntax.
- Rebuild foreign keys currently targeting auth.users against the new internal users/customers/admins tables.
- Keep orders/order_items/status events/reservations empty at initial migration.
- Keep audit/rate-limit data empty and private.
- Implement pricing and order logic only after API source/routes have been reconciled; do not infer missing routines from trigger names alone.
- This inventory is not yet a complete executable DDL: exact nullability/defaults/constraint definitions and all function dependencies must be reviewed in the SQL migration draft before applying it to the host.
