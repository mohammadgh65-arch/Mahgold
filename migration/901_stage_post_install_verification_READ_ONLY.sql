-- MAHGOLD STAGE POST-INSTALL VERIFICATION — READ ONLY
-- Run only against mahgoldi_mahgold_stage as mahgoldi after the installer.
-- This file contains SELECT statements only. It does not modify schema or data.
-- There is no migration-ledger table in migrations 001-021; completion is inferred
-- from the expected schema objects created by the reviewed migration set.

-- 1) Connection and role context
SELECT
  current_database() AS database_name,
  session_user,
  current_user,
  current_setting('server_version') AS postgres_version,
  (SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname=current_database()) AS database_owner,
  pg_has_role(session_user, 'mahgoldi_mahgold_stage', 'MEMBER') AS login_is_owner_member,
  pg_has_role('mahgoldi_mahgold_api', 'mahgoldi_mahgold_stage', 'MEMBER') AS api_is_owner_member;

-- 2) Schema and object counts / ownership
SELECT
  n.nspname AS schema_name,
  c.relkind,
  count(*) AS object_count,
  count(*) FILTER (WHERE c.relowner = 'mahgoldi_mahgold_stage'::regrole) AS owner_role_count,
  count(*) FILTER (WHERE c.relowner <> 'mahgoldi_mahgold_stage'::regrole) AS other_owner_count
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname IN ('public', 'mahgold_private')
  AND c.relkind IN ('r','p','v','m','S','f')
GROUP BY n.nspname, c.relkind
ORDER BY n.nspname, c.relkind;

-- 3) Routine counts / ownership
SELECT
  n.nspname AS schema_name,
  count(*) AS routine_count,
  count(*) FILTER (WHERE p.proowner = 'mahgoldi_mahgold_stage'::regrole) AS owner_role_count,
  count(*) FILTER (WHERE p.proowner <> 'mahgoldi_mahgold_stage'::regrole) AS other_owner_count
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname IN ('public', 'mahgold_private')
GROUP BY n.nspname
ORDER BY n.nspname;

-- 4) Critical expected objects from migrations 001-021
WITH expected(object_name, object_kind, present) AS (
  SELECT x.object_name, x.object_kind,
    CASE x.object_kind
      WHEN 'table' THEN to_regclass(x.object_name) IS NOT NULL
      WHEN 'function' THEN EXISTS (
        SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid=p.pronamespace
        WHERE n.nspname='mahgold_private' AND p.proname=x.object_name
      )
      WHEN 'schema' THEN to_regnamespace(x.object_name) IS NOT NULL
    END
  FROM (VALUES
    ('mahgold_private','schema'),
    ('public.app_users','table'),
    ('public.products','table'),
    ('public.orders','table'),
    ('public.order_items','table'),
    ('public.store_settings','table'),
    ('public.site_content','table'),
    ('mahgold_private.auth_otps','table'),
    ('mahgold_private.auth_sessions','table'),
    ('mahgold_private.admin_mfa_factors','table'),
    ('mahgold_private.media_upload_audit','table'),
    ('mahgold_private.media_delete_audit','table'),
    ('mahgold_private.admin_login_credentials','table'),
    ('admin_list_orders','function'),
    ('admin_list_media','function'),
    ('admin_get_media','function'),
    ('admin_delete_media','function'),
    ('get_public_media_metadata','function'),
    ('record_media_upload','function'),
    ('admin_save_public_store_name','function')
  ) AS x(object_name, object_kind)
)
SELECT object_kind, object_name, present
FROM expected
ORDER BY object_kind, object_name;

-- 5) Least-privilege checks
SELECT
  has_schema_privilege('mahgoldi_mahgold_api','public','USAGE') AS api_public_usage,
  has_schema_privilege('mahgoldi_mahgold_api','public','CREATE') AS api_public_create,
  has_schema_privilege('mahgoldi_mahgold_api','mahgold_private','USAGE') AS api_private_usage,
  has_schema_privilege('mahgoldi_mahgold_api','mahgold_private','CREATE') AS api_private_create,
  EXISTS (
    SELECT 1 FROM pg_namespace n,
         LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
    WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE'
  ) AS public_role_public_create,
  has_database_privilege('mahgoldi_mahgold_api',current_database(),'CONNECT') AS api_database_connect;

-- 6) Extension and core crypto status
SELECT
  EXISTS (SELECT 1 FROM pg_extension WHERE extname='pgcrypto') AS pgcrypto_installed,
  encode(sha256(convert_to('abc','UTF8')),'hex') =
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' AS core_sha256_ok,
  gen_random_uuid() IS NOT NULL AS core_uuid_ok;

-- 7) Data safety: row counts only (no customer data is displayed)
SELECT
  (SELECT count(*) FROM public.app_users) AS app_users_rows,
  (SELECT count(*) FROM public.products) AS products_rows,
  (SELECT count(*) FROM public.orders) AS orders_rows,
  (SELECT count(*) FROM public.order_items) AS order_items_rows,
  (SELECT count(*) FROM public.market_quotes) AS market_quotes_rows;
