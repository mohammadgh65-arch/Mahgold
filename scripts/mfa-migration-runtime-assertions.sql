-- Runtime behavior assertions against the locally-created test identities only.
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

-- Keep auth.uid() on user 1 while the JWT subject is user 2 to test subject binding.
SELECT set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',false);
SELECT set_config('request.jwt.claims','{"aal":"aal2","sub":"00000000-0000-0000-0000-000000000002"}',false);
INSERT INTO public.store_admins VALUES ('00000000-0000-0000-0000-000000000002');
INSERT INTO public.profiles VALUES ('00000000-0000-0000-0000-000000000002','admin');
DO $$ BEGIN
  IF public.zarin_is_admin() THEN RAISE EXCEPTION 'function must evaluate identity bound to current JWT subject'; END IF;
END $$;

SELECT 'MFA predicate runtime assertions passed' AS result;
