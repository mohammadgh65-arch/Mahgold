-- Disposable PostgreSQL fixture only. Never run against production.
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE ROLE authenticated NOLOGIN;
CREATE FUNCTION auth.jwt() RETURNS jsonb LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claims', true), ''), '{"aal":"aal1"}')::jsonb
$$;
CREATE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
  SELECT COALESCE(NULLIF(current_setting('request.jwt.claim.sub', true), ''), '00000000-0000-0000-0000-000000000001')::uuid
$$;
CREATE TABLE public.profiles(id uuid PRIMARY KEY, role text);
CREATE TABLE public.store_admins(user_id uuid PRIMARY KEY);
CREATE TABLE public.products(is_active boolean);
CREATE TABLE public.categories(id integer);
CREATE TABLE public.site_content(id integer);
CREATE TABLE public.store_settings(id integer);
CREATE TABLE public.orders(id uuid, customer_id uuid, status text);
CREATE TABLE public.order_items(order_id uuid);
CREATE TABLE public.market_quotes(id integer);
CREATE TABLE public.inventory_reservations(id integer);
CREATE TABLE public.order_status_events(order_id uuid);
CREATE TABLE storage.objects(bucket_id text);

INSERT INTO public.profiles VALUES
 ('00000000-0000-0000-0000-000000000001','admin'),
 ('00000000-0000-0000-0000-000000000002','customer');
INSERT INTO public.store_admins VALUES ('00000000-0000-0000-0000-000000000001');
INSERT INTO public.products VALUES (true),(false);
INSERT INTO public.orders VALUES
 ('10000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002','cancelled'),
 ('10000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000001','cancelled');
INSERT INTO public.order_items VALUES
 ('10000000-0000-0000-0000-000000000001'),
 ('10000000-0000-0000-0000-000000000002');
INSERT INTO public.order_status_events VALUES
 ('10000000-0000-0000-0000-000000000001'),
 ('10000000-0000-0000-0000-000000000002');

-- Legacy permissive policies are placeholders for validating ALTER POLICY targets.
CREATE POLICY "Admins delete products" FOR DELETE ON public.products USING (true) WITH CHECK (true);
CREATE POLICY "Admins insert products" FOR INSERT ON public.products USING (true) WITH CHECK (true);
CREATE POLICY "Admins update products" FOR UPDATE ON public.products USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can read active products or admin products" FOR SELECT ON public.products USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins delete categories" FOR DELETE ON public.categories USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins insert categories" FOR INSERT ON public.categories USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins update categories" FOR UPDATE ON public.categories USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins delete site content" FOR DELETE ON public.site_content USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins insert site content" FOR INSERT ON public.site_content USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins update site content" FOR UPDATE ON public.site_content USING (true) WITH CHECK (true);
CREATE POLICY "Admins insert store settings" FOR INSERT ON public.store_settings USING (true) WITH CHECK (true);
CREATE POLICY "Admins update store settings" FOR UPDATE ON public.store_settings USING (true) WITH CHECK (true);
CREATE POLICY "Admins can manage archived state of paid orders" FOR UPDATE ON public.orders USING (true) WITH CHECK (true);
CREATE POLICY "Admins can update orders" FOR UPDATE ON public.orders USING (true) WITH CHECK (true);
CREATE POLICY "Customers can read own orders" FOR SELECT ON public.orders USING (true) WITH CHECK (true);
CREATE POLICY "Customers can read own order items" FOR SELECT ON public.order_items USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins upload product images" FOR INSERT ON storage.objects USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins update product images" FOR UPDATE ON storage.objects USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins delete product images" FOR DELETE ON storage.objects USING (true) WITH CHECK (true);
CREATE POLICY "Admins delete market quotes" FOR DELETE ON public.market_quotes USING (true) WITH CHECK (true);
CREATE POLICY "Admins insert market quotes" FOR INSERT ON public.market_quotes USING (true) WITH CHECK (true);
CREATE POLICY "Admins update market quotes" FOR UPDATE ON public.market_quotes USING (true) WITH CHECK (true);
CREATE POLICY "Admins inspect reservations" FOR SELECT ON public.inventory_reservations USING (true) WITH CHECK (true);
CREATE POLICY "Admins release reservations" FOR UPDATE ON public.inventory_reservations USING (true) WITH CHECK (true);
CREATE POLICY "profiles_select_own_or_admin" FOR SELECT ON public.profiles USING (true) WITH CHECK (true);
CREATE POLICY "profiles_update_own_or_admin" FOR UPDATE ON public.profiles USING (true) WITH CHECK (true);
CREATE POLICY "Customers can read own order status events" FOR SELECT ON public.order_status_events USING (true) WITH CHECK (true);

-- Exercise policies as the Supabase-style authenticated role, not the table owner.
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.market_quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_reservations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA public, storage TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON storage.objects TO authenticated;
GRANT EXECUTE ON FUNCTION auth.jwt(), auth.uid() TO authenticated;
