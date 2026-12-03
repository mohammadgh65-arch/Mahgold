\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb)')
      AND p.prosecdef = true
      AND pg_get_userbyid(p.proowner) = 'mahgoldi_mahgold_stage'
  ) THEN
    RAISE EXCEPTION 'guest_checkout must be SECURITY DEFINER and owned by mahgoldi_mahgold_stage';
  END IF;

  IF NOT has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api must execute scoped guest_checkout';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(p.proacl) acl
    WHERE p.oid = to_regprocedure('mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb)')
      AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute guest_checkout';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.orders','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.orders','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_items','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.inventory_reservations','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.products','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.guest_scopes','DELETE') THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api has direct guest checkout table DML privileges';
  END IF;
END $$;
