-- Stage 24 shipping arithmetic contract.
-- Disposable PostgreSQL CI only; uses a temporary table and changes no application rows.
\set ON_ERROR_STOP on
BEGIN;
CREATE TEMP TABLE shipping_contract_probe (
  subtotal_toman bigint NOT NULL CHECK (subtotal_toman > 0),
  shipping_toman bigint NOT NULL CHECK (shipping_toman >= 0),
  total_toman bigint NOT NULL,
  CHECK (total_toman = subtotal_toman + shipping_toman)
) ON COMMIT DROP;

-- Source-compatible no-policy behavior: shipping is zero.
INSERT INTO shipping_contract_probe VALUES (125000, 0, 125000);
-- A future approved policy may provide a positive server-calculated fee.
INSERT INTO shipping_contract_probe VALUES (125000, 25000, 150000);

DO $$
BEGIN
  BEGIN
    INSERT INTO shipping_contract_probe VALUES (125000, -1, 124999);
    RAISE EXCEPTION 'negative shipping unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;

  BEGIN
    INSERT INTO shipping_contract_probe VALUES (125000, 25000, 125000);
    RAISE EXCEPTION 'subtotal/shipping/total mismatch unexpectedly accepted';
  EXCEPTION WHEN check_violation THEN
    NULL;
  END;
END $$;

DO $$
BEGIN
  IF (SELECT count(*) FROM shipping_contract_probe) <> 2 THEN
    RAISE EXCEPTION 'shipping contract probe expected exactly two valid rows';
  END IF;
END $$;
ROLLBACK;
