-- Order amount arithmetic boundaries for the disposable PostgreSQL 13 CI database.
-- Expression-only tests; no customer, order, inventory or payment rows are written.
\set ON_ERROR_STOP on
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns
       WHERE table_schema='public' AND table_name='order_items' AND column_name='quantity') <> 'integer' THEN
    RAISE EXCEPTION 'order_items.quantity must remain integer';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.order_items'::regclass
       AND conname='order_items_line_math_check'
  ) THEN
    RAISE EXCEPTION 'order_items line total arithmetic constraint is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.orders'::regclass
       AND conname='orders_total_consistency'
  ) THEN
    RAISE EXCEPTION 'orders total consistency constraint is missing';
  END IF;

  -- Values inside the JavaScript safe integer range and PostgreSQL BIGINT range.
  IF 9007199254740991::bigint * 1::integer <> 9007199254740991::bigint THEN
    RAISE EXCEPTION 'JavaScript safe integer boundary multiplication mismatch';
  END IF;
  IF 9223372036854775806::bigint + 1::bigint <> 9223372036854775807::bigint THEN
    RAISE EXCEPTION 'PostgreSQL BIGINT maximum addition mismatch';
  END IF;

  -- A line-total multiplication overflow must fail, not wrap or silently truncate.
  BEGIN
    PERFORM 9223372036854775807::bigint * 2::integer;
    RAISE EXCEPTION 'BIGINT line multiplication overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;

  -- An order subtotal + shipping addition overflow must fail.
  BEGIN
    PERFORM 9223372036854775807::bigint + 1::bigint;
    RAISE EXCEPTION 'BIGINT order total addition overflow was not rejected';
  EXCEPTION WHEN numeric_value_out_of_range THEN NULL;
  END;

  -- Quantity is currently only constrained to be positive in order_items.
  -- Cart quantity is capped at 99; API order creation must enforce an approved cap.
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid='public.customer_cart_items'::regclass
       AND pg_get_constraintdef(oid) LIKE '%quantity%99%'
  ) THEN
    RAISE EXCEPTION 'Customer cart quantity 1..99 constraint is missing';
  END IF;
END
$$;
