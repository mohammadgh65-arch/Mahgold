-- Mahgold migration verification (READ-ONLY)
-- Run ONLY against a disposable TEST project after applying both migrations.
-- This script uses SELECTs only; it does not change schema or data.

WITH expected_admin_policies(tablename, policyname, expression_mode) AS (
  VALUES
    ('categories','Basic admins delete categories','USING'),
    ('categories','Basic admins insert categories','CHECK'),
    ('categories','Basic admins update categories','BOTH'),
    ('products','Admins delete products','USING'),
    ('products','Admins insert products','CHECK'),
    ('products','Admins update products','BOTH'),
    ('products','Authenticated can read active products or admin products','ADMIN_READ'),
    ('site_content','Basic admins delete site content','USING'),
    ('site_content','Basic admins insert site content','CHECK'),
    ('site_content','Basic admins update site content','BOTH'),
    ('store_settings','Admins insert store settings','CHECK'),
    ('store_settings','Admins update store settings','BOTH'),
    ('orders','Admins can manage archived state of paid orders','BOTH'),
    ('orders','Admins can update orders','BOTH'),
    ('orders','Customers can read own orders','CUSTOMER_ADMIN'),
    ('order_items','Customers can read own order items','CUSTOMER_ADMIN')
),
admin_policy_results AS (
  SELECT e.tablename, e.policyname,
    CASE
      WHEN p.policyname IS NULL THEN 'FAIL: expected policy is missing'
      WHEN e.expression_mode='USING' AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%' THEN 'FAIL: USING lacks AAL2 helper'
      WHEN e.expression_mode='CHECK' AND coalesce(p.with_check,'') NOT LIKE '%zarin_is_admin()%' THEN 'FAIL: WITH CHECK lacks AAL2 helper'
      WHEN e.expression_mode='BOTH' AND (coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%' OR coalesce(p.with_check,'') NOT LIKE '%zarin_is_admin()%') THEN 'FAIL: USING/WITH CHECK lacks AAL2 helper'
      WHEN e.expression_mode='ADMIN_READ' AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%' THEN 'FAIL: admin read path lacks AAL2 helper'
      WHEN e.expression_mode='CUSTOMER_ADMIN' AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%' THEN 'FAIL: admin exception lacks AAL2 helper'
      ELSE 'PASS'
    END AS result
  FROM expected_admin_policies e
  LEFT JOIN pg_policies p ON p.schemaname='public' AND p.tablename=e.tablename AND p.policyname=e.policyname
),
expected_public_policies(tablename, policyname, expected_qual) AS (
  VALUES
    ('categories','Anyone can view categories','true'),
    ('products','Public can read active products','is_active = true'),
    ('site_content','Public can read site content','true'),
    ('store_settings','Public can read store settings','true')
),
public_policy_results AS (
  SELECT e.tablename, e.policyname,
    CASE
      WHEN p.policyname IS NULL THEN 'FAIL: public read policy missing'
      WHEN e.expected_qual='true' AND coalesce(p.qual,'')<>'true' THEN 'FAIL: public read predicate changed'
      WHEN e.expected_qual='is_active = true' AND coalesce(p.qual,'') NOT LIKE '%is_active = true%' THEN 'FAIL: active-product public read predicate changed'
      ELSE 'PASS'
    END AS result
  FROM expected_public_policies e
  LEFT JOIN pg_policies p ON p.schemaname='public' AND p.tablename=e.tablename AND p.policyname=e.policyname
),
category_constraint_result AS (
  SELECT 'products'::text AS tablename, 'products_category_check'::text AS policyname,
    CASE
      WHEN c.oid IS NULL THEN 'FAIL: category constraint missing'
      WHEN pg_get_constraintdef(c.oid) NOT LIKE '%نیم ست%' THEN 'FAIL: half-set category not included'
      ELSE 'PASS'
    END AS result
  FROM (VALUES (1)) seed(n)
  LEFT JOIN pg_constraint c ON c.conname='products_category_check' AND c.conrelid='public.products'::regclass
)
SELECT * FROM admin_policy_results
UNION ALL SELECT * FROM public_policy_results
UNION ALL SELECT * FROM category_constraint_result
ORDER BY tablename, policyname;

-- Verify migration history in the TEST project's migration registry:
-- SELECT version FROM supabase_migrations.schema_migrations
-- WHERE version IN ('20261130100000','20261130103000');
