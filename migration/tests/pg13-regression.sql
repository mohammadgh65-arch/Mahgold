-- Ephemeral PostgreSQL 13 regression tests. Run after 001 and 002 migrations.
-- All fixture writes are rolled back; this file must never be pointed at production.
\set ON_ERROR_STOP on
BEGIN;

DO $$
BEGIN
  IF to_regclass('public.app_users') IS NULL
     OR to_regclass('public.orders') IS NULL
     OR to_regclass('mahgold_private.auth_otps') IS NULL
     OR to_regclass('mahgold_private.admin_mfa_factors') IS NULL THEN
    RAISE EXCEPTION 'Required migration tables are missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.market_quotes'::regclass
      AND attname = 'id' AND attidentity = 'a' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'market_quotes.id must be GENERATED ALWAYS AS IDENTITY';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.orders'::regclass
      AND attname = 'order_number' AND attidentity = 'a' AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION 'orders.order_number must be GENERATED ALWAYS AS IDENTITY';
  END IF;

  IF EXISTS (SELECT 1 FROM public.orders) THEN
    RAISE EXCEPTION 'Fresh staging schema unexpectedly contains orders';
  END IF;
END $$;

-- Admin login purpose must be accepted by the OTP constraint.
INSERT INTO mahgold_private.auth_otps
  (destination, channel, purpose, code_digest, expires_at)
VALUES
  ('admin@example.test', 'email', 'admin_login', repeat('a', 64), now() + interval '5 minutes');

-- Attempts are capped at five.
DO $$
BEGIN
  BEGIN
    INSERT INTO mahgold_private.auth_otps
      (destination, channel, purpose, code_digest, expires_at, attempts)
    VALUES
      ('attempts@example.test', 'email', 'login', repeat('b', 64), now() + interval '5 minutes', 6);
    RAISE EXCEPTION 'OTP attempts constraint did not reject six attempts';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

-- Payment-disabled guard must reject both direct INSERT and UPDATE to paid.
DO $$
DECLARE
  test_order_id uuid;
  history_count integer;
BEGIN
  BEGIN
    INSERT INTO public.orders
      (customer_name, customer_phone, subtotal_toman, total_toman, status)
    VALUES ('CI test', '+989123456789', 100000, 100000, 'paid');
    RAISE EXCEPTION 'Paid order INSERT unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  INSERT INTO public.orders
    (customer_name, customer_phone, subtotal_toman, total_toman)
  VALUES ('CI test', '+989123456789', 100000, 100000)
  RETURNING id INTO test_order_id;

  UPDATE public.orders SET status = 'awaiting_payment' WHERE id = test_order_id;

  BEGIN
    UPDATE public.orders SET status = 'paid' WHERE id = test_order_id;
    RAISE EXCEPTION 'Paid order UPDATE unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  UPDATE public.orders SET status = 'cancelled' WHERE id = test_order_id;

  SELECT count(*) INTO history_count
  FROM public.order_status_events WHERE order_id = test_order_id;

  IF history_count <> 3 THEN
    RAISE EXCEPTION 'Expected 3 order status events, got %', history_count;
  END IF;

  IF (SELECT status FROM public.orders WHERE id = test_order_id) <> 'cancelled' THEN
    RAISE EXCEPTION 'Allowed status transition did not persist';
  END IF;
END $$;

-- Invalid transition must be rejected.
DO $$
DECLARE
  test_order_id uuid;
BEGIN
  INSERT INTO public.orders
    (customer_name, customer_phone, subtotal_toman, total_toman)
  VALUES ('CI transition test', '+989123456789', 100000, 100000)
  RETURNING id INTO test_order_id;

  BEGIN
    UPDATE public.orders SET status = 'completed' WHERE id = test_order_id;
    RAISE EXCEPTION 'Invalid pending -> completed transition unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

ROLLBACK;
