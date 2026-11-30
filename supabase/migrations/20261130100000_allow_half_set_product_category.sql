-- Keep the product category constraint aligned with the admin catalog.
-- The admin already exposes "نیم ست"; without this value, inserts/updates
-- for half-set products are rejected by products_category_check.
ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_category_check;

ALTER TABLE public.products
  ADD CONSTRAINT products_category_check
  CHECK (
    category = ANY (
      ARRAY[
        'طلای زینتی',
        'طلای آب‌شده',
        'سکه',
        'شمش',
        'انگشتر',
        'گردنبند',
        'دستبند',
        'النگو',
        'گوشواره',
        'آویز و پلاک',
        'زنجیر',
        'پابند',
        'سرویس طلا',
        'نیم ست',
        'سایر زیورآلات'
      ]::text[]
    )
  );
