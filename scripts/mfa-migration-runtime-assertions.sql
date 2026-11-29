-- Runtime checks run against disposable fixture identities only.
-- Direct predicate assertions are performed as the database owner.
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.zarin_is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon must not execute the SECURITY DEFINER admin predicate';
  END IF;
  IF NOT has_function_privilege('authenticated', 'public.zarin_is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'authenticated must execute the predicate for RLS policies';
  END IF;
  IF NOT has_function_privilege('service_role', 'public.zarin_is_admin()', 'EXECUTE') THEN
    RAISE EXCEPTION 'service_role explicit execute grant is expected';
  END IF;
END $$;
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims','{"aal":"aal1"}',false);
DO $$ BEGIN
  IF public.zarin_is_admin() THEN RAISE EXCEPTION 'AAL1 admin must be denied'; END IF;
END $$;
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',false);
DO $$ BEGIN
  IF NOT public.zarin_is_admin() THEN RAISE EXCEPTION 'AAL2 user with both admin records must be allowed'; END IF;
END $$;
UPDATE public.profiles SET role='customer' WHERE id='00000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF public.zarin_is_admin() THEN RAISE EXCEPTION 'non-admin profile role must be denied'; END IF;
END $$;
UPDATE public.profiles SET role='admin' WHERE id='00000000-0000-0000-0000-000000000001';
DELETE FROM public.store_admins WHERE user_id='00000000-0000-0000-0000-000000000001';
DO $$ BEGIN
  IF public.zarin_is_admin() THEN RAISE EXCEPTION 'missing store_admin membership must be denied'; END IF;
END $$;
INSERT INTO public.store_admins VALUES ('00000000-0000-0000-0000-000000000001');

-- Admin at AAL1: must not see inactive products or write admin-only rows.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims','{"aal":"aal1"}',false);
SET ROLE authenticated;
DO $$ DECLARE denied boolean := false; n integer;
BEGIN
  SELECT count(*) INTO n FROM public.products;
  IF n <> 1 THEN RAISE EXCEPTION 'AAL1 admin should only see active product; found %', n; END IF;
  BEGIN
    INSERT INTO public.categories(id) VALUES (101);
  EXCEPTION WHEN insufficient_privilege THEN denied := true;
  END;
  IF NOT denied THEN RAISE EXCEPTION 'AAL1 admin unexpectedly inserted category'; END IF;
END $$;
RESET ROLE;

-- Admin at AAL2: admin-only insert and inactive-product visibility are allowed.
SELECT set_config('request.jwt.claims','{"aal":"aal2"}',false);
SET ROLE authenticated;
DO $$ DECLARE n integer;
BEGIN
  INSERT INTO public.categories(id) VALUES (102);
  SELECT count(*) INTO n FROM public.products;
  IF n <> 2 THEN RAISE EXCEPTION 'AAL2 admin should see both products; found %', n; END IF;
END $$;
RESET ROLE;

-- Customer at AAL1: only their own order, items and status events are visible.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000002',false);
SELECT set_config('request.jwt.claims','{"aal":"aal1"}',false);
SET ROLE authenticated;
DO $$ DECLARE n integer;
BEGIN
  SELECT count(*) INTO n FROM public.orders;
  IF n <> 1 THEN RAISE EXCEPTION 'customer must see exactly their own order; found %', n; END IF;
  SELECT count(*) INTO n FROM public.order_items;
  IF n <> 1 THEN RAISE EXCEPTION 'customer must see only own order items; found %', n; END IF;
  SELECT count(*) INTO n FROM public.order_status_events;
  IF n <> 1 THEN RAISE EXCEPTION 'customer must see only own status events; found %', n; END IF;
  SELECT count(*) INTO n FROM public.products;
  IF n <> 1 THEN RAISE EXCEPTION 'customer must see active product only; found %', n; END IF;
END $$;
RESET ROLE;
SELECT 'AAL2 predicate and RLS role-matrix assertions passed' AS result;
