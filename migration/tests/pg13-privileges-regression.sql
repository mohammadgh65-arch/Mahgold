-- Runtime privilege assertions for the PostgreSQL 13 disposable CI database.
-- Run after 001, 002, and 003 migrations. This file performs no writes.
\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'mahgoldi_mahgold_stage'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_stage role attributes are unsafe';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'mahgoldi_mahgold_api'
      AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api role attributes are unsafe';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = 'mahgoldi_mahgold_api'::regrole
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api unexpectedly inherits another role';
  END IF;

  IF NOT has_schema_privilege('mahgoldi_mahgold_api', 'public', 'USAGE')
     OR NOT has_schema_privilege('mahgoldi_mahgold_api', 'mahgold_private', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime role is missing required schema USAGE';
  END IF;

  -- Explicitly reject direct CREATE, including on the private schema.
  IF has_schema_privilege('mahgoldi_mahgold_api', 'public', 'CREATE')
     OR has_schema_privilege('mahgoldi_mahgold_api', 'mahgold_private', 'CREATE')
THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has schema CREATE';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
    WHERE n.nspname IN ('public', 'mahgold_private')
      AND a.grantee = 0
      AND a.privilege_type = 'CREATE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC unexpectedly has schema CREATE';
  END IF;

  IF NOT has_table_privilege('mahgoldi_mahgold_api', 'public.products', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'public.categories', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'public.market_quotes', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role is missing storefront catalog SELECT';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api', 'public.orders', 'SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.orders', 'INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.orders', 'UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.orders', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.order_items', 'INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.inventory_reservations', 'UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.customer_cart_items', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role has unexpected order, inventory, or cart access';
  END IF;

  IF NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_otps', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_otps', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_otps', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_sessions', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_sessions', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_sessions', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_step_up', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_step_up', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_step_up', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_mfa_factors', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_mfa_factors', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_mfa_factors', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_recovery_codes', 'SELECT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_recovery_codes', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_recovery_codes', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_rate_limits', 'INSERT')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_rate_limits', 'UPDATE')
     OR NOT has_table_privilege('mahgoldi_mahgold_api', 'public.store_admins', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role is missing required private authentication/admin-read privileges';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api', 'public.store_admins', 'INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.store_admins', 'UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'public.store_admins', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime role can modify the administrator allow-list';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_otps', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_sessions', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_step_up', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_mfa_factors', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.admin_recovery_codes', 'DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_rate_limits', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has DELETE on authentication tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'S'
      AND n.nspname IN ('public', 'mahgold_private')
      AND (
        has_sequence_privilege('mahgoldi_mahgold_api', c.oid, 'USAGE')
        OR has_sequence_privilege('mahgoldi_mahgold_api', c.oid, 'SELECT')
        OR has_sequence_privilege('mahgoldi_mahgold_api', c.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has privileges on an application sequence';
  END IF;

  IF NOT has_column_privilege('mahgoldi_mahgold_api', 'public.app_users', 'email', 'INSERT')
     OR NOT has_column_privilege('mahgoldi_mahgold_api', 'public.app_users', 'phone', 'INSERT')
     OR NOT has_column_privilege('mahgoldi_mahgold_api', 'public.app_users', 'role', 'SELECT')
     OR has_column_privilege('mahgoldi_mahgold_api', 'public.app_users', 'role', 'INSERT')
     OR has_column_privilege('mahgoldi_mahgold_api', 'public.app_users', 'role', 'UPDATE') THEN
    RAISE EXCEPTION 'app_users column privilege boundary is incorrect';
  END IF;

  IF NOT has_column_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_rate_limits', 'request_count', 'SELECT')
     OR has_column_privilege('mahgoldi_mahgold_api', 'mahgold_private.auth_rate_limits', 'updated_at', 'SELECT') THEN
    RAISE EXCEPTION 'Rate-limit column privileges are broader or narrower than intended';
  END IF;

  IF has_function_privilege('mahgoldi_mahgold_api', 'mahgold_private.reject_paid_while_payment_disabled()', 'EXECUTE')
     OR has_function_privilege('mahgoldi_mahgold_api', 'mahgold_private.record_order_status_event()', 'EXECUTE')
     OR has_function_privilege('mahgoldi_mahgold_api', 'mahgold_private.set_updated_at()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime role can directly execute a trigger function';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'mahgoldi_mahgold_stage'::regrole
      AND d.defaclnamespace IN ('public'::regnamespace, 'mahgold_private'::regnamespace)
      AND d.defaclobjtype = 'f'
      AND a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Future functions created by mahgoldi_mahgold_stage remain executable by PUBLIC';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'mahgoldi_mahgold_stage'::regrole
      AND d.defaclnamespace IN ('public'::regnamespace, 'mahgold_private'::regnamespace)
      AND a.grantee = 0
      AND (
        (d.defaclobjtype = 'r' AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'))
        OR
        (d.defaclobjtype = 'S' AND a.privilege_type IN ('USAGE','SELECT','UPDATE'))
      )
  ) THEN
    RAISE EXCEPTION 'Future tables or sequences created by mahgoldi_mahgold_stage grant privileges to PUBLIC';
  END IF;
END
$$;


-- PostgreSQL NUMERIC regression: midpoint rounding, declared scale, and
-- the exact numeric typmods used by the independent product/quote schema.
DO $$
DECLARE
  v numeric;
  actual_precision integer;
  actual_scale integer;
BEGIN
  v := 1.005::numeric * 100::numeric;
  IF v <> 100.500::numeric OR round(v) <> 101 THEN
    RAISE EXCEPTION 'positive NUMERIC midpoint behavior changed: %', v;
  END IF;

  IF round(-v) <> -101 THEN
    RAISE EXCEPTION 'negative NUMERIC midpoint must round away from zero';
  END IF;

  IF 1.005::numeric(18,2) <> 1.01::numeric
     OR 1.004::numeric(18,2) <> 1.00::numeric THEN
    RAISE EXCEPTION 'NUMERIC(18,2) assignment scale rounding mismatch';
  END IF;

  IF 1.2345::numeric(12,3) <> 1.235::numeric
     OR (-1.2345)::numeric(12,3) <> -1.235::numeric THEN
    RAISE EXCEPTION 'NUMERIC(12,3) positive/negative scale rounding mismatch';
  END IF;

  IF 0.1::numeric + 0.2::numeric <> 0.3::numeric THEN
    RAISE EXCEPTION 'NUMERIC addition lost decimal exactness';
  END IF;

  IF 1::numeric / 18::numeric <> 0.05555555555555555556::numeric THEN
    RAISE EXCEPTION 'NUMERIC division scale/rounding mismatch: %', 1::numeric / 18::numeric;
  END IF;

  SELECT numeric_precision, numeric_scale
    INTO actual_precision, actual_scale
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'weight_grams';
  IF actual_precision <> 12 OR actual_scale <> 3 THEN
    RAISE EXCEPTION 'products.weight_grams expected NUMERIC(12,3), got precision %, scale %',
      actual_precision, actual_scale;
  END IF;

  SELECT numeric_precision, numeric_scale
    INTO actual_precision, actual_scale
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'labor_value';
  IF actual_precision <> 14 OR actual_scale <> 4 THEN
    RAISE EXCEPTION 'products.labor_value expected NUMERIC(14,4), got precision %, scale %',
      actual_precision, actual_scale;
  END IF;

  SELECT numeric_precision, numeric_scale
    INTO actual_precision, actual_scale
    FROM information_schema.columns
   WHERE table_schema = 'public' AND table_name = 'market_quotes' AND column_name = 'price_toman';
  IF actual_precision <> 18 OR actual_scale <> 2 THEN
    RAISE EXCEPTION 'market_quotes.price_toman expected NUMERIC(18,2), got precision %, scale %',
      actual_precision, actual_scale;
  END IF;
END
$$;


-- Stage 30: every application table and trigger function has the non-login owner.
DO $$
DECLARE
  item record;
  actual_owner text;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('public','app_users'),
      ('public','store_admins'),
      ('public','products'),
      ('public','categories'),
      ('public','market_quotes'),
      ('public','store_settings'),
      ('public','site_content'),
      ('public','customer_cart_items'),
      ('public','orders'),
      ('public','order_items'),
      ('public','order_status_events'),
      ('public','inventory_reservations'),
      ('mahgold_private','auth_otps'),
      ('mahgold_private','auth_rate_limits'),
      ('mahgold_private','auth_sessions'),
      ('mahgold_private','admin_step_up'),
      ('mahgold_private','admin_mfa_factors'),
      ('mahgold_private','admin_recovery_codes'),
      ('mahgold_private','guest_scopes')
    ) AS expected(schema_name, table_name)
  LOOP
    SELECT pg_get_userbyid(c.relowner) INTO actual_owner
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = item.schema_name AND c.relname = item.table_name
      AND c.relkind IN ('r','p');
    IF actual_owner IS DISTINCT FROM 'mahgoldi_mahgold_stage' THEN
      RAISE EXCEPTION 'Expected %.% owner mahgoldi_mahgold_stage, got %',
        item.schema_name, item.table_name, actual_owner;
    END IF;
  END LOOP;

  FOR item IN
    SELECT * FROM (VALUES
      ('mahgold_private','reject_paid_while_payment_disabled'),
      ('mahgold_private','record_order_status_event'),
      ('mahgold_private','set_updated_at')
    ) AS expected(schema_name, function_name)
  LOOP
    SELECT pg_get_userbyid(p.proowner) INTO actual_owner
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = item.schema_name AND p.proname = item.function_name;
    IF actual_owner IS DISTINCT FROM 'mahgoldi_mahgold_stage' THEN
      RAISE EXCEPTION 'Expected function %.% owner mahgoldi_mahgold_stage, got %',
        item.schema_name, item.function_name, actual_owner;
    END IF;
  END LOOP;
END $$;
