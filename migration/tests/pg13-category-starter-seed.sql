-- Stage 58 category starter-seed regression.
DO $verify$
DECLARE
  v_count integer;
  v_bad integer;
BEGIN
  SELECT count(*) INTO v_count
  FROM public.categories
  WHERE name IN ('انگشتر','گردنبند','دستبند','النگو','ست','نیم‌ست','پابند','گوشواره')
    AND is_active=true;
  IF v_count <> 8 THEN
    RAISE EXCEPTION 'expected eight active starter jewelry categories, found %', v_count;
  END IF;

  SELECT count(*) INTO v_bad
  FROM (VALUES
    ('انگشتر','angshtr',10),('گردنبند','gardanband',20),
    ('دستبند','dastband',30),('النگو','alango',40),
    ('ست','set',50),('نیم‌ست','nim-set',60),
    ('پابند','paband',70),('گوشواره','gooshvareh',80)
  ) AS s(name,slug,sort_order)
  JOIN public.categories c ON c.name=s.name
  WHERE c.slug IS DISTINCT FROM s.slug
     OR c.sort_order IS DISTINCT FROM s.sort_order
     OR c.is_active IS DISTINCT FROM true;
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'starter jewelry category metadata mismatch: % rows', v_bad;
  END IF;
END
$verify$;
