-- Disposable PostgreSQL fixture only. Never run against production.
CREATE SCHEMA auth;
CREATE SCHEMA storage;
CREATE ROLE authenticated NOLOGIN;
CREATE ROLE anon NOLOGIN;
CREATE ROLE service_role NOLOGIN;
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
CREATE POLICY "Admins delete products" ON public.products FOR DELETE USING (true);
CREATE POLICY "Admins insert products" ON public.products FOR INSERT WITH CHECK (true);
CREATE POLICY "Admins update products" ON public.products FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Authenticated can read active products or admin products" ON public.products FOR SELECT USING (true);
CREATE POLICY "Basic admins delete categories" ON public.categories FOR DELETE USING (true);
CREATE POLICY "Basic admins insert categories" ON public.categories FOR INSERT WITH CHECK (true);
CREATE POLICY "Basic admins update categories" ON public.categories FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins delete site content" ON public.site_content FOR DELETE USING (true);
CREATE POLICY "Basic admins insert site content" ON public.site_content FOR INSERT WITH CHECK (true);
CREATE POLICY "Basic admins update site content" ON public.site_content FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Admins insert store settings" ON public.store_settings FOR INSERT WITH CHECK (true);
CREATE POLICY "Admins update store settings" ON public.store_settings FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Admins can manage archived state of paid orders" ON public.orders FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Admins can update orders" ON public.orders FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Customers can read own orders" ON public.orders FOR SELECT USING (true);
CREATE POLICY "Customers can read own order items" ON public.order_items FOR SELECT USING (true);
CREATE POLICY "Basic admins upload product images" ON storage.objects FOR INSERT WITH CHECK (true);
CREATE POLICY "Basic admins update product images" ON storage.objects FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Basic admins delete product images" ON storage.objects FOR DELETE USING (true);
CREATE POLICY "Admins delete market quotes" ON public.market_quotes FOR DELETE USING (true);
CREATE POLICY "Admins insert market quotes" ON public.market_quotes FOR INSERT WITH CHECK (true);
CREATE POLICY "Admins update market quotes" ON public.market_quotes FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Admins inspect reservations" ON public.inventory_reservations FOR SELECT USING (true);
CREATE POLICY "Admins release reservations" ON public.inventory_reservations FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "profiles_select_own_or_admin" ON public.profiles FOR SELECT USING (true);
CREATE POLICY "profiles_update_own_or_admin" ON public.profiles FOR UPDATE USING (true) WITH CHECK (true);
CREATE POLICY "Customers can read own order status events" ON public.order_status_events FOR SELECT USING (true);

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
