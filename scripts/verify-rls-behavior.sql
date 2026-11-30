-- Disposable behavioral RLS tests. JWT claims are simulated; no production data.
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT ((nullif(current_setting('request.jwt.claims', true), '')::jsonb)->>'sub')::uuid
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;
CREATE OR REPLACE FUNCTION public.zarin_is_admin_basic() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(auth.jwt()->'app_metadata'->>'role' = 'admin', false)
$$;
CREATE OR REPLACE FUNCTION public.zarin_is_admin() RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT public.zarin_is_admin_basic() AND auth.jwt()->>'aal' = 'aal2'
$$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='authenticated') THEN CREATE ROLE authenticated NOLOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon NOLOGIN; END IF;
END $$;
GRANT USAGE ON SCHEMA public, auth TO authenticated, anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.products, public.categories, public.site_content, public.store_settings, public.orders, public.order_items TO authenticated;
GRANT SELECT ON public.products, public.categories, public.site_content, public.store_settings TO anon;

INSERT INTO public.products(id,category,is_active) VALUES (91001,'انگشتر',true),(91002,'انگشتر',false);
INSERT INTO public.orders(id,customer_id,status) VALUES
  (91001,'11111111-1111-4111-8111-111111111111','processing'),
  (91002,'22222222-2222-4222-8222-222222222222','paid');

-- AAL1 admin claim must not bypass admin-only insert policy.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","aal":"aal1","app_metadata":{"role":"admin"}}',true);
DO $$ BEGIN
  BEGIN
    INSERT INTO public.products(id,category,is_active) VALUES (91003,'انگشتر',true);
    RAISE EXCEPTION 'FAIL: AAL1 admin inserted a product';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;
END $$;
COMMIT;

-- AAL2 admin can insert; public/customer paths remain scoped.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","aal":"aal2","app_metadata":{"role":"admin"}}',true);
INSERT INTO public.products(id,category,is_active) VALUES (91004,'انگشتر',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public.products WHERE id=91002;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: AAL2 admin cannot read inactive product'; END IF;
END $$;
COMMIT;

BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"11111111-1111-4111-8111-111111111111","aal":"aal1","app_metadata":{"role":"customer"}}',true);
DO $$ DECLARE n integer; BEGIN
  SELECT count(*) INTO n FROM public.orders;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL: customer order isolation expected 1 row, got %', n; END IF;
  SELECT count(*) INTO n FROM public.orders WHERE id=91002;
  IF n <> 0 THEN RAISE EXCEPTION 'FAIL: customer can read another customer order'; END IF;
END $$;
COMMIT;

-- Even AAL2 admin cannot change the paid order's financial status through RLS.
BEGIN;
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claims','{"sub":"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","aal":"aal2","app_metadata":{"role":"admin"}}',true);
DO $$ DECLARE blocked boolean := false; n integer; BEGIN
  BEGIN
    UPDATE public.orders SET status='processing' WHERE id=91002 AND status='paid';
  EXCEPTION WHEN raise_exception THEN
    IF SQLERRM = 'paid-order financial/status fields protected by fixture trigger' THEN
      blocked := true;
    ELSE
      RAISE;
    END IF;
  END;
  IF NOT blocked THEN
    GET DIAGNOSTICS n = ROW_COUNT;
    RAISE EXCEPTION 'FAIL: paid order update was not blocked by modeled production trigger (rows=%)', n;
  END IF;
END $$;
COMMIT;

RESET ROLE;
DELETE FROM public.products WHERE id BETWEEN 91001 AND 91004;
DELETE FROM public.orders WHERE id BETWEEN 91001 AND 91002;
SELECT 'PASS: behavioral RLS checks (AAL1 denial, AAL2 admin, customer isolation, paid-order guard)' AS result;
