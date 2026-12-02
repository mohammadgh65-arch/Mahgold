-- Numeric precision and capacity checks for the disposable PostgreSQL 13 CI database.
-- Read-only catalog inspection plus expression-level casts; no application rows are written.
\set ON_ERROR_STOP on
DO $$
DECLARE
  item record;
  actual_precision integer;
  actual_scale integer;
BEGIN
  FOR item IN
    SELECT * FROM (VALUES
      ('products','weight_grams',12,3),
      ('products','karat',5,2),
      ('products','markup_percent',7,3),
      ('products','labor_value',14,4),
      ('products','seller_profit_percent',8,4),
      ('products','commission_percent',8,4),
      ('products','vat_percent',8,4),
      ('market_quotes','price_toman',18,2),
      ('store_settings','default_markup_percent',7,3),
      ('order_items','weight_grams',12,3),
      ('order_items','karat',5,2)
    ) AS expected(table_name,column_name,precision_value,scale_value)
  LOOP
    SELECT numeric_precision, numeric_scale
      INTO actual_precision, actual_scale
      FROM information_schema.columns
     WHERE table_schema='public'
       AND table_name=item.table_name
       AND column_name=item.column_name;
    IF NOT FOUND OR actual_precision <> item.precision_value OR actual_scale <> item.scale_value THEN
      RAISE EXCEPTION 'Unexpected typmod for %.%: expected NUMERIC(%,%), got NUMERIC(%,%)',
        item.table_name,item.column_name,item.precision_value,item.scale_value,
        actual_precision,actual_scale;
    END IF;
  END LOOP;

  -- Prices and order calculation snapshots use signed BIGINT, not NUMERIC.
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='products' AND column_name='price_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='unit_price_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='line_total_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='gold_value_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='labor_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='seller_profit_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='commission_toman') <> 'bigint'
     OR (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='vat_toman') <> 'bigint' THEN
    RAISE EXCEPTION 'Price and order snapshot columns must remain BIGINT';
  END IF;

  IF 9223372036854775807::bigint <> 9223372036854775807 THEN
    RAISE EXCEPTION 'BIGINT maximum boundary mismatch';
  END IF;
  BEGIN
    PERFORM 9223372036854775808::numeric::bigint;
    RAISE EXCEPTION 'BIGINT overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;

  -- order_items.gold_rate_toman is intentionally unconstrained NUMERIC in this draft.
  SELECT numeric_precision, numeric_scale
    INTO actual_precision, actual_scale
    FROM information_schema.columns
   WHERE table_schema='public' AND table_name='order_items' AND column_name='gold_rate_toman';
  IF NOT FOUND OR actual_precision IS NOT NULL OR actual_scale IS NOT NULL THEN
    RAISE EXCEPTION 'order_items.gold_rate_toman must remain unconstrained NUMERIC in this draft';
  END IF;

  -- PostgreSQL assignment rounds to declared scale before checking precision.
  IF 999999999.9994::numeric(12,3) <> 999999999.999::numeric THEN
    RAISE EXCEPTION 'NUMERIC(12,3) near-limit rounding mismatch';
  END IF;
  IF 999.994::numeric(5,2) <> 999.99::numeric THEN
    RAISE EXCEPTION 'NUMERIC(5,2) near-limit rounding mismatch';
  END IF;
  IF 9999.9986::numeric(7,3) <> 9999.999::numeric THEN
    RAISE EXCEPTION 'NUMERIC(7,3) near-limit rounding mismatch';
  END IF;
  IF 9999999999.99994::numeric(14,4) <> 9999999999.9999::numeric THEN
    RAISE EXCEPTION 'NUMERIC(14,4) near-limit rounding mismatch';
  END IF;
  IF 9999.99994::numeric(8,4) <> 9999.9999::numeric THEN
    RAISE EXCEPTION 'NUMERIC(8,4) near-limit rounding mismatch';
  END IF;
  IF 9999999999999999.994::numeric(18,2) <> 9999999999999999.99::numeric THEN
    RAISE EXCEPTION 'NUMERIC(18,2) near-limit rounding mismatch';
  END IF;

  -- Values that round into an extra integer digit must raise numeric_value_out_of_range.
  BEGIN
    PERFORM 999999999.9995::numeric(12,3);
    RAISE EXCEPTION 'NUMERIC(12,3) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
  BEGIN
    PERFORM 999.995::numeric(5,2);
    RAISE EXCEPTION 'NUMERIC(5,2) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
  BEGIN
    PERFORM 9999.9995::numeric(7,3);
    RAISE EXCEPTION 'NUMERIC(7,3) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
  BEGIN
    PERFORM 9999999999.99995::numeric(14,4);
    RAISE EXCEPTION 'NUMERIC(14,4) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
  BEGIN
    PERFORM 9999.99995::numeric(8,4);
    RAISE EXCEPTION 'NUMERIC(8,4) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
  BEGIN
    PERFORM 9999999999999999.995::numeric(18,2);
    RAISE EXCEPTION 'NUMERIC(18,2) overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;
END
$$;
