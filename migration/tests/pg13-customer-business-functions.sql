-- Stage 32-33 least-privilege assertions for customer business functions.
-- Runs only against disposable PostgreSQL 13 CI.
\set ON_ERROR_STOP on
DO $$
DECLARE fn record;
BEGIN
  FOR fn IN
    SELECT * FROM (VALUES
      ('customer_cart_snapshot','text'),
      ('customer_cart_set','text, uuid, integer'),
      ('customer_cart_remove','text, uuid'),
      ('customer_orders_snapshot','text')
    ) AS expected(name, args)
  LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
      WHERE p.oid = to_regprocedure('mahgold_private.' || fn.name || '(' || fn.args || ')')
        AND p.prosecdef=true
        AND pg_get_userbyid(p.proowner)='mahgoldi_mahgold_stage'
    ) THEN
      RAISE EXCEPTION 'Missing/unsafe customer function: % (%)',fn.name,fn.args;
    END IF;
  END LOOP;

  IF NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_cart_snapshot(text)','EXECUTE')
     OR NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_cart_set(text,uuid,integer)','EXECUTE')
     OR NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_cart_remove(text,uuid)','EXECUTE')
     OR NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_orders_snapshot(text)','EXECUTE') THEN
    RAISE EXCEPTION 'Runtime API role lacks scoped customer function execution';
  END IF;

  IF has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.resolve_customer_session(text)','EXECUTE') THEN
    RAISE EXCEPTION 'Runtime API role can directly call internal session resolver';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.customer_cart_items','SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.customer_cart_items','INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.customer_cart_items','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.customer_cart_items','DELETE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.orders','SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_items','SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api','public.order_status_events','SELECT') THEN
    RAISE EXCEPTION 'Runtime API role has direct cart/order table access';
  END IF;
END $$;
