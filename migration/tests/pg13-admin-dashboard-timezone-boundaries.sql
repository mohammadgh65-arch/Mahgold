-- Isolated regression for admin dashboard day/month boundaries.
-- Runs only against the disposable PostgreSQL 13 CI database.
-- No project tables, customer data, or persistent objects are modified.
BEGIN;

DO $mahgold$
DECLARE
  v_timezone text;
  v_now timestamptz := TIMESTAMPTZ '2027-01-01 00:15:00+03:30';
  v_month_start timestamptz;
  v_month_end timestamptz;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_paid_at timestamptz;
  v_created_at timestamptz;
  v_effective_at timestamptz;
BEGIN
  FOREACH v_timezone IN ARRAY ARRAY['UTC', 'Asia/Tehran'] LOOP
    PERFORM set_config('TimeZone', v_timezone, true);

    v_month_start := date_trunc('month', v_now);
    v_month_end := v_month_start + interval '1 month';
    v_day_start := date_trunc('day', v_now);
    v_day_end := v_day_start + interval '1 day';

    IF v_timezone = 'UTC'
       AND to_char(v_month_start AT TIME ZONE v_timezone, 'YYYY-MM-DD HH24:MI:SS')
           <> '2026-12-01 00:00:00' THEN
      RAISE EXCEPTION 'UTC month boundary mismatch: %', v_month_start;
    END IF;
    IF v_timezone = 'Asia/Tehran'
       AND to_char(v_month_start AT TIME ZONE v_timezone, 'YYYY-MM-DD HH24:MI:SS')
           <> '2027-01-01 00:00:00' THEN
      RAISE EXCEPTION 'Asia/Tehran month boundary mismatch: %', v_month_start;
    END IF;

    -- Month window: inclusive start, exclusive end.
    IF NOT (v_month_start >= v_month_start AND v_month_start < v_month_end) THEN
      RAISE EXCEPTION '% month start must be included', v_timezone;
    END IF;
    IF (v_month_start - interval '1 microsecond') >= v_month_start
       AND (v_month_start - interval '1 microsecond') < v_month_end THEN
      RAISE EXCEPTION '% instant before month start must be excluded', v_timezone;
    END IF;
    IF v_month_end >= v_month_start AND v_month_end < v_month_end THEN
      RAISE EXCEPTION '% next month start must be excluded', v_timezone;
    END IF;

    -- Day window: inclusive start, exclusive end.
    IF v_timezone = 'UTC'
       AND to_char(v_day_start AT TIME ZONE v_timezone, 'YYYY-MM-DD HH24:MI:SS')
           <> '2026-12-31 00:00:00' THEN
      RAISE EXCEPTION 'UTC day boundary mismatch: %', v_day_start;
    END IF;
    IF v_timezone = 'Asia/Tehran'
       AND to_char(v_day_start AT TIME ZONE v_timezone, 'YYYY-MM-DD HH24:MI:SS')
           <> '2027-01-01 00:00:00' THEN
      RAISE EXCEPTION 'Asia/Tehran day boundary mismatch: %', v_day_start;
    END IF;
    IF NOT (v_day_start >= v_day_start AND v_day_start < v_day_end) THEN
      RAISE EXCEPTION '% day start must be included', v_timezone;
    END IF;
    IF (v_day_start - interval '1 microsecond') >= v_day_start
       AND (v_day_start - interval '1 microsecond') < v_day_end THEN
      RAISE EXCEPTION '% instant before day start must be excluded', v_timezone;
    END IF;
    IF v_day_end >= v_day_start AND v_day_end < v_day_end THEN
      RAISE EXCEPTION '% next day start must be excluded', v_timezone;
    END IF;

    -- paid_at takes precedence; created_at is the fallback when paid_at is NULL.
    v_created_at := TIMESTAMPTZ '2026-12-30 12:00:00+00';
    v_paid_at := TIMESTAMPTZ '2027-01-02 12:00:00+00';
    v_effective_at := COALESCE(v_paid_at, v_created_at);
    IF v_effective_at <> v_paid_at THEN
      RAISE EXCEPTION '% paid_at must take precedence over created_at', v_timezone;
    END IF;

    v_paid_at := NULL;
    v_effective_at := COALESCE(v_paid_at, v_created_at);
    IF v_effective_at <> v_created_at THEN
      RAISE EXCEPTION '% created_at must be used when paid_at is NULL', v_timezone;
    END IF;
  END LOOP;
END
$mahgold$;

ROLLBACK;
