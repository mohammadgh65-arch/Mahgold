-- Stage 58: idempotent starter seed for the eight approved jewelry categories.
-- Adds only missing names/slugs; never renames, reactivates, deletes, or rewrites existing categories.
-- Apply only after migration 013_admin_category_mutations_pg13_DRAFT.sql.
BEGIN;

WITH starter(name, slug, sort_order) AS (
  VALUES
    ('انگشتر',  'angshtr',      10),
    ('گردنبند', 'gardanband',   20),
    ('دستبند',  'dastband',     30),
    ('النگو',   'alango',       40),
    ('ست',      'set',          50),
    ('نیم‌ست',  'nim-set',      60),
    ('پابند',   'paband',       70),
    ('گوشواره', 'gooshvareh',   80)
)
INSERT INTO public.categories(name, slug, description, icon, sort_order, is_active)
SELECT s.name, s.slug, '', NULL, s.sort_order, true
FROM starter s
WHERE NOT EXISTS (
  SELECT 1
  FROM public.categories c
  WHERE c.name = s.name OR c.slug = s.slug
)
ON CONFLICT DO NOTHING;

DO $verify$
DECLARE
  v_missing text[];
BEGIN
  SELECT array_agg(s.name ORDER BY s.sort_order)
  INTO v_missing
  FROM (VALUES
    ('انگشتر',10),('گردنبند',20),('دستبند',30),('النگو',40),
    ('ست',50),('نیم‌ست',60),('پابند',70),('گوشواره',80)
  ) AS s(name,sort_order)
  LEFT JOIN public.categories c ON c.name=s.name AND c.is_active=true
  WHERE c.id IS NULL;

  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'starter_jewelry_categories_missing_or_inactive: %', array_to_string(v_missing, ', ');
  END IF;
END
$verify$;

COMMIT;
