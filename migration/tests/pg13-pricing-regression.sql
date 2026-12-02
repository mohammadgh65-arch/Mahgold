-- PostgreSQL 13.23 pricing arithmetic cross-checks.
-- Disposable CI database only. No application tables are modified.
\set ON_ERROR_STOP on
DO $$
DECLARE
  v_gold numeric;
  v_labor numeric;
  v_profit numeric;
  v_commission numeric;
  v_vat numeric;
  v_total numeric;
BEGIN
  -- Vector 1: fractional karat, percentage labor, fractional profit/commission.
  v_gold := 2.375::numeric * 5123456.78::numeric * (21.60::numeric / 18::numeric);
  v_labor := v_gold * 8.1250::numeric / 100::numeric;
  v_profit := (v_gold + v_labor) * 7.2500::numeric / 100::numeric;
  v_commission := (v_gold + v_labor + v_profit) * 1.7500::numeric / 100::numeric;
  v_vat := (v_labor + v_profit + v_commission) * 10::numeric / 100::numeric;
  v_total := v_gold + v_labor + v_profit + v_commission + v_vat;
  IF round(v_total) <> 17491964 THEN
    RAISE EXCEPTION 'percentage-labor vector mismatch: %, rounded %', v_total, round(v_total);
  END IF;

  -- Vector 2: minimum representable product weight, per-gram labor.
  v_gold := 0.001::numeric * 9999999.99::numeric * (14.50::numeric / 18::numeric);
  v_labor := 0.001::numeric * 12345.6789::numeric;
  v_profit := (v_gold + v_labor) * 3.3333::numeric / 100::numeric;
  v_commission := (v_gold + v_labor + v_profit) * 0.1250::numeric / 100::numeric;
  v_vat := (v_labor + v_profit + v_commission) * 10::numeric / 100::numeric;
  v_total := v_gold + v_labor + v_profit + v_commission + v_vat;
  IF round(v_total) <> 8376 THEN
    RAISE EXCEPTION 'per-gram labor vector mismatch: %, rounded %', v_total, round(v_total);
  END IF;

  -- Vector 3: fixed labor, high but valid karat, fractional percentages.
  v_gold := 3.125::numeric * 4567890.12::numeric * (22.50::numeric / 18::numeric);
  v_labor := 98765.4321::numeric;
  v_profit := (v_gold + v_labor) * 6.7890::numeric / 100::numeric;
  v_commission := (v_gold + v_labor + v_profit) * 2.3456::numeric / 100::numeric;
  v_vat := (v_labor + v_profit + v_commission) * 10::numeric / 100::numeric;
  v_total := v_gold + v_labor + v_profit + v_commission + v_vat;
  IF round(v_total) <> 19786223 THEN
    RAISE EXCEPTION 'fixed-labor vector mismatch: %, rounded %', v_total, round(v_total);
  END IF;

  -- Vector 4: tiny positive weight/rate, ensuring no negative/overflow artifacts.
  v_gold := 0.001::numeric * 0.01::numeric * (24.00::numeric / 18::numeric);
  v_labor := v_gold * 0.0001::numeric / 100::numeric;
  v_profit := 0;
  v_commission := 0;
  v_vat := (v_labor + v_profit + v_commission) * 10::numeric / 100::numeric;
  v_total := v_gold + v_labor + v_profit + v_commission + v_vat;
  IF round(v_total) <> 0 OR v_total <= 0 THEN
    RAISE EXCEPTION 'tiny-value vector mismatch: %, rounded %', v_total, round(v_total);
  END IF;
END
$$;
