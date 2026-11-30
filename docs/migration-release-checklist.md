# Mahgold migration release checklist

This checklist is for the isolated migration branch only. Do not apply either migration to production until a separate test database is available and the full verification passes.

## Preflight (read-only)

1. Confirm the target project ref and branch; production project is `nzvvvpbwavaodhxrnkdr`.
2. Inspect the live `products_category_check` constraint. Its current allowed values omit `نیم ست`; the migration must preserve every existing value and add only that category.
3. Inspect all policies on `categories`, `products`, `site_content`, `store_settings`, `orders`, and `order_items`. Confirm public read policies and customer ownership policies remain intact.
4. Confirm `public.zarin_is_admin()` checks both JWT AAL2 and membership in `store_admins`.
5. Confirm `zarin_is_admin_basic()` remains unchanged; the paid-order guard uses it.

## Test environment requirements

- Use a separate Supabase project/database. Never test product writes, policy changes, or migrations on production.
- The account's free project quota currently prevents creation of another project. Do not pause, delete, or upgrade an existing project without explicit approval.
- Cloudflare preview deployments are connected to production Supabase; use them for visual/read-only review only, not for saving product, settings, content, or orders.

## Apply in test database only

1. Apply `20261130100000_allow_half_set_product_category.sql`.
2. Verify the category constraint includes all previous categories plus `نیم ست`.
3. Apply `20261130103000_require_aal2_for_admin_rls_policies.sql`.
4. Verify policy definitions: admin writes require `zarin_is_admin()`; anonymous reads of active products and public site content/settings remain available; customers can read only their own orders and items; paid-order financial restrictions remain enforced.
5. Test admin CRUD with a verified AAL2 session and confirm a non-AAL2 admin session is denied.
6. Test product create/edit/readback with normal attributes and half-set attributes; verify `half_set_type` is hidden on non-half-set categories and rendered in Persian on half-set details.
7. Test order status and archive operations against the existing allowed transitions and paid-order guard.

## Release gate

- Both migrations pass in the isolated database.
- Product save/readback and storefront display pass.
- RLS positive and negative tests pass.
- Cloudflare preview build succeeds.
- Only then prepare a production change request; production migration still requires explicit user approval.
