-- Runtime privilege assertions for the PostgreSQL 13 disposable CI database.
-- Run after 001, 002, and 003 migrations. This file performs no writes.
\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'mahgold_owner'
      AND NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION 'mahgold_owner role attributes are unsafe';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'mahgold_api'
      AND rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
      AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    RAISE EXCEPTION 'mahgold_api role attributes are unsafe';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = 'mahgold_api'::regrole
  ) THEN
    RAISE EXCEPTION 'mahgold_api unexpectedly inherits another role';
  END IF;

  IF NOT has_schema_privilege('mahgold_api', 'public', 'USAGE')
     OR NOT has_schema_privilege('mahgold_api', 'mahgold_private', 'USAGE') THEN
    RAISE EXCEPTION 'Runtime role is missing required schema USAGE';
  END IF;

  IF has_schema_privilege('mahgold_api', 'public', 'CREATE')
     OR has_schema_privilege('mahgold_api', 'mahgold_private', 'CREATE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has schema CREATE';
  END IF;

  IF NOT has_table_privilege('mahgold_api', 'public.products', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'public.categories', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'public.market_quotes', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role is missing storefront catalog SELECT';
  END IF;

  IF has_table_privilege('mahgold_api', 'public.orders', 'SELECT')
     OR has_table_privilege('mahgold_api', 'public.orders', 'INSERT')
     OR has_table_privilege('mahgold_api', 'public.orders', 'UPDATE')
     OR has_table_privilege('mahgold_api', 'public.orders', 'DELETE')
     OR has_table_privilege('mahgold_api', 'public.order_items', 'INSERT')
     OR has_table_privilege('mahgold_api', 'public.inventory_reservations', 'UPDATE')
     OR has_table_privilege('mahgold_api', 'public.customer_cart_items', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role has unexpected order, inventory, or cart access';
  END IF;

  IF NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_otps', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_otps', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_otps', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_sessions', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_sessions', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_sessions', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_step_up', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_step_up', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_step_up', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_mfa_factors', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_mfa_factors', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_mfa_factors', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_recovery_codes', 'SELECT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_recovery_codes', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.admin_recovery_codes', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_rate_limits', 'INSERT')
     OR NOT has_table_privilege('mahgold_api', 'mahgold_private.auth_rate_limits', 'UPDATE')
     OR NOT has_table_privilege('mahgold_api', 'public.store_admins', 'SELECT') THEN
    RAISE EXCEPTION 'Runtime role is missing required private authentication/admin-read privileges';
  END IF;

  IF has_table_privilege('mahgold_api', 'public.store_admins', 'INSERT')
     OR has_table_privilege('mahgold_api', 'public.store_admins', 'UPDATE')
     OR has_table_privilege('mahgold_api', 'public.store_admins', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime role can modify the administrator allow-list';
  END IF;

  IF has_table_privilege('mahgold_api', 'mahgold_private.auth_otps', 'DELETE')
     OR has_table_privilege('mahgold_api', 'mahgold_private.auth_sessions', 'DELETE')
     OR has_table_privilege('mahgold_api', 'mahgold_private.admin_step_up', 'DELETE')
     OR has_table_privilege('mahgold_api', 'mahgold_private.admin_mfa_factors', 'DELETE')
     OR has_table_privilege('mahgold_api', 'mahgold_private.admin_recovery_codes', 'DELETE')
     OR has_table_privilege('mahgold_api', 'mahgold_private.auth_rate_limits', 'DELETE') THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has DELETE on authentication tables';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'S'
      AND n.nspname IN ('public', 'mahgold_private')
      AND (
        has_sequence_privilege('mahgold_api', c.oid, 'USAGE')
        OR has_sequence_privilege('mahgold_api', c.oid, 'SELECT')
        OR has_sequence_privilege('mahgold_api', c.oid, 'UPDATE')
      )
  ) THEN
    RAISE EXCEPTION 'Runtime role unexpectedly has privileges on an application sequence';
  END IF;

  IF NOT has_column_privilege('mahgold_api', 'public.app_users', 'email', 'INSERT')
     OR NOT has_column_privilege('mahgold_api', 'public.app_users', 'phone', 'INSERT')
     OR NOT has_column_privilege('mahgold_api', 'public.app_users', 'role', 'SELECT')
     OR has_column_privilege('mahgold_api', 'public.app_users', 'role', 'INSERT')
     OR has_column_privilege('mahgold_api', 'public.app_users', 'role', 'UPDATE') THEN
    RAISE EXCEPTION 'app_users column privilege boundary is incorrect';
  END IF;

  IF NOT has_column_privilege('mahgold_api', 'mahgold_private.auth_rate_limits', 'request_count', 'SELECT')
     OR has_column_privilege('mahgold_api', 'mahgold_private.auth_rate_limits', 'updated_at', 'SELECT') THEN
    RAISE EXCEPTION 'Rate-limit column privileges are broader or narrower than intended';
  END IF;

  IF has_function_privilege('mahgold_api', 'mahgold_private.reject_paid_while_payment_disabled()', 'EXECUTE')
     OR has_function_privilege('mahgold_api', 'mahgold_private.record_order_status_event()', 'EXECUTE')
     OR has_function_privilege('mahgold_api', 'mahgold_private.set_updated_at()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Runtime role can directly execute a trigger function';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'mahgold_owner'::regrole
      AND d.defaclnamespace IN ('public'::regnamespace, 'mahgold_private'::regnamespace)
      AND d.defaclobjtype = 'f'
      AND a.grantee = 0
      AND a.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'Future functions created by mahgold_owner remain executable by PUBLIC';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_default_acl d
    CROSS JOIN LATERAL aclexplode(d.defaclacl) a
    WHERE d.defaclrole = 'mahgold_owner'::regrole
      AND d.defaclnamespace IN ('public'::regnamespace, 'mahgold_private'::regnamespace)
      AND a.grantee = 0
      AND (
        (d.defaclobjtype = 'r' AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER'))
        OR
        (d.defaclobjtype = 'S' AND a.privilege_type IN ('USAGE','SELECT','UPDATE'))
      )
  ) THEN
    RAISE EXCEPTION 'Future tables or sequences created by mahgold_owner grant privileges to PUBLIC';
  END IF;
END
$$;
