-- Mahgold migration verification (READ-ONLY)
-- Run in Supabase SQL Editor only after applying the two migrations to a TEST project.
-- This script performs SELECTs only; it does not change schema or data.

WITH expected_admin_policies(tablename, policyname, expected_expression_column) AS (
  VALUES
    ('categories','Basic admins delete categories','qual'),
    ('categories','Basic admins insert categories','with_check'),
    ('categories','Basic admins update categories','both'),
    ('products','Admins delete products','qual'),
    ('products','Admins insert products','with_check'),
    ('products','Admins update products','both'),
    ('products','Authenticated can read active products or admin products','qual'),
    ('site_content','Basic admins delete site content','qual'),
    ('site_content','Basic admins insert site content','with_check'),
    ('site_content','Basic admins update site content','both'),
    ('store_settings','Admins insert store settings','with_check'),
    ('store_settings','Admins update store settings','both'),
    ('orders','Admins can manage archived state of paid orders','both'),
    ('orders','Admins can update orders','both'),
    ('orders','Customers can read own orders','qual'),
    ('order_items','Customers can read own order items','qual')
),
policy_checks AS (
  SELECT e.tablename, e.policyname,
    CASE
      WHEN p.policyname IS NULL THEN 'FAIL: policy missing'
      WHEN e.expected_expression_column = 'qual'
        AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%'
        AND e.policyname NOT LIKE 'Customers can read%'
        THEN 'FAIL: admin predicate is not AAL2'
      WHEN e.expected_expression_column = 'with_check'
        AND coalesce(p.with_check,'') NOT LIKE '%zarin_is_admin()%'
        THEN 'FAIL: WITH CHECK is not AAL2'
      WHEN e.expected_expression_column = 'both'
        AND (coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%'
          OR coalesce(p.with_check,'') NOT LIKE '%zarin_is_admin()%')
        THEN 'FAIL: USING/WITH CHECK is not AAL2'
      WHEN e.tablename = 'orders'
        AND e.policyname = 'Customers can read own orders'
        AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%'
        THEN 'FAIL: admin exception is not AAL2'
      WHEN e.tablename = 'order_items'
        AND e.policyname = 'Customers can read own order items'
        AND coalesce(p.qual,'') NOT LIKE '%zarin_is_admin()%'
        THEN 'FAIL: admin exception is not AAL2'
      ELSE 'PASS'
    END AS result
  FROM expected_admin_policies e
  LEFT JOIN pg_policies p
    ON p.schemaname='public'
   AND p.tablename=e.tablename
   AND p.policyname=e.policyname
),
category_check AS (
  SELECT 'products' AS tablename, 'products_category_check' AS policyname,
    CASE WHEN pg_get_constraintdef(c.oid) LIKE '%نیم ست%'
      THEN 'PASS: half-set category is allowed'
      ELSE 'FAIL: half-set category missing'
    END AS result
  FROM pg_constraint c
  JOIN pg_class t ON t.oid=c.conrelid
  JOIN pg_namespace n ON n.oid=t.relnamespace
  WHERE n.nspname='public' AND t.relname='products'
    AND c.conname='products_category_check'
),
public_read_checks AS (
  SELECT p.tablename, p.policyname,
    CASE WHEN p.qual='true' THEN 'PASS' ELSE 'REVIEW: public read predicate changed' END AS result
  FROM pg_policies p
  WHERE p.schemaname='public'
    AND p.policyname IN ('Anyone can view categories','Public can read active products','Public can read site content','Public can read store settings')
)
SELECT * FROM policy_checks
UNION ALL SELECT * FROM category_check
UNION ALL SELECT * FROM public_read_checks
ORDER BY tablename, policyname;

-- Confirm the migrations are recorded in the test project's migration history:
-- SELECT version FROM supabase_migrations.schema_migrations
-- WHERE version IN ('20261130100000','20261130103000');
