\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)')
      AND p.prosecdef = true
      AND pg_get_userbyid(p.proowner) = 'mahgoldi_mahgold_stage'
  ) THEN
    RAISE EXCEPTION 'customer_checkout must be SECURITY DEFINER and owned by mahgoldi_mahgold_stage';
  END IF;

  IF NOT has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.customer_checkout(text,uuid,text,text,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api must be able to execute scoped customer_checkout';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(p.proacl) acl
    WHERE p.oid = to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)')
      AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute customer_checkout';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.orders','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.orders','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_items','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.inventory_reservations','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.products','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.customer_cart_items','DELETE') THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api has direct checkout table DML privileges';
  END IF;
END $$;
