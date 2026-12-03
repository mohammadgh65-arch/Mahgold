\set ON_ERROR_STOP on
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = to_regprocedure('mahgold_private.admin_update_order_status(text,text,uuid,text,text)')
      AND p.prosecdef = true
      AND pg_get_userbyid(p.proowner) = 'mahgoldi_mahgold_stage'
  ) THEN
    RAISE EXCEPTION 'admin_update_order_status must be SECURITY DEFINER and owned by mahgoldi_mahgold_stage';
  END IF;

  IF NOT has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.admin_update_order_status(text,text,uuid,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api must execute scoped admin_update_order_status';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_proc p, LATERAL aclexplode(p.proacl) acl
    WHERE p.oid = to_regprocedure('mahgold_private.admin_update_order_status(text,text,uuid,text,text)')
      AND acl.grantee = 0 AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute admin_update_order_status';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.orders','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_status_events','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_status_events','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.admin_step_up','DELETE') THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api has direct order status or step-up privileges';
  END IF;
END $$;
