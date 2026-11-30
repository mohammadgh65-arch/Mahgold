-- Disposable PostgreSQL fixture for CI only. No production data.
CREATE SCHEMA auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;
CREATE OR REPLACE FUNCTION public.zarin_is_admin() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;
CREATE OR REPLACE FUNCTION public.zarin_is_admin_basic() RETURNS boolean LANGUAGE sql STABLE AS $$ SELECT false $$;

CREATE TABLE public.products(id bigint, category text, is_active boolean);
CREATE TABLE public.categories(id bigint);
CREATE TABLE public.site_content(id bigint);
CREATE TABLE public.store_settings(id bigint);
CREATE TABLE public.orders(id bigint, customer_id uuid, status text);
CREATE TABLE public.order_items(id bigint, order_id bigint);

ALTER TABLE public.products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_content ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.store_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;

ALTER TABLE public.products ADD CONSTRAINT products_category_check CHECK (category = ANY (ARRAY['طلای زینتی','طلای آب‌شده','سکه','شمش','انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات']::text[]));

CREATE POLICY "Basic admins delete categories" ON public.categories FOR DELETE USING (public.zarin_is_admin_basic());
CREATE POLICY "Basic admins insert categories" ON public.categories FOR INSERT WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Basic admins update categories" ON public.categories FOR UPDATE USING (public.zarin_is_admin_basic()) WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Admins delete products" ON public.products FOR DELETE USING (public.zarin_is_admin_basic());
CREATE POLICY "Admins insert products" ON public.products FOR INSERT WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Admins update products" ON public.products FOR UPDATE USING (public.zarin_is_admin_basic()) WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Authenticated can read active products or admin products" ON public.products FOR SELECT USING (is_active=true OR public.zarin_is_admin_basic());
CREATE POLICY "Basic admins delete site content" ON public.site_content FOR DELETE USING (public.zarin_is_admin_basic());
CREATE POLICY "Basic admins insert site content" ON public.site_content FOR INSERT WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Basic admins update site content" ON public.site_content FOR UPDATE USING (public.zarin_is_admin_basic()) WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Admins insert store settings" ON public.store_settings FOR INSERT WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Admins update store settings" ON public.store_settings FOR UPDATE USING (public.zarin_is_admin_basic()) WITH CHECK (public.zarin_is_admin_basic());
CREATE POLICY "Admins can manage archived state of paid orders" ON public.orders FOR UPDATE USING (public.zarin_is_admin_basic() AND status='paid') WITH CHECK (public.zarin_is_admin_basic() AND status='paid');
CREATE POLICY "Admins can update orders" ON public.orders FOR UPDATE USING (public.zarin_is_admin_basic() AND status<>'paid') WITH CHECK (public.zarin_is_admin_basic() AND status<>'paid');
CREATE POLICY "Customers can read own orders" ON public.orders FOR SELECT USING ((SELECT auth.uid())=customer_id OR public.zarin_is_admin_basic());
CREATE POLICY "Customers can read own order items" ON public.order_items FOR SELECT USING (EXISTS (SELECT 1 FROM public.orders o WHERE o.id=order_items.order_id AND (o.customer_id=(SELECT auth.uid()) OR public.zarin_is_admin_basic())));

CREATE POLICY "Anyone can view categories" ON public.categories FOR SELECT USING (true);
CREATE POLICY "Public can read active products" ON public.products FOR SELECT USING (is_active=true);
CREATE POLICY "Public can read site content" ON public.site_content FOR SELECT USING (true);
CREATE POLICY "Public can read store settings" ON public.store_settings FOR SELECT USING (true);

-- Model the currently deployed paid-order protection trigger in this fixture.
-- This mirrors the production read-only inspected function; it is not deployed.
CREATE OR REPLACE FUNCTION public.guard_paid_order_archive_only()
RETURNS trigger LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  IF OLD.status = 'paid' AND public.zarin_is_admin_basic() THEN
    IF (to_jsonb(NEW) - ARRAY['archived_at','archived_by','deleted_at','deleted_by','updated_at'])
       IS DISTINCT FROM
       (to_jsonb(OLD) - ARRAY['archived_at','archived_by','deleted_at','deleted_by','updated_at']) THEN
      RAISE EXCEPTION 'paid-order financial/status fields protected by fixture trigger';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER guard_paid_order_archive_only
BEFORE UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.guard_paid_order_archive_only();
