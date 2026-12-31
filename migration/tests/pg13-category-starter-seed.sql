-- Stage 58 category starter-seed regression.
DO $verify$
DECLARE
  v_count integer;
  v_missing text[];
BEGIN
  SELECT count(*) INTO v_count
  FROM public.categories
  WHERE name IN ('انگشتر','گردنبند','دستبند','النگو','ست','نیم‌ست','پابند','گوشواره')
    AND is_active=true;
  IF v_count <> 8 THEN
    RAISE EXCEPTION 'expected eight active starter jewelry categories, found %', v_count;
  END IF;

  SELECT array_agg(s.name ORDER BY s.name)
  INTO v_missing
  FROM (VALUES
    ('انگشتر'),('گردنبند'),('دستبند'),('النگو'),
    ('ست'),('نیم‌ست'),('پابند'),('گوشواره')
  ) AS s(name)
  WHERE NOT EXISTS (
    SELECT 1 FROM public.categories c
    WHERE c.name=s.name AND c.is_active=true
  );
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'starter jewelry categories missing or inactive: %', array_to_string(v_missing, ', ');
  END IF;
END
$verify$;
