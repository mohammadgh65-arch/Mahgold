-- MAHGOLD STAGE PRICING INSTALLER — REVIEW/APPROVAL REQUIRED
-- Target: mahgoldi_mahgold_stage only; mahgold_ci is allowed for disposable CI rehearsal.
-- Run the whole file as one SQL submission while connected as the restricted cPanel migration login.
-- No Production, Supabase, customer/order data, payment, DNS or external backup operation is performed.
DO $stage_pricing_installer_guard$
BEGIN
  IF current_database() NOT IN ('mahgoldi_mahgold_stage','mahgold_ci') THEN
    RAISE EXCEPTION 'STOP: wrong database; Stage or disposable CI database required';
  END IF;
  IF session_user <> 'mahgoldi' OR current_user <> 'mahgoldi' THEN
    RAISE EXCEPTION 'STOP: connect as the restricted mahgoldi migration login';
  END IF;
  IF (SELECT rolsuper FROM pg_roles WHERE rolname=session_user) THEN
    RAISE EXCEPTION 'STOP: migration login must not be a superuser';
  END IF;
END
$stage_pricing_installer_guard$;


-- ===== READ-ONLY PREFLIGHT (before DDL) =====
-- Read-only compatibility preflight for the existing Mahgold Stage database.
-- PostgreSQL 13.23 compatible. This file performs no DDL, DML, role or extension changes.
-- Run only after selecting the intended Stage database. CI also permits its disposable mahgold_ci database.
-- It checks prerequisites for migrations 022, 023, 024, 025, 030, 032, 044, 045 and 048; it does not apply them.

BEGIN READ ONLY;

DO $stage_pricing_preflight$
DECLARE
  v_failures text[] := ARRAY[]::text[];
  v_rel record;
  v_col record;
  v_count bigint;
  v_has_fingerprint boolean;
  v_function_def text;
  v_step_up_not_null boolean;
  v_db text := current_database();
  v_major integer := current_setting('server_version_num')::integer / 10000;
BEGIN
  RAISE NOTICE 'Mahgold pricing preflight | database=% | user=% | PostgreSQL=%',
    v_db, current_user, current_setting('server_version');

  IF v_major NOT IN (13,16) THEN
    v_failures := array_append(v_failures, 'PostgreSQL major version must be 13 or 16');
  ELSE
    RAISE NOTICE 'PASS | supported PostgreSQL major version %',v_major;
  END IF;

  IF v_db !~ '_stage$' AND v_db <> 'mahgold_ci' THEN
    v_failures := array_append(v_failures, 'Database name is not Stage-scoped');
  ELSE
    RAISE NOTICE 'PASS | Stage-scoped database identity (or disposable CI database)';
  END IF;

  IF to_regnamespace('public') IS NULL OR to_regnamespace('mahgold_private') IS NULL THEN
    v_failures := array_append(v_failures, 'Required public/mahgold_private schema is missing');
  ELSE
    RAISE NOTICE 'PASS | required schemas exist';
  END IF;

  IF to_regprocedure('pg_catalog.sha256(bytea)') IS NULL
     OR to_regprocedure('pg_catalog.gen_random_uuid()') IS NULL THEN
    v_failures := array_append(v_failures, 'PostgreSQL core SHA-256 or UUID function is unavailable');
  ELSE
    RAISE NOTICE 'PASS | core SHA-256 and UUID functions available';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_stage' AND NOT rolsuper
  ) THEN
    v_failures := array_append(v_failures, 'Expected non-superuser owner role mahgoldi_mahgold_stage is missing or unsafe');
  ELSE
    RAISE NOTICE 'PASS | migration owner role exists and is not superuser';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname='mahgoldi_mahgold_api'
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    v_failures := array_append(v_failures, 'Runtime role mahgoldi_mahgold_api is missing or has elevated role attributes');
  ELSE
    RAISE NOTICE 'PASS | runtime API role exists with restricted role attributes';
  END IF;

  -- Existing relations required by the pricing and administrator migrations.
  FOR v_rel IN
    SELECT * FROM (VALUES
      ('public','products'),
      ('public','market_quotes'),
      ('public','store_settings'),
      ('public','categories'),
      ('public','app_users'),
      ('public','store_admins'),
      ('mahgold_private','market_quote_history'),
      ('mahgold_private','auth_sessions'),
      ('mahgold_private','admin_step_up'),
      ('mahgold_private','product_admin_audit')
    ) AS required(schema_name, table_name)
  LOOP
    IF to_regclass(format('%I.%I',v_rel.schema_name,v_rel.table_name)) IS NULL THEN
      v_failures := array_append(v_failures,
        format('Required relation %I.%I is missing',v_rel.schema_name,v_rel.table_name));
    ELSE
      RAISE NOTICE 'PASS | relation %.%',v_rel.schema_name,v_rel.table_name;
    END IF;
  END LOOP;

  -- Columns directly read or written by migrations 022, 023, 024, 025, 044 and 045.
  FOR v_col IN
    SELECT * FROM (VALUES
      ('public','products','id'),('public','products','name'),
      ('public','products','category'),('public','products','description'),
      ('public','products','image_url'),('public','products','weight_grams'),
      ('public','products','karat'),('public','products','price_toman'),
      ('public','products','pricing_mode'),('public','products','stock'),
      ('public','products','is_active'),('public','products','tag'),
      ('public','products','attributes'),('public','products','labor_mode'),
      ('public','products','labor_value'),('public','products','seller_profit_percent'),
      ('public','products','commission_percent'),('public','products','markup_percent'),
      ('public','products','vat_percent'),
      ('public','market_quotes','id'),('public','market_quotes','symbol'),
      ('public','market_quotes','title'),('public','market_quotes','price_toman'),
      ('public','market_quotes','source'),('public','market_quotes','observed_at'),
      ('public','market_quotes','is_live'),('public','market_quotes','provider_updated_at'),
      ('public','store_settings','id'),('public','store_settings','price_provider_status'),
      ('public','store_settings','updated_at'),
      ('public','categories','name'),
      ('public','app_users','id'),('public','app_users','is_active'),('public','app_users','role'),
      ('public','store_admins','user_id'),
      ('mahgold_private','market_quote_history','id'),
      ('mahgold_private','market_quote_history','quote_id'),
      ('mahgold_private','market_quote_history','symbol'),
      ('mahgold_private','market_quote_history','price_toman'),
      ('mahgold_private','market_quote_history','source'),
      ('mahgold_private','market_quote_history','observed_at'),
      ('mahgold_private','market_quote_history','provider_updated_at'),
      ('mahgold_private','auth_sessions','id'),
      ('mahgold_private','auth_sessions','token_digest'),
      ('mahgold_private','auth_sessions','user_id'),
      ('mahgold_private','auth_sessions','revoked_at'),
      ('mahgold_private','auth_sessions','expires_at'),
      ('mahgold_private','admin_step_up','id'),
      ('mahgold_private','admin_step_up','user_id'),
      ('mahgold_private','admin_step_up','proof_digest'),
      ('mahgold_private','admin_step_up','action_scope'),
      ('mahgold_private','admin_step_up','consumed_at'),
      ('mahgold_private','admin_step_up','revoked_at'),
      ('mahgold_private','admin_step_up','expires_at'),
      ('mahgold_private','product_admin_audit','admin_user_id'),
      ('mahgold_private','product_admin_audit','product_id'),
      ('mahgold_private','product_admin_audit','action'),
      ('mahgold_private','product_admin_audit','before_data'),
      ('mahgold_private','product_admin_audit','after_data'),
      ('mahgold_private','product_admin_audit','created_at')
    ) AS required(schema_name,table_name,column_name)
  LOOP
    IF to_regclass(format('%I.%I',v_col.schema_name,v_col.table_name)) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM pg_attribute a
         WHERE a.attrelid=to_regclass(format('%I.%I',v_col.schema_name,v_col.table_name))
           AND a.attname=v_col.column_name
           AND a.attnum > 0 AND NOT a.attisdropped
       ) THEN
      v_failures := array_append(v_failures,
        format('Required column %I.%I.%I is missing',
          v_col.schema_name,v_col.table_name,v_col.column_name));
    END IF;
  END LOOP;

  -- Preserve the project rule that every administrator quote mutation requires Step-up MFA.
  -- Migrations 030 and 032 are deliberately excluded: they replace Step-up with session-only authorization.
  IF to_regclass('mahgold_private.provider_handoff_authorizations') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM unnest(ARRAY[
        'id','symbol','quote_id','actor_user_id','step_up_id','reason',
        'expires_at','consumed_at','revoked_at'
      ]) AS expected(column_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid=to_regclass('mahgold_private.provider_handoff_authorizations')
          AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
      )
    ) THEN
      v_failures := array_append(v_failures,
        'Existing provider_handoff_authorizations table is missing required MFA-gated 025 columns');
    ELSE
      SELECT a.attnotnull INTO v_step_up_not_null
      FROM pg_attribute a
      WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
        AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
      IF v_step_up_not_null IS DISTINCT FROM true THEN
        EXECUTE 'SELECT count(*) FROM mahgold_private.provider_handoff_authorizations WHERE step_up_id IS NULL'
          INTO v_count;
        IF v_count > 0 THEN
          v_failures := array_append(v_failures,
            format('provider handoff authorization has %s rows without Step-up MFA evidence',v_count));
        ELSE
          RAISE NOTICE 'READY | migration 032 must restore provider handoff step_up_id NOT NULL before certification';
        END IF;
      ELSE
        RAISE NOTICE 'PASS | provider handoff authorization retains mandatory Step-up MFA';
      END IF;
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 025 creates provider_handoff_authorizations with mandatory Step-up MFA';
  END IF;

  IF to_regclass('mahgold_private.manual_quote_audit') IS NOT NULL THEN
    SELECT a.attnotnull INTO v_step_up_not_null
    FROM pg_attribute a
    WHERE a.attrelid='mahgold_private.manual_quote_audit'::regclass
      AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
    IF v_step_up_not_null IS DISTINCT FROM true THEN
      EXECUTE 'SELECT count(*) FROM mahgold_private.manual_quote_audit WHERE step_up_id IS NULL'
        INTO v_count;
      IF v_count > 0 THEN
        v_failures := array_append(v_failures,
          format('manual quote audit has %s rows without Step-up MFA evidence',v_count));
      ELSE
        RAISE NOTICE 'READY | migration 030 must restore manual quote step_up_id NOT NULL before certification';
      END IF;
    ELSE
      RAISE NOTICE 'PASS | manual quote audit retains mandatory Step-up MFA';
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 024 creates the MFA-gated manual quote audit';
  END IF;

  IF to_regprocedure('mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)') IS NOT NULL THEN
    SELECT pg_get_functiondef(
      'mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)'::regprocedure
    ) INTO v_function_def;
    IF position('admin_step_up' IN v_function_def)=0
       OR position('market_quotes.write' IN v_function_def)=0 THEN
      RAISE NOTICE 'READY | migration 030 must restore Step-up MFA enforcement before certification';
    ELSE
      RAISE NOTICE 'PASS | manual quote mutation function enforces Step-up MFA';
    END IF;
  END IF;

  IF to_regprocedure('mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)') IS NOT NULL THEN
    SELECT pg_get_functiondef(
      'mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)'::regprocedure
    ) INTO v_function_def;
    IF position('admin_step_up' IN v_function_def)=0
       OR position('market_quotes.write' IN v_function_def)=0 THEN
      RAISE NOTICE 'READY | migration 032 must restore Step-up MFA enforcement before certification';
    ELSE
      RAISE NOTICE 'PASS | provider handoff function enforces Step-up MFA';
    END IF;
  END IF;

  IF to_regclass('mahgold_private.provider_handoff_audit') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM unnest(ARRAY[
        'authorization_id','quote_history_id','quote_id','actor_user_id',
        'previous_manual_price_toman','accepted_provider_price_toman','reason'
      ]) AS expected(column_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid=to_regclass('mahgold_private.provider_handoff_audit')
          AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
      )
    ) THEN
      v_failures := array_append(v_failures,
        'Existing provider_handoff_audit table is missing required 025 columns');
    ELSE
      RAISE NOTICE 'PASS | provider handoff audit schema';
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 025 creates provider_handoff_audit';
  END IF;

  IF to_regprocedure('mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)') IS NULL THEN
    v_failures := array_append(v_failures, 'Existing Talasanj quote-ingest function signature is missing');
  ELSE
    RAISE NOTICE 'PASS | existing Talasanj quote-ingest function signature';
  END IF;

  IF to_regprocedure('mahgold_private.admin_save_product(text,text,uuid,jsonb)') IS NULL THEN
    v_failures := array_append(v_failures, 'Existing administrator product-save function signature is missing');
  ELSE
    RAISE NOTICE 'PASS | existing administrator product-save function signature';
  END IF;

  -- Migration 022 adds the fingerprint column; all baseline history checks are read-only.
  IF to_regclass('mahgold_private.market_quote_history') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY['id','quote_id','symbol','price_toman','source','observed_at','provider_updated_at']) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('mahgold_private.market_quote_history')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='mahgold_private'
        AND table_name='market_quote_history'
        AND column_name='observation_fingerprint'
    ) INTO v_has_fingerprint;

    IF v_has_fingerprint THEN
      EXECUTE 'SELECT count(*) FROM mahgold_private.market_quote_history WHERE observation_fingerprint IS NULL'
        INTO v_count;
      IF v_count > 0 THEN
        v_failures := array_append(v_failures,
          format('market_quote_history has %s null observation fingerprints',v_count));
      ELSE
        RAISE NOTICE 'PASS | existing observation fingerprints are non-null';
      END IF;
    ELSE
      RAISE NOTICE 'READY | migration 022 must add observation_fingerprint';
    END IF;

    EXECUTE $sql$
      SELECT count(*) FROM (
        SELECT source,symbol,
          encode(sha256(convert_to(
            source || chr(31) || symbol || chr(31) ||
            floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
            to_char(price_toman,'FM9999999999999990.00'),
            'UTF8'
          )),'hex') AS fingerprint
        FROM mahgold_private.market_quote_history
        GROUP BY source,symbol,
          encode(sha256(convert_to(
            source || chr(31) || symbol || chr(31) ||
            floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
            to_char(price_toman,'FM9999999999999990.00'),
            'UTF8'
          )),'hex')
        HAVING count(*) > 1
      ) duplicate_observations
    $sql$ INTO v_count;

    IF v_count > 0 THEN
      RAISE NOTICE 'INFO | % exact historical replay groups will be retained; migration 022 uses a non-unique lookup index and does not delete or merge history',v_count;
    ELSE
      RAISE NOTICE 'PASS | no historical replay groups found';
    END IF;

    EXECUTE 'SELECT count(*) FROM mahgold_private.market_quote_history
             WHERE source IS NULL OR symbol IS NULL OR observed_at IS NULL OR price_toman IS NULL'
      INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('market_quote_history contains %s rows with null fingerprint inputs',v_count));
    ELSE
      RAISE NOTICE 'PASS | observation fingerprint inputs are non-null';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | history data checks require mahgold_private.market_quote_history';
  END IF;

  IF to_regclass('public.products') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY[
         'category','pricing_mode','weight_grams','karat','labor_mode','labor_value',
         'seller_profit_percent','commission_percent','markup_percent','vat_percent'
       ]) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('public.products')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    EXECUTE $sql$
      SELECT count(*) FROM public.products
      WHERE pricing_mode='auto'
        AND category NOT IN (
          'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
          'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('%s automatic products are outside the verified jewelry category allow-list',v_count));
    ELSE
      RAISE NOTICE 'PASS | all automatic products use supported jewelry categories';
    END IF;

    EXECUTE $sql$
      SELECT count(*) FROM public.products
      WHERE pricing_mode='auto'
        AND (
          weight_grams IS NULL OR weight_grams <= 0
          OR karat IS NULL OR karat <= 0 OR karat > 24
          OR labor_mode IS NULL OR labor_mode NOT IN ('percent','per_gram','fixed')
          OR labor_value IS NULL OR labor_value < 0
          OR seller_profit_percent IS NULL OR seller_profit_percent < 0
          OR commission_percent IS NULL OR commission_percent < 0
          OR markup_percent IS DISTINCT FROM 0::numeric
          OR vat_percent IS DISTINCT FROM 10::numeric
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('%s automatic products have unreconciled pricing inputs',v_count));
    ELSE
      RAISE NOTICE 'PASS | automatic product pricing inputs satisfy fail-closed contract';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | product data checks require public.products';
  END IF;

  IF to_regclass('public.market_quotes') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY['symbol','source','is_live']) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('public.market_quotes')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    EXECUTE $sql$
      SELECT count(*) FROM public.market_quotes
      WHERE symbol='gold_18k'
        AND NOT (
          (source='talasanj' AND is_live=true)
          OR (source='manual' AND is_live=false)
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        'Current gold_18k quote has a source/is_live mismatch');
    ELSE
      RAISE NOTICE 'PASS | current gold_18k quote source/live contract';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | quote data checks require public.market_quotes';
  END IF;

  RAISE NOTICE 'INFO | migrations 023, 025/032 and 044 create their own audit/provenance tables; their absence before installation is expected';

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'MAHGOLD_PRICING_PREFLIGHT_BLOCKED: %',
      array_to_string(v_failures,'; ');
  END IF;

  RAISE NOTICE 'RESULT | PASS | compatibility checks found no blocking issue';
END
$stage_pricing_preflight$;

ROLLBACK;

-- ===== MIGRATION migration/022_talasanj_observation_dedup_pg13_DRAFT.sql =====
-- Stage 43B: deterministic observation-level deduplication for Talasanj.
-- PostgreSQL 13 compatible. Draft only; never execute against live/production databases.
-- This does NOT add provider event identity and does NOT reprice products.
BEGIN;

ALTER TABLE mahgold_private.market_quote_history
  ADD COLUMN IF NOT EXISTS observation_fingerprint text;

-- Backfill every historical row deterministically. Legacy exact replays are
-- retained because audit tables may reference their IDs; they are not deleted or merged.
UPDATE mahgold_private.market_quote_history
SET observation_fingerprint = encode(
  sha256(convert_to(
    source || chr(31) || symbol || chr(31) ||
    floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
    to_char(price_toman, 'FM9999999999999990.00'),
    'UTF8'
  )),
  'hex'
)
WHERE observation_fingerprint IS NULL;

ALTER TABLE mahgold_private.market_quote_history
  ALTER COLUMN observation_fingerprint SET NOT NULL;

DO $constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid='mahgold_private.market_quote_history'::regclass
      AND conname='market_quote_history_fingerprint_format_check'
  ) THEN
    ALTER TABLE mahgold_private.market_quote_history
      ADD CONSTRAINT market_quote_history_fingerprint_format_check
      CHECK (observation_fingerprint ~ '^[0-9a-f]{64}$');
  END IF;
END
$constraint$;

-- The advisory transaction lock in the ingest function serializes all accepted
-- provider writes. A non-unique lookup index preserves legacy duplicate rows and
-- their foreign-key/audit references while still making replay lookup efficient.
DROP INDEX IF EXISTS mahgold_private.market_quote_history_observation_uq;
CREATE INDEX IF NOT EXISTS market_quote_history_observation_idx
  ON mahgold_private.market_quote_history(source, symbol, observation_fingerprint, id);

CREATE OR REPLACE FUNCTION mahgold_private.ingest_talasanj_gold18_quote(
  p_price_toman numeric,
  p_observed_at timestamptz,
  p_provider_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_existing_history mahgold_private.market_quote_history%ROWTYPE;
  v_history_id bigint;
  v_fingerprint text;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < v_now - interval '5 minutes'
     OR p_observed_at > v_now + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < v_now - interval '5 minutes'
        OR p_provider_updated_at > v_now + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  -- Provider + symbol serialization prevents concurrent deliveries from racing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  v_fingerprint := encode(
    sha256(convert_to(
      'talasanj' || chr(31) || 'gold_18k' || chr(31) ||
      floor(extract(epoch FROM p_observed_at) * 1000)::bigint::text || chr(31) ||
      to_char(p_price_toman, 'FM9999999999999990.00'),
      'UTF8'
    )),
    'hex'
  );

  -- Exact replay is idempotent even if a newer quote has since become current.
  SELECT * INTO v_existing_history
  FROM mahgold_private.market_quote_history
  WHERE source='talasanj' AND symbol='gold_18k'
    AND observation_fingerprint=v_fingerprint
  ORDER BY id
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate',true,
      'quote_id',v_existing_history.quote_id,
      'history_id',v_existing_history.id,
      'symbol','gold_18k',
      'source','talasanj',
      'observed_at',v_existing_history.observed_at
    );
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;

  IF FOUND THEN
    -- Provider sync never performs a source handoff or overwrites a manual quote.
    IF v_quote.source <> 'talasanj' THEN
      RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
    END IF;
    IF p_observed_at < v_quote.observed_at THEN
      RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
    END IF;
    IF p_observed_at = v_quote.observed_at THEN
      IF p_price_toman = v_quote.price_toman THEN
        RETURN jsonb_build_object(
          'duplicate',true,'quote_id',v_quote.id,'history_id',NULL,
          'symbol','gold_18k','source','talasanj','observed_at',v_quote.observed_at
        );
      END IF;
      RAISE EXCEPTION 'conflicting_talasanj_observation_at_same_timestamp' USING ERRCODE='22023';
    END IF;

    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='talasanj',
        observed_at=p_observed_at,
        is_live=true,
        provider_updated_at=p_provider_updated_at
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',
      p_observed_at,true,p_provider_updated_at
    ) RETURNING * INTO v_quote;
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at,v_fingerprint
  ) RETURNING id INTO v_history_id;

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE
    SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
    'duplicate',false,
    'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live
  );
END;
$$;

ALTER TABLE mahgold_private.market_quote_history OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.market_quote_history FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz) TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/025_admin_talasanj_handoff_pg13_DRAFT.sql =====
-- Stage 43J: explicit MFA-gated one-observation handoff from manual to Talasanj.
-- Draft only; apply exclusively to disposable PostgreSQL 13 in CI until separately approved.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL CHECK (symbol='gold_18k'),
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS provider_handoff_one_pending_per_symbol_idx
  ON mahgold_private.provider_handoff_authorizations(symbol)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS provider_handoff_expiry_idx
  ON mahgold_private.provider_handoff_authorizations(expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_id uuid NOT NULL UNIQUE
    REFERENCES mahgold_private.provider_handoff_authorizations(id) ON DELETE RESTRICT,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  previous_manual_price_toman numeric(18,2) NOT NULL CHECK (previous_manual_price_toman > 0),
  accepted_provider_price_toman numeric(18,2) NOT NULL CHECK (accepted_provider_price_toman > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS provider_handoff_audit_created_idx
  ON mahgold_private.provider_handoff_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(
  p_session_digest text,
  p_step_up_digest text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_authorization_id uuid;
  v_now timestamptz := transaction_timestamp();
  v_reason text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_provider_handoff_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  IF NOT FOUND OR v_quote.source <> 'manual' OR v_quote.is_live <> false THEN
    RAISE EXCEPTION 'manual_quote_required_for_provider_handoff' USING ERRCODE='22023';
  END IF;

  UPDATE mahgold_private.provider_handoff_authorizations
  SET revoked_at=v_now
  WHERE symbol='gold_18k' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at <= v_now;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;

  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  INSERT INTO mahgold_private.provider_handoff_authorizations(
    symbol,quote_id,actor_user_id,step_up_id,reason,created_at,expires_at
  ) VALUES(
    'gold_18k',v_quote.id,v_admin,v_step_up_id,v_reason,v_now,v_now+interval '5 minutes'
  ) RETURNING id INTO v_authorization_id;

  RETURN jsonb_build_object(
    'authorization_id',v_authorization_id,
    'symbol','gold_18k',
    'quote_id',v_quote.id,
    'source','manual',
    'authorized_next_source','talasanj',
    'expires_at',v_now+interval '5 minutes',
    'one_observation_only',true
  );
END;
$$;

ALTER TABLE mahgold_private.provider_handoff_authorizations OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.provider_handoff_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.provider_handoff_authorizations,
  mahgold_private.provider_handoff_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql =====
-- Stage 43C: atomic Talasanj quote + all eligible auto-product repricing + provenance.
-- PostgreSQL 13 compatible. Draft only; CI uses synthetic rows in a disposable database.
-- This migration is NOT included in the guarded Stage installer and is NOT deployed.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.quote_pricing_batch_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  observation_fingerprint text NOT NULL UNIQUE
    CHECK (observation_fingerprint ~ '^[0-9a-f]{64}$'),
  provider text NOT NULL CHECK (provider = 'talasanj'),
  symbol text NOT NULL CHECK (symbol = 'gold_18k'),
  formula_version smallint NOT NULL CHECK (formula_version = 1),
  eligible_product_count integer NOT NULL CHECK (eligible_product_count >= 0),
  changed_product_count integer NOT NULL CHECK (
    changed_product_count >= 0 AND changed_product_count <= eligible_product_count
  ),
  evaluated_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS quote_pricing_batch_audit_evaluated_idx
  ON mahgold_private.quote_pricing_batch_audit(evaluated_at DESC);

CREATE TABLE IF NOT EXISTS mahgold_private.product_price_provenance (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quote_history_id bigint NOT NULL
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  formula_version smallint NOT NULL CHECK (formula_version = 1),
  previous_price_toman bigint NOT NULL CHECK (previous_price_toman >= 0),
  new_price_toman bigint NOT NULL CHECK (new_price_toman >= 0),
  calculation_breakdown jsonb NOT NULL
    CHECK (jsonb_typeof(calculation_breakdown) = 'object'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE(product_id, quote_history_id),
  CHECK (previous_price_toman <> new_price_toman)
);
CREATE INDEX IF NOT EXISTS product_price_provenance_product_created_idx
  ON mahgold_private.product_price_provenance(product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS product_price_provenance_quote_idx
  ON mahgold_private.product_price_provenance(quote_history_id);

CREATE OR REPLACE FUNCTION mahgold_private.reprice_products_for_quote(
  p_quote_id bigint,
  p_history_id bigint
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_product public.products%ROWTYPE;
  v_eligible_count integer := 0;
  v_changed_count integer := 0;
  v_base numeric;
  v_labor numeric;
  v_profit numeric;
  v_commission numeric;
  v_vat numeric;
  v_total numeric;
  v_rounded_price numeric;
  v_new_price bigint;
BEGIN
  IF p_quote_id IS NULL OR p_history_id IS NULL THEN
    RAISE EXCEPTION 'quote_repricing_context_required' USING ERRCODE='22023';
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE id=p_quote_id
  FOR SHARE;
  IF NOT FOUND OR v_quote.symbol <> 'gold_18k' OR v_quote.price_toman <= 0
     OR NOT ((v_quote.source='talasanj' AND v_quote.is_live=true)
          OR (v_quote.source='manual' AND v_quote.is_live=false))
     OR NOT EXISTS (
       SELECT 1 FROM mahgold_private.market_quote_history h
       WHERE h.id=p_history_id AND h.quote_id=p_quote_id
         AND h.symbol='gold_18k' AND h.source=v_quote.source
         AND h.price_toman=v_quote.price_toman
     ) THEN
    RAISE EXCEPTION 'quote_repricing_context_invalid' USING ERRCODE='22023';
  END IF;

  -- The category allow-list mirrors the verified source pricing function.
  -- Inactive products are deliberately included. Lock rows in UUID order.
  FOR v_product IN
    SELECT p.*
    FROM public.products p
    WHERE p.pricing_mode='auto'
      AND p.category IN (
        'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
        'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
      )
    ORDER BY p.id
    FOR UPDATE OF p
  LOOP
    v_eligible_count := v_eligible_count + 1;

    -- Fail closed instead of silently publishing a price under an unreconciled setup.
    IF v_product.weight_grams IS NULL OR v_product.weight_grams <= 0
       OR v_product.karat IS NULL OR v_product.karat <= 0 OR v_product.karat > 24
       OR v_product.labor_mode NOT IN ('percent','per_gram','fixed')
       OR v_product.labor_value IS NULL OR v_product.labor_value < 0
       OR v_product.seller_profit_percent IS NULL OR v_product.seller_profit_percent < 0
       OR v_product.commission_percent IS NULL OR v_product.commission_percent < 0
       OR v_product.markup_percent IS DISTINCT FROM 0::numeric
       OR v_product.vat_percent IS DISTINCT FROM 10::numeric THEN
      RAISE EXCEPTION 'invalid_auto_product_pricing_configuration:%', v_product.id
        USING ERRCODE='22023';
    END IF;

    -- Native PostgreSQL NUMERIC evaluation matches the recovered source formula:
    -- retain full intermediate precision and round exactly once at the final Toman.
    v_base := v_product.weight_grams * v_quote.price_toman
      * (v_product.karat / 18.0);
    IF v_product.labor_mode='per_gram' THEN
      v_labor := v_product.weight_grams * v_product.labor_value;
    ELSIF v_product.labor_mode='fixed' THEN
      v_labor := v_product.labor_value;
    ELSE
      v_labor := v_base * v_product.labor_value / 100.0;
    END IF;
    v_profit := (v_base + v_labor) * v_product.seller_profit_percent / 100.0;
    v_commission := (v_base + v_labor + v_profit)
      * v_product.commission_percent / 100.0;
    v_vat := (v_labor + v_profit + v_commission) * 10.0 / 100.0;
    v_total := v_base + v_labor + v_profit + v_commission + v_vat;
    v_rounded_price := round(v_total);

    -- The API calculator intentionally returns a JavaScript safe integer.
    -- Reject before bigint casting so SQL and API cannot diverge or overflow.
    IF v_rounded_price < 0 OR v_rounded_price > 9007199254740991 THEN
      RAISE EXCEPTION 'calculated_price_out_of_range:%', v_product.id
        USING ERRCODE='22003';
    END IF;
    v_new_price := v_rounded_price::bigint;

    IF v_product.price_toman IS DISTINCT FROM v_new_price THEN
      UPDATE public.products
      SET price_toman=v_new_price
      WHERE id=v_product.id;

      INSERT INTO mahgold_private.product_price_provenance(
        product_id,quote_history_id,formula_version,
        previous_price_toman,new_price_toman,calculation_breakdown
      ) VALUES (
        v_product.id,p_history_id,1,
        v_product.price_toman,v_new_price,
        jsonb_build_object(
          'gold_rate_toman',v_quote.price_toman,
          'gold_value_toman',v_base,
          'labor_toman',v_labor,
          'seller_profit_toman',v_profit,
          'commission_toman',v_commission,
          'vat_toman',v_vat,
          'pricing_breakdown',jsonb_build_object(
            'formula_version',1,
            'weight_grams',v_product.weight_grams,
            'karat',v_product.karat,
            'labor_mode',v_product.labor_mode,
            'labor_value',v_product.labor_value,
            'seller_profit_percent',v_product.seller_profit_percent,
            'commission_percent',v_product.commission_percent,
            'vat_percent',v_product.vat_percent
          )
        )
      );
      v_changed_count := v_changed_count + 1;
    END IF;
  END LOOP;

  RETURN jsonb_build_object(
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.ingest_talasanj_gold18_quote(
  p_price_toman numeric,
  p_observed_at timestamptz,
  p_provider_updated_at timestamptz
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_quote public.market_quotes%ROWTYPE;
  v_existing_history mahgold_private.market_quote_history%ROWTYPE;
  v_history_id bigint;
  v_fingerprint text;
  v_now timestamptz := transaction_timestamp();
  v_eligible_count integer := 0;
  v_changed_count integer := 0;
  v_repricing jsonb;
  v_handoff_id uuid;
  v_handoff_actor uuid;
  v_handoff_reason text;
  v_previous_manual_price numeric(18,2);
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_observed_at IS NULL
     OR p_observed_at < v_now - interval '5 minutes'
     OR p_observed_at > v_now + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < v_now - interval '5 minutes'
        OR p_provider_updated_at > v_now + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  -- One serialization domain for this provider/symbol; the lock is transaction-scoped.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  v_fingerprint := encode(
    sha256(convert_to(
      'talasanj' || chr(31) || 'gold_18k' || chr(31) ||
      floor(extract(epoch FROM p_observed_at) * 1000)::bigint::text || chr(31) ||
      to_char(p_price_toman, 'FM9999999999999990.00'),
      'UTF8'
    )),
    'hex'
  );

  -- Replays return the original result and do not repeat pricing side effects.
  SELECT * INTO v_existing_history
  FROM mahgold_private.market_quote_history
  WHERE source='talasanj' AND symbol='gold_18k'
    AND observation_fingerprint=v_fingerprint
  ORDER BY id
  LIMIT 1;
  IF FOUND THEN
    RETURN jsonb_build_object(
      'duplicate',true,'quote_id',v_existing_history.quote_id,
      'history_id',v_existing_history.id,'symbol','gold_18k',
      'source','talasanj','observed_at',v_existing_history.observed_at,
      'repriced_products',0
    );
  END IF;

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;

  IF FOUND THEN
    IF p_observed_at < v_quote.observed_at THEN
      RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
    END IF;
    IF p_observed_at = v_quote.observed_at THEN
      IF v_quote.source='talasanj' AND p_price_toman = v_quote.price_toman THEN
        RETURN jsonb_build_object(
          'duplicate',true,'quote_id',v_quote.id,'history_id',NULL,
          'symbol','gold_18k','source','talasanj',
          'observed_at',v_quote.observed_at,'repriced_products',0
        );
      END IF;
      RAISE EXCEPTION 'conflicting_talasanj_observation_at_same_timestamp' USING ERRCODE='22023';
    END IF;

    IF v_quote.source='manual' AND v_quote.is_live=false THEN
      v_previous_manual_price := v_quote.price_toman;
      SELECT id,actor_user_id,reason
      INTO v_handoff_id,v_handoff_actor,v_handoff_reason
      FROM mahgold_private.provider_handoff_authorizations
      WHERE symbol='gold_18k' AND quote_id=v_quote.id
        AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > v_now
      FOR UPDATE;
      IF v_handoff_id IS NULL THEN
        RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
      END IF;
      UPDATE mahgold_private.provider_handoff_authorizations
      SET consumed_at=v_now
      WHERE id=v_handoff_id AND consumed_at IS NULL AND revoked_at IS NULL
        AND expires_at > v_now;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
      END IF;
    ELSIF v_quote.source <> 'talasanj' OR v_quote.is_live <> true THEN
      RAISE EXCEPTION 'quote_source_handoff_requires_authorized_operation' USING ERRCODE='22023';
    END IF;

    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='talasanj',
        observed_at=p_observed_at,
        is_live=true,
        provider_updated_at=p_provider_updated_at
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',
      p_observed_at,true,p_provider_updated_at
    ) RETURNING * INTO v_quote;
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at,v_fingerprint
  ) RETURNING id INTO v_history_id;

  IF v_handoff_id IS NOT NULL THEN
    INSERT INTO mahgold_private.provider_handoff_audit(
      authorization_id,quote_history_id,quote_id,actor_user_id,
      previous_manual_price_toman,accepted_provider_price_toman,reason
    ) VALUES(
      v_handoff_id,v_history_id,v_quote.id,v_handoff_actor,
      v_previous_manual_price,v_quote.price_toman,v_handoff_reason
    );
  END IF;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  -- Required accepted-evaluation audit. Any failure aborts quote, history and product writes.
  INSERT INTO mahgold_private.quote_pricing_batch_audit(
    quote_history_id,observation_fingerprint,provider,symbol,
    formula_version,eligible_product_count,changed_product_count
  ) VALUES (
    v_history_id,v_fingerprint,'talasanj','gold_18k',
    1,v_eligible_count,v_changed_count
  );

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE
    SET price_provider_status='connected',updated_at=v_now;

  RETURN jsonb_build_object(
    'duplicate',false,'quote_id',v_quote.id,'history_id',v_history_id,
    'symbol',v_quote.symbol,'price_toman',v_quote.price_toman,
    'source',v_quote.source,'observed_at',v_quote.observed_at,
    'is_live',v_quote.is_live,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.quote_pricing_batch_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.product_price_provenance OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.reprice_products_for_quote(bigint,bigint)
  OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.quote_pricing_batch_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON TABLE mahgold_private.product_price_provenance FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.reprice_products_for_quote(bigint,bigint)
  FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamptz,timestamptz)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/024_admin_manual_quote_pg13_DRAFT.sql =====
-- Stage 43I: MFA-gated manual gold quote update with atomic product repricing.
-- Draft only; requires 023 shared repricing helper and disposable PostgreSQL CI.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.manual_quote_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE
    REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  previous_source text,
  previous_price_toman numeric(18,2) CHECK (
    previous_price_toman IS NULL OR previous_price_toman >= 0
  ),
  new_price_toman numeric(18,2) NOT NULL CHECK (new_price_toman > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  eligible_product_count integer NOT NULL CHECK (eligible_product_count >= 0),
  changed_product_count integer NOT NULL CHECK (
    changed_product_count >= 0 AND changed_product_count <= eligible_product_count
  ),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS manual_quote_audit_created_idx
  ON mahgold_private.manual_quote_audit(created_at DESC);
CREATE INDEX IF NOT EXISTS manual_quote_audit_actor_created_idx
  ON mahgold_private.manual_quote_audit(actor_user_id,created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_set_manual_gold18_quote(
  p_session_digest text,
  p_step_up_digest text,
  p_price_toman numeric,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_quote_found boolean := false;
  v_history_id bigint;
  v_audit_id bigint;
  v_fingerprint text;
  v_action text;
  v_previous_source text;
  v_previous_price numeric(18,2);
  v_repricing jsonb;
  v_eligible_count integer;
  v_changed_count integer;
  v_reason text;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_manual_quote_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Serialize manual writes with provider ingestion and all quote repricing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  v_quote_found := FOUND;
  IF v_quote_found THEN
    v_previous_source := v_quote.source;
    v_previous_price := v_quote.price_toman;
    v_action := 'updated';
  ELSE
    v_previous_source := NULL;
    v_previous_price := NULL;
    v_action := 'created';
  END IF;

  -- The step-up proof is scoped to market_quotes.write, expires quickly,
  -- and is consumed in the same transaction as the quote and repricing writes.
  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin
    AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;

  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  IF v_quote_found THEN
    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='manual',
        observed_at=v_now,
        is_live=false,
        provider_updated_at=NULL
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'manual',v_now,false,NULL
    ) RETURNING * INTO v_quote;
  END IF;

  -- Manual event fingerprints use a distinct namespace and random action ID;
  -- they are not Talasanj provider event identifiers.
  v_fingerprint := encode(
    sha256(convert_to(
      'manual' || chr(31) || 'gold_18k' || chr(31) ||
      v_admin::text || chr(31) || v_now::text || chr(31) ||
      trunc(p_price_toman)::text || chr(31) || gen_random_uuid()::text,
      'UTF8'
    )),
    'hex'
  );

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,'gold_18k',p_price_toman,'manual',v_now,NULL,v_fingerprint
  ) RETURNING id INTO v_history_id;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  INSERT INTO mahgold_private.manual_quote_audit(
    quote_history_id,quote_id,actor_user_id,step_up_id,action,
    previous_source,previous_price_toman,new_price_toman,reason,
    eligible_product_count,changed_product_count
  ) VALUES(
    v_history_id,v_quote.id,v_admin,v_step_up_id,v_action,
    v_previous_source,v_previous_price,p_price_toman,v_reason,
    v_eligible_count,v_changed_count
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,
    'history_id',v_history_id,
    'audit_id',v_audit_id,
    'symbol','gold_18k',
    'price_toman',v_quote.price_toman,
    'source','manual',
    'is_live',false,
    'action',v_action,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.manual_quote_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.manual_quote_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/044_admin_product_price_history_pg13_DRAFT.sql =====
-- Mahgold Stage 44: immutable audit trail for administrator-driven auto repricing.
-- PostgreSQL 13 compatible. DRAFT ONLY: isolated CI review required before any installation.
-- This migration does not enable automatic pricing or alter existing product/API behavior.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_admin_price_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event_key uuid NOT NULL UNIQUE DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL
    REFERENCES public.products(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL
    REFERENCES public.app_users(id) ON DELETE RESTRICT,
  action text NOT NULL
    CHECK (action IN ('created','updated')),
  pricing_mode text NOT NULL
    CHECK (pricing_mode IN ('manual','auto')),
  previous_price_toman bigint
    CHECK (previous_price_toman IS NULL OR previous_price_toman >= 0),
  new_price_toman bigint NOT NULL CHECK (new_price_toman >= 0),
  quote_history_id bigint
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  calculation_breakdown jsonb,
  pricing_configuration jsonb NOT NULL
    CHECK (jsonb_typeof(pricing_configuration) = 'object'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CONSTRAINT product_admin_price_history_auto_evidence_check CHECK (
    (pricing_mode = 'auto'
      AND quote_history_id IS NOT NULL
      AND calculation_breakdown IS NOT NULL
      AND jsonb_typeof(calculation_breakdown) = 'object')
    OR
    (pricing_mode = 'manual'
      AND quote_history_id IS NULL
      AND calculation_breakdown IS NULL)
  ),
  CONSTRAINT product_admin_price_history_changed_check CHECK (
    previous_price_toman IS NULL OR previous_price_toman <> new_price_toman
  )
);

CREATE INDEX IF NOT EXISTS product_admin_price_history_product_created_idx
  ON mahgold_private.product_admin_price_history(product_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS product_admin_price_history_admin_created_idx
  ON mahgold_private.product_admin_price_history(admin_user_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS product_admin_price_history_quote_idx
  ON mahgold_private.product_admin_price_history(quote_history_id)
  WHERE quote_history_id IS NOT NULL;

ALTER TABLE mahgold_private.product_admin_price_history
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_price_history
  FROM PUBLIC, mahgoldi_mahgold_api;

COMMENT ON TABLE mahgold_private.product_admin_price_history IS
  'Immutable audit evidence for price changes initiated by an authenticated administrator; separate from provider quote batch provenance.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.event_key IS
  'Caller-generated idempotency key for one atomic admin product mutation.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.quote_history_id IS
  'Exact accepted gold_18k quote history row used for automatic calculation; null for manual pricing.';

COMMENT ON COLUMN mahgold_private.product_admin_price_history.pricing_configuration IS
  'Private financial inputs captured at the time of the admin price change; never exposed in public catalog responses.';

COMMIT;

-- ===== MIGRATION migration/045_admin_auto_pricing_pg13_DRAFT.sql =====
-- Mahgold Stage 45: session-authorized manual/automatic product pricing.
-- PostgreSQL 13 compatible. Draft only; isolated CI installation required.
-- Preserves inventory ledger guard, admin session checks and product audit trail.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_product(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_product_id uuid;
  v_action text;
  v_name text;
  v_category text;
  v_description text;
  v_image_url text;
  v_weight numeric(12,3);
  v_karat numeric(5,2);
  v_price bigint;
  v_previous_price bigint;
  v_stock integer;
  v_is_active boolean;
  v_tag text;
  v_attributes jsonb;
  v_pricing_mode text;
  v_labor_mode text;
  v_labor_value numeric(14,4);
  v_seller_profit_percent numeric(8,4);
  v_commission_percent numeric(8,4);
  v_vat_percent numeric(8,4);
  v_quote public.market_quotes%ROWTYPE;
  v_quote_history_id bigint;
  v_now timestamptz := transaction_timestamp();
  v_recalculate_auto boolean := true;
  v_gold_value numeric;
  v_labor numeric;
  v_profit numeric;
  v_commission numeric;
  v_vat numeric;
  v_total numeric;
  v_breakdown jsonb;
  v_pricing_configuration jsonb;
  v_allowed text[] := ARRAY[
    'name','category','description','image_url','weight_grams','karat',
    'price_toman','stock','is_active','pricing_mode','tag','attributes',
    'labor_mode','labor_value','seller_profit_percent','commission_percent','vat_percent'
  ];
  v_financial_fields text[] := ARRAY[
    'labor_mode','labor_value','seller_profit_percent','commission_percent','vat_percent'
  ];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE='22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_proof_id;
  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  IF jsonb_typeof(p_payload->'pricing_mode') IS DISTINCT FROM 'string'
     OR p_payload->>'pricing_mode' NOT IN ('manual','auto') THEN
    RAISE EXCEPTION 'invalid_product_pricing_mode' USING ERRCODE='22023';
  END IF;
  v_pricing_mode := p_payload->>'pricing_mode';

  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') IS DISTINCT FROM 'string'
     OR length(btrim(p_payload->>'category')) NOT BETWEEN 2 AND 80
     OR NOT EXISTS (SELECT 1 FROM public.categories c WHERE c.name=p_payload->>'category')
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(p_payload->>'description') > 5000 THEN
    RAISE EXCEPTION 'invalid_product_fields' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') IS DISTINCT FROM 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') IS DISTINCT FROM 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') IS DISTINCT FROM 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE='22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE='22023';
  END IF;

  IF v_pricing_mode='manual' THEN
    IF NOT (p_payload ? 'price_toman')
       OR jsonb_typeof(p_payload->'price_toman') IS DISTINCT FROM 'number'
       OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
       OR (p_payload->>'price_toman')::numeric > 9007199254740991
       OR p_payload ?| v_financial_fields THEN
      RAISE EXCEPTION 'invalid_manual_product_price' USING ERRCODE='22023';
    END IF;
    v_price := (p_payload->>'price_toman')::bigint;
    v_pricing_configuration := '{}'::jsonb;
  ELSE
    IF p_payload ? 'price_toman'
       OR NOT (p_payload ?& v_financial_fields)
       OR p_payload->>'category' NOT IN (
         'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
         'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
       )
       OR jsonb_typeof(p_payload->'labor_mode') IS DISTINCT FROM 'string'
       OR p_payload->>'labor_mode' NOT IN ('percent','per_gram','fixed')
       OR jsonb_typeof(p_payload->'labor_value') IS DISTINCT FROM 'string'
       OR (p_payload->>'labor_value') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'seller_profit_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'seller_profit_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'commission_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'commission_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR jsonb_typeof(p_payload->'vat_percent') IS DISTINCT FROM 'string'
       OR (p_payload->>'vat_percent') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,4})?$'
       OR (p_payload->>'weight_grams')::numeric <= 0 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_labor_mode := p_payload->>'labor_mode';
    v_labor_value := (p_payload->>'labor_value')::numeric(14,4);
    v_seller_profit_percent := (p_payload->>'seller_profit_percent')::numeric(8,4);
    v_commission_percent := (p_payload->>'commission_percent')::numeric(8,4);
    v_vat_percent := (p_payload->>'vat_percent')::numeric(8,4);

    IF v_labor_value < 0 OR v_seller_profit_percent < 0
       OR v_commission_percent < 0 OR v_vat_percent <> 10 THEN
      RAISE EXCEPTION 'invalid_auto_pricing_configuration' USING ERRCODE='22023';
    END IF;

    v_pricing_configuration := jsonb_build_object(
      'labor_mode',v_labor_mode,'labor_value',v_labor_value::text,
      'seller_profit_percent',v_seller_profit_percent::text,
      'commission_percent',v_commission_percent::text,
      'vat_percent',v_vat_percent::text
    );

  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') IS DISTINCT FROM 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') IS DISTINCT FROM 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE='22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes')='object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url'='null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric(12,3);
  v_karat := (p_payload->>'karat')::numeric(5,2);
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag'='null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes','{}'::jsonb);

  -- Serialize automatic saves with Talasanj ingest before either path locks a product or quote.
  IF v_pricing_mode='auto' THEN
    PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));
  END IF;

  -- Lock and inspect the product before any quote read. Non-pricing edits to
  -- an auto-priced product must not fail just because the market quote is stale.
  IF p_product_id IS NULL THEN
    v_action := 'created';
    v_previous_price := NULL;
  ELSE
    SELECT to_jsonb(p),p.price_toman INTO v_before,v_previous_price
    FROM public.products p
    WHERE p.id=p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE='P0002';
    END IF;
    IF (v_before->>'stock')::integer IS DISTINCT FROM (p_payload->>'stock')::integer THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    v_action := 'updated';
  END IF;

  IF v_pricing_mode='auto' THEN
    v_recalculate_auto := p_product_id IS NULL
      OR v_before->>'pricing_mode' IS DISTINCT FROM 'auto'
      OR v_before->>'category' IS DISTINCT FROM p_payload->>'category'
      OR (v_before->>'weight_grams')::numeric IS DISTINCT FROM (p_payload->>'weight_grams')::numeric
      OR (v_before->>'karat')::numeric IS DISTINCT FROM (p_payload->>'karat')::numeric
      OR v_before->>'labor_mode' IS DISTINCT FROM v_labor_mode
      OR (v_before->>'labor_value')::numeric IS DISTINCT FROM v_labor_value
      OR (v_before->>'seller_profit_percent')::numeric IS DISTINCT FROM v_seller_profit_percent
      OR (v_before->>'commission_percent')::numeric IS DISTINCT FROM v_commission_percent
      OR (v_before->>'vat_percent')::numeric IS DISTINCT FROM v_vat_percent
      OR (v_before->>'markup_percent')::numeric IS DISTINCT FROM 0::numeric;

    IF v_recalculate_auto THEN
      SELECT * INTO v_quote
      FROM public.market_quotes
      WHERE symbol='gold_18k'
      FOR SHARE;

      IF NOT FOUND OR v_quote.price_toman <= 0
         OR v_quote.observed_at < v_now - interval '5 minutes'
         OR v_quote.observed_at > v_now + interval '1 minute'
         OR NOT ((v_quote.source='talasanj' AND v_quote.is_live=true)
              OR (v_quote.source='manual' AND v_quote.is_live=false)) THEN
        RAISE EXCEPTION 'gold_quote_stale_or_invalid' USING ERRCODE='22023';
      END IF;

      SELECT h.id INTO v_quote_history_id
      FROM mahgold_private.market_quote_history h
      WHERE h.quote_id=v_quote.id
        AND h.symbol='gold_18k'
        AND h.price_toman=v_quote.price_toman
        AND h.source=v_quote.source
        AND h.observed_at=v_quote.observed_at
      ORDER BY h.id DESC
      LIMIT 1;

      IF v_quote_history_id IS NULL THEN
        RAISE EXCEPTION 'gold_quote_history_missing' USING ERRCODE='22023';
      END IF;

      v_weight := (p_payload->>'weight_grams')::numeric(12,3);
      v_karat := (p_payload->>'karat')::numeric(5,2);
      v_gold_value := v_weight * v_quote.price_toman * (v_karat / 18.0);

      IF v_labor_mode='per_gram' THEN
        v_labor := v_weight * v_labor_value;
      ELSIF v_labor_mode='fixed' THEN
        v_labor := v_labor_value;
      ELSE
        v_labor := v_gold_value * v_labor_value / 100.0;
      END IF;

      v_profit := (v_gold_value + v_labor) * v_seller_profit_percent / 100.0;
      v_commission := (v_gold_value + v_labor + v_profit)
        * v_commission_percent / 100.0;
      v_vat := (v_labor + v_profit + v_commission) * v_vat_percent / 100.0;
      v_total := round(v_gold_value + v_labor + v_profit + v_commission + v_vat);

      IF v_total < 0 OR v_total > 9007199254740991 THEN
        RAISE EXCEPTION 'calculated_price_out_of_range' USING ERRCODE='22003';
      END IF;
      v_price := v_total::bigint;

      v_breakdown := jsonb_build_object(
        'formula_version',1,
        'gold_rate_toman',v_quote.price_toman,
        'gold_value_toman',v_gold_value,
        'labor_toman',v_labor,
        'seller_profit_toman',v_profit,
        'commission_toman',v_commission,
        'vat_toman',v_vat,
        'quote_id',v_quote.id,
        'quote_history_id',v_quote_history_id,
        'quote_source',v_quote.source,
        'quote_observed_at',v_quote.observed_at,
        'pricing_inputs',jsonb_build_object(
          'weight_grams',v_weight,'karat',v_karat,'labor_mode',v_labor_mode,
          'labor_value',v_labor_value,
          'seller_profit_percent',v_seller_profit_percent,
          'commission_percent',v_commission_percent,'vat_percent',v_vat_percent
        )
      );
    ELSE
      v_price := v_previous_price;
    END IF;
  END IF;

  IF p_product_id IS NULL THEN
    IF v_stock <> 0 THEN
      RAISE EXCEPTION 'inventory_adjustment_required' USING ERRCODE='55000';
    END IF;
    INSERT INTO public.products(
      name,category,description,image_url,weight_grams,karat,price_toman,
      pricing_mode,stock,is_active,tag,attributes,
      labor_mode,labor_value,seller_profit_percent,commission_percent,vat_percent,markup_percent
    ) VALUES (
      v_name,v_category,v_description,v_image_url,v_weight,v_karat,v_price,
      v_pricing_mode,v_stock,v_is_active,v_tag,v_attributes,
      COALESCE(v_labor_mode,'percent'),COALESCE(v_labor_value,0),
      COALESCE(v_seller_profit_percent,7),COALESCE(v_commission_percent,0),
      COALESCE(v_vat_percent,10),0
    ) RETURNING id INTO v_product_id;
  ELSE
    UPDATE public.products SET
      name=v_name,category=v_category,description=v_description,
      image_url=v_image_url,weight_grams=v_weight,karat=v_karat,
      price_toman=v_price,pricing_mode=v_pricing_mode,stock=v_stock,
      is_active=v_is_active,tag=v_tag,attributes=v_attributes,
      labor_mode=CASE WHEN v_pricing_mode='auto' THEN v_labor_mode ELSE labor_mode END,
      labor_value=CASE WHEN v_pricing_mode='auto' THEN v_labor_value ELSE labor_value END,
      seller_profit_percent=CASE WHEN v_pricing_mode='auto' THEN v_seller_profit_percent ELSE seller_profit_percent END,
      commission_percent=CASE WHEN v_pricing_mode='auto' THEN v_commission_percent ELSE commission_percent END,
      vat_percent=CASE WHEN v_pricing_mode='auto' THEN v_vat_percent ELSE vat_percent END,
      markup_percent=CASE WHEN v_pricing_mode='auto' THEN 0 ELSE markup_percent END
    WHERE id=p_product_id;
    v_product_id := p_product_id;
    v_stock := (v_before->>'stock')::integer;
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id=v_product_id;

  IF v_previous_price IS DISTINCT FROM v_price THEN
    INSERT INTO mahgold_private.product_admin_price_history(
      product_id,admin_user_id,action,pricing_mode,previous_price_toman,
      new_price_toman,quote_history_id,calculation_breakdown,pricing_configuration
    ) VALUES (
      v_product_id,v_admin,v_action,v_pricing_mode,v_previous_price,
      v_price,CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END,
      CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_breakdown ELSE NULL END,
      v_pricing_configuration
    );
  END IF;

  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id,product_id,action,before_data,after_data
  ) VALUES(v_admin,v_product_id,v_action,v_before,v_after);

  RETURN jsonb_build_object(
    'product_id',v_product_id,'action',v_action,'name',v_name,
    'category',v_category,'price_toman',v_price,'pricing_mode',v_pricing_mode,
    'stock',v_stock,'is_active',v_is_active,
    'quote_history_id',CASE WHEN v_pricing_mode='auto' AND v_recalculate_auto THEN v_quote_history_id ELSE NULL END
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/048_talasanj_provider_health_state_pg13_DRAFT.sql =====
-- Talasanj provider health state (implementation draft; approval required).
-- DRAFT ONLY: do not execute on Stage or Production without separate owner approval.
-- This relation records operational health only; it does not change pricing or quote data.

BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_health_state (
  provider text NOT NULL CHECK (provider = 'talasanj'),
  symbol text NOT NULL CHECK (symbol = 'gold_18k'),
  active_attempt_id uuid NOT NULL,
  last_attempt_at timestamptz NOT NULL,
  last_provider_success_at timestamptz,
  last_sync_success_at timestamptz,
  last_sync_success_observed_at timestamptz,
  last_error_at timestamptz,
  last_error_stage text,
  last_error_code text,
  updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (provider, symbol),
  CHECK (
    (last_error_at IS NULL AND last_error_stage IS NULL AND last_error_code IS NULL)
    OR
    (last_error_at IS NOT NULL AND last_error_stage IS NOT NULL AND last_error_code IS NOT NULL)
  ),
  CHECK (
    last_error_stage IS NULL OR last_error_stage IN (
      'provider_network', 'provider_authentication', 'provider_http',
      'provider_response', 'database_ingest', 'health_persistence', 'internal'
    )
  ),
  CHECK (
    last_error_code IS NULL OR last_error_code IN (
      'talasanj_timeout',
      'talasanj_network_error',
      'talasanj_authentication_failed',
      'talasanj_http_error',
      'talasanj_invalid_json',
      'talasanj_invalid_quote_payload',
      'talasanj_quote_rejected_gold_quote_missing',
      'talasanj_quote_rejected_gold_quote_invalid_price',
      'talasanj_quote_rejected_gold_quote_invalid_timestamp',
      'talasanj_quote_rejected_gold_quote_stale',
      'talasanj_quote_rejected_gold_quote_source_live_mismatch',
      'quote_ingest_failed',
      'database_unavailable',
      'health_state_write_failed',
      'quote_sync_failed'
    )
  ),
  CHECK (
    last_sync_success_observed_at IS NULL OR last_sync_success_at IS NOT NULL
  )
);

ALTER TABLE mahgold_private.provider_health_state OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.provider_health_state FROM PUBLIC, mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON TABLE mahgold_private.provider_health_state TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/030_admin_manual_quote_session_authorization_pg13_DRAFT.sql =====
-- Forward-only replacement for migration 024 under the approved one-login MFA policy.
-- PostgreSQL 13 compatible; disposable CI only until separately approved.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_set_manual_gold18_quote(
  p_session_digest text,
  p_step_up_digest text,
  p_price_toman numeric,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_session_id uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_quote_found boolean := false;
  v_history_id bigint;
  v_audit_id bigint;
  v_fingerprint text;
  v_action text;
  v_previous_source text;
  v_previous_price numeric(18,2);
  v_repricing jsonb;
  v_eligible_count integer;
  v_changed_count integer;
  v_reason text;
  v_now timestamptz := transaction_timestamp();
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> trunc(p_price_toman)
     OR p_price_toman > 9007199254740991
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_manual_quote_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  -- Serialize manual writes with provider ingestion and all quote repricing.
  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  v_quote_found := FOUND;
  IF v_quote_found THEN
    v_previous_source := v_quote.source;
    v_previous_price := v_quote.price_toman;
    v_action := 'updated';
  ELSE
    v_previous_source := NULL;
    v_previous_price := NULL;
    v_action := 'created';
  END IF;

  -- Both the live admin session and a fresh, one-time Step-up proof are mandatory.
  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;
  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  IF v_quote_found THEN
    UPDATE public.market_quotes
    SET title='طلای ۱۸ عیار، هر گرم',
        price_toman=p_price_toman,
        source='manual',
        observed_at=v_now,
        is_live=false,
        provider_updated_at=NULL
    WHERE id=v_quote.id
    RETURNING * INTO v_quote;
  ELSE
    INSERT INTO public.market_quotes(
      symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
    ) VALUES(
      'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'manual',v_now,false,NULL
    ) RETURNING * INTO v_quote;
  END IF;

  -- Manual event fingerprints use a distinct namespace and random action ID;
  -- they are not Talasanj provider event identifiers.
  v_fingerprint := encode(
    sha256(convert_to(
      'manual' || chr(31) || 'gold_18k' || chr(31) ||
      v_admin::text || chr(31) || v_now::text || chr(31) ||
      trunc(p_price_toman)::text || chr(31) || gen_random_uuid()::text,
      'UTF8'
    )),
    'hex'
  );

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at,
    observation_fingerprint
  ) VALUES(
    v_quote.id,'gold_18k',p_price_toman,'manual',v_now,NULL,v_fingerprint
  ) RETURNING id INTO v_history_id;

  v_repricing := mahgold_private.reprice_products_for_quote(v_quote.id,v_history_id);
  v_eligible_count := (v_repricing->>'eligible_products')::integer;
  v_changed_count := (v_repricing->>'repriced_products')::integer;

  INSERT INTO mahgold_private.manual_quote_audit(
    quote_history_id,quote_id,actor_user_id,step_up_id,session_id,action,
    previous_source,previous_price_toman,new_price_toman,reason,
    eligible_product_count,changed_product_count
  ) VALUES(
    v_history_id,v_quote.id,v_admin,v_step_up_id,v_session_id,v_action,
    v_previous_source,v_previous_price,p_price_toman,v_reason,
    v_eligible_count,v_changed_count
  ) RETURNING id INTO v_audit_id;

  RETURN jsonb_build_object(
    'quote_id',v_quote.id,
    'history_id',v_history_id,
    'audit_id',v_audit_id,
    'symbol','gold_18k',
    'price_toman',v_quote.price_toman,
    'source','manual',
    'is_live',false,
    'action',v_action,
    'eligible_products',v_eligible_count,
    'repriced_products',v_changed_count
  );
END;
$$;

ALTER TABLE mahgold_private.manual_quote_audit OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.manual_quote_audit
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
DO $manual_quote_step_up_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM mahgold_private.manual_quote_audit WHERE step_up_id IS NULL
  ) THEN
    RAISE EXCEPTION 'STOP: manual quote audit contains rows without Step-up MFA evidence';
  END IF;
END
$manual_quote_step_up_guard$;
ALTER TABLE mahgold_private.manual_quote_audit ALTER COLUMN step_up_id SET NOT NULL;
ALTER FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.manual_quote_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== MIGRATION migration/032_admin_talasanj_handoff_session_authorization_pg13_DRAFT.sql =====
-- Stage 43JR: one-observation Talasanj handoff requires a live admin session and one-time Step-up MFA.
-- Draft only; apply exclusively to disposable PostgreSQL 13 in CI until separately approved.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_authorizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  symbol text NOT NULL CHECK (symbol='gold_18k'),
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  step_up_id uuid NOT NULL UNIQUE REFERENCES mahgold_private.admin_step_up(id) ON DELETE RESTRICT,
  session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT,
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > created_at AND expires_at <= created_at + interval '5 minutes'),
  CHECK (consumed_at IS NULL OR revoked_at IS NULL)
);
ALTER TABLE mahgold_private.provider_handoff_authorizations ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE RESTRICT;
DO $provider_handoff_step_up_guard$
BEGIN
  IF EXISTS (
    SELECT 1 FROM mahgold_private.provider_handoff_authorizations WHERE step_up_id IS NULL
  ) THEN
    RAISE EXCEPTION 'STOP: provider handoff authorization contains rows without Step-up MFA evidence';
  END IF;
END
$provider_handoff_step_up_guard$;
ALTER TABLE mahgold_private.provider_handoff_authorizations ALTER COLUMN step_up_id SET NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS provider_handoff_one_pending_per_symbol_idx
  ON mahgold_private.provider_handoff_authorizations(symbol)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS provider_handoff_expiry_idx
  ON mahgold_private.provider_handoff_authorizations(expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

CREATE TABLE IF NOT EXISTS mahgold_private.provider_handoff_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  authorization_id uuid NOT NULL UNIQUE
    REFERENCES mahgold_private.provider_handoff_authorizations(id) ON DELETE RESTRICT,
  quote_history_id bigint NOT NULL UNIQUE
    REFERENCES mahgold_private.market_quote_history(id) ON DELETE RESTRICT,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  actor_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  previous_manual_price_toman numeric(18,2) NOT NULL CHECK (previous_manual_price_toman > 0),
  accepted_provider_price_toman numeric(18,2) NOT NULL CHECK (accepted_provider_price_toman > 0),
  reason text NOT NULL CHECK (length(btrim(reason)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp()
);
CREATE INDEX IF NOT EXISTS provider_handoff_audit_created_idx
  ON mahgold_private.provider_handoff_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(
  p_session_digest text,
  p_step_up_digest text,
  p_reason text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_session_id uuid;
  v_step_up_id uuid;
  v_quote public.market_quotes%ROWTYPE;
  v_authorization_id uuid;
  v_now timestamptz := transaction_timestamp();
  v_reason text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_reason IS NULL OR length(btrim(p_reason)) NOT BETWEEN 1 AND 500
     OR p_reason ~ '[[:cntrl:]]' THEN
    RAISE EXCEPTION 'invalid_provider_handoff_request' USING ERRCODE='22023';
  END IF;
  v_reason := btrim(p_reason);

  SELECT u.id, s.id INTO v_admin, v_session_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > v_now
    AND u.is_active=true AND u.role='admin'
  FOR SHARE OF s,u,a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=v_now
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='market_quotes.write'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > v_now
  RETURNING id INTO v_step_up_id;
  IF v_step_up_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('mahgold:quote:talasanj:gold_18k'));

  SELECT * INTO v_quote
  FROM public.market_quotes
  WHERE symbol='gold_18k'
  FOR UPDATE;
  IF NOT FOUND OR v_quote.source <> 'manual' OR v_quote.is_live <> false THEN
    RAISE EXCEPTION 'manual_quote_required_for_provider_handoff' USING ERRCODE='22023';
  END IF;

  UPDATE mahgold_private.provider_handoff_authorizations
  SET revoked_at=v_now
  WHERE symbol='gold_18k' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at <= v_now;

  INSERT INTO mahgold_private.provider_handoff_authorizations(
    symbol,quote_id,actor_user_id,step_up_id,session_id,reason,created_at,expires_at
  ) VALUES(
    'gold_18k',v_quote.id,v_admin,v_step_up_id,v_session_id,v_reason,v_now,v_now+interval '5 minutes'
  ) RETURNING id INTO v_authorization_id;

  RETURN jsonb_build_object(
    'authorization_id',v_authorization_id,
    'symbol','gold_18k',
    'quote_id',v_quote.id,
    'source','manual',
    'authorized_next_source','talasanj',
    'expires_at',v_now+interval '5 minutes',
    'one_observation_only',true
  );
END;
$$;

ALTER TABLE mahgold_private.provider_handoff_authorizations OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.provider_handoff_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.provider_handoff_authorizations,
  mahgold_private.provider_handoff_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;

-- ===== READ-ONLY POST-MIGRATION PREFLIGHT =====
-- Read-only compatibility preflight for the existing Mahgold Stage database.
-- PostgreSQL 13.23 compatible. This file performs no DDL, DML, role or extension changes.
-- Run only after selecting the intended Stage database. CI also permits its disposable mahgold_ci database.
-- It checks prerequisites for migrations 022, 023, 024, 025, 030, 032, 044, 045 and 048; it does not apply them.

BEGIN READ ONLY;

DO $stage_pricing_preflight$
DECLARE
  v_failures text[] := ARRAY[]::text[];
  v_rel record;
  v_col record;
  v_count bigint;
  v_has_fingerprint boolean;
  v_function_def text;
  v_step_up_not_null boolean;
  v_db text := current_database();
  v_major integer := current_setting('server_version_num')::integer / 10000;
BEGIN
  RAISE NOTICE 'Mahgold pricing preflight | database=% | user=% | PostgreSQL=%',
    v_db, current_user, current_setting('server_version');

  IF v_major NOT IN (13,16) THEN
    v_failures := array_append(v_failures, 'PostgreSQL major version must be 13 or 16');
  ELSE
    RAISE NOTICE 'PASS | supported PostgreSQL major version %',v_major;
  END IF;

  IF v_db !~ '_stage$' AND v_db <> 'mahgold_ci' THEN
    v_failures := array_append(v_failures, 'Database name is not Stage-scoped');
  ELSE
    RAISE NOTICE 'PASS | Stage-scoped database identity (or disposable CI database)';
  END IF;

  IF to_regnamespace('public') IS NULL OR to_regnamespace('mahgold_private') IS NULL THEN
    v_failures := array_append(v_failures, 'Required public/mahgold_private schema is missing');
  ELSE
    RAISE NOTICE 'PASS | required schemas exist';
  END IF;

  IF to_regprocedure('pg_catalog.sha256(bytea)') IS NULL
     OR to_regprocedure('pg_catalog.gen_random_uuid()') IS NULL THEN
    v_failures := array_append(v_failures, 'PostgreSQL core SHA-256 or UUID function is unavailable');
  ELSE
    RAISE NOTICE 'PASS | core SHA-256 and UUID functions available';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_stage' AND NOT rolsuper
  ) THEN
    v_failures := array_append(v_failures, 'Expected non-superuser owner role mahgoldi_mahgold_stage is missing or unsafe');
  ELSE
    RAISE NOTICE 'PASS | migration owner role exists and is not superuser';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname='mahgoldi_mahgold_api'
      AND NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
  ) THEN
    v_failures := array_append(v_failures, 'Runtime role mahgoldi_mahgold_api is missing or has elevated role attributes');
  ELSE
    RAISE NOTICE 'PASS | runtime API role exists with restricted role attributes';
  END IF;

  -- Existing relations required by the pricing and administrator migrations.
  FOR v_rel IN
    SELECT * FROM (VALUES
      ('public','products'),
      ('public','market_quotes'),
      ('public','store_settings'),
      ('public','categories'),
      ('public','app_users'),
      ('public','store_admins'),
      ('mahgold_private','market_quote_history'),
      ('mahgold_private','auth_sessions'),
      ('mahgold_private','admin_step_up'),
      ('mahgold_private','product_admin_audit')
    ) AS required(schema_name, table_name)
  LOOP
    IF to_regclass(format('%I.%I',v_rel.schema_name,v_rel.table_name)) IS NULL THEN
      v_failures := array_append(v_failures,
        format('Required relation %I.%I is missing',v_rel.schema_name,v_rel.table_name));
    ELSE
      RAISE NOTICE 'PASS | relation %.%',v_rel.schema_name,v_rel.table_name;
    END IF;
  END LOOP;

  -- Columns directly read or written by migrations 022, 023, 024, 025, 044 and 045.
  FOR v_col IN
    SELECT * FROM (VALUES
      ('public','products','id'),('public','products','name'),
      ('public','products','category'),('public','products','description'),
      ('public','products','image_url'),('public','products','weight_grams'),
      ('public','products','karat'),('public','products','price_toman'),
      ('public','products','pricing_mode'),('public','products','stock'),
      ('public','products','is_active'),('public','products','tag'),
      ('public','products','attributes'),('public','products','labor_mode'),
      ('public','products','labor_value'),('public','products','seller_profit_percent'),
      ('public','products','commission_percent'),('public','products','markup_percent'),
      ('public','products','vat_percent'),
      ('public','market_quotes','id'),('public','market_quotes','symbol'),
      ('public','market_quotes','title'),('public','market_quotes','price_toman'),
      ('public','market_quotes','source'),('public','market_quotes','observed_at'),
      ('public','market_quotes','is_live'),('public','market_quotes','provider_updated_at'),
      ('public','store_settings','id'),('public','store_settings','price_provider_status'),
      ('public','store_settings','updated_at'),
      ('public','categories','name'),
      ('public','app_users','id'),('public','app_users','is_active'),('public','app_users','role'),
      ('public','store_admins','user_id'),
      ('mahgold_private','market_quote_history','id'),
      ('mahgold_private','market_quote_history','quote_id'),
      ('mahgold_private','market_quote_history','symbol'),
      ('mahgold_private','market_quote_history','price_toman'),
      ('mahgold_private','market_quote_history','source'),
      ('mahgold_private','market_quote_history','observed_at'),
      ('mahgold_private','market_quote_history','provider_updated_at'),
      ('mahgold_private','auth_sessions','id'),
      ('mahgold_private','auth_sessions','token_digest'),
      ('mahgold_private','auth_sessions','user_id'),
      ('mahgold_private','auth_sessions','revoked_at'),
      ('mahgold_private','auth_sessions','expires_at'),
      ('mahgold_private','admin_step_up','id'),
      ('mahgold_private','admin_step_up','user_id'),
      ('mahgold_private','admin_step_up','proof_digest'),
      ('mahgold_private','admin_step_up','action_scope'),
      ('mahgold_private','admin_step_up','consumed_at'),
      ('mahgold_private','admin_step_up','revoked_at'),
      ('mahgold_private','admin_step_up','expires_at'),
      ('mahgold_private','product_admin_audit','admin_user_id'),
      ('mahgold_private','product_admin_audit','product_id'),
      ('mahgold_private','product_admin_audit','action'),
      ('mahgold_private','product_admin_audit','before_data'),
      ('mahgold_private','product_admin_audit','after_data'),
      ('mahgold_private','product_admin_audit','created_at')
    ) AS required(schema_name,table_name,column_name)
  LOOP
    IF to_regclass(format('%I.%I',v_col.schema_name,v_col.table_name)) IS NOT NULL
       AND NOT EXISTS (
         SELECT 1
         FROM pg_attribute a
         WHERE a.attrelid=to_regclass(format('%I.%I',v_col.schema_name,v_col.table_name))
           AND a.attname=v_col.column_name
           AND a.attnum > 0 AND NOT a.attisdropped
       ) THEN
      v_failures := array_append(v_failures,
        format('Required column %I.%I.%I is missing',
          v_col.schema_name,v_col.table_name,v_col.column_name));
    END IF;
  END LOOP;

  -- Preserve the project rule that every administrator quote mutation requires Step-up MFA.
  -- Migrations 030 and 032 are deliberately excluded: they replace Step-up with session-only authorization.
  IF to_regclass('mahgold_private.provider_handoff_authorizations') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM unnest(ARRAY[
        'id','symbol','quote_id','actor_user_id','step_up_id','reason',
        'expires_at','consumed_at','revoked_at'
      ]) AS expected(column_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid=to_regclass('mahgold_private.provider_handoff_authorizations')
          AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
      )
    ) THEN
      v_failures := array_append(v_failures,
        'Existing provider_handoff_authorizations table is missing required MFA-gated 025 columns');
    ELSE
      SELECT a.attnotnull INTO v_step_up_not_null
      FROM pg_attribute a
      WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
        AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
      IF v_step_up_not_null IS DISTINCT FROM true THEN
        EXECUTE 'SELECT count(*) FROM mahgold_private.provider_handoff_authorizations WHERE step_up_id IS NULL'
          INTO v_count;
        IF v_count > 0 THEN
          v_failures := array_append(v_failures,
            format('provider handoff authorization has %s rows without Step-up MFA evidence',v_count));
        ELSE
          RAISE NOTICE 'READY | migration 032 must restore provider handoff step_up_id NOT NULL before certification';
        END IF;
      ELSE
        RAISE NOTICE 'PASS | provider handoff authorization retains mandatory Step-up MFA';
      END IF;
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 025 creates provider_handoff_authorizations with mandatory Step-up MFA';
  END IF;

  IF to_regclass('mahgold_private.manual_quote_audit') IS NOT NULL THEN
    SELECT a.attnotnull INTO v_step_up_not_null
    FROM pg_attribute a
    WHERE a.attrelid='mahgold_private.manual_quote_audit'::regclass
      AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
    IF v_step_up_not_null IS DISTINCT FROM true THEN
      EXECUTE 'SELECT count(*) FROM mahgold_private.manual_quote_audit WHERE step_up_id IS NULL'
        INTO v_count;
      IF v_count > 0 THEN
        v_failures := array_append(v_failures,
          format('manual quote audit has %s rows without Step-up MFA evidence',v_count));
      ELSE
        RAISE NOTICE 'READY | migration 030 must restore manual quote step_up_id NOT NULL before certification';
      END IF;
    ELSE
      RAISE NOTICE 'PASS | manual quote audit retains mandatory Step-up MFA';
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 024 creates the MFA-gated manual quote audit';
  END IF;

  IF to_regprocedure('mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)') IS NOT NULL THEN
    SELECT pg_get_functiondef(
      'mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)'::regprocedure
    ) INTO v_function_def;
    IF position('admin_step_up' IN v_function_def)=0
       OR position('market_quotes.write' IN v_function_def)=0 THEN
      RAISE NOTICE 'READY | migration 030 must restore Step-up MFA enforcement before certification';
    ELSE
      RAISE NOTICE 'PASS | manual quote mutation function enforces Step-up MFA';
    END IF;
  END IF;

  IF to_regprocedure('mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)') IS NOT NULL THEN
    SELECT pg_get_functiondef(
      'mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)'::regprocedure
    ) INTO v_function_def;
    IF position('admin_step_up' IN v_function_def)=0
       OR position('market_quotes.write' IN v_function_def)=0 THEN
      RAISE NOTICE 'READY | migration 032 must restore Step-up MFA enforcement before certification';
    ELSE
      RAISE NOTICE 'PASS | provider handoff function enforces Step-up MFA';
    END IF;
  END IF;

  IF to_regclass('mahgold_private.provider_handoff_audit') IS NOT NULL THEN
    IF EXISTS (
      SELECT 1 FROM unnest(ARRAY[
        'authorization_id','quote_history_id','quote_id','actor_user_id',
        'previous_manual_price_toman','accepted_provider_price_toman','reason'
      ]) AS expected(column_name)
      WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
        WHERE a.attrelid=to_regclass('mahgold_private.provider_handoff_audit')
          AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
      )
    ) THEN
      v_failures := array_append(v_failures,
        'Existing provider_handoff_audit table is missing required 025 columns');
    ELSE
      RAISE NOTICE 'PASS | provider handoff audit schema';
    END IF;
  ELSE
    RAISE NOTICE 'READY | migration 025 creates provider_handoff_audit';
  END IF;

  IF to_regprocedure('mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)') IS NULL THEN
    v_failures := array_append(v_failures, 'Existing Talasanj quote-ingest function signature is missing');
  ELSE
    RAISE NOTICE 'PASS | existing Talasanj quote-ingest function signature';
  END IF;

  IF to_regprocedure('mahgold_private.admin_save_product(text,text,uuid,jsonb)') IS NULL THEN
    v_failures := array_append(v_failures, 'Existing administrator product-save function signature is missing');
  ELSE
    RAISE NOTICE 'PASS | existing administrator product-save function signature';
  END IF;

  -- Migration 022 adds the fingerprint column; all baseline history checks are read-only.
  IF to_regclass('mahgold_private.market_quote_history') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY['id','quote_id','symbol','price_toman','source','observed_at','provider_updated_at']) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('mahgold_private.market_quote_history')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    SELECT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema='mahgold_private'
        AND table_name='market_quote_history'
        AND column_name='observation_fingerprint'
    ) INTO v_has_fingerprint;

    IF v_has_fingerprint THEN
      EXECUTE 'SELECT count(*) FROM mahgold_private.market_quote_history WHERE observation_fingerprint IS NULL'
        INTO v_count;
      IF v_count > 0 THEN
        v_failures := array_append(v_failures,
          format('market_quote_history has %s null observation fingerprints',v_count));
      ELSE
        RAISE NOTICE 'PASS | existing observation fingerprints are non-null';
      END IF;
    ELSE
      RAISE NOTICE 'READY | migration 022 must add observation_fingerprint';
    END IF;

    EXECUTE $sql$
      SELECT count(*) FROM (
        SELECT source,symbol,
          encode(sha256(convert_to(
            source || chr(31) || symbol || chr(31) ||
            floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
            to_char(price_toman,'FM9999999999999990.00'),
            'UTF8'
          )),'hex') AS fingerprint
        FROM mahgold_private.market_quote_history
        GROUP BY source,symbol,
          encode(sha256(convert_to(
            source || chr(31) || symbol || chr(31) ||
            floor(extract(epoch FROM observed_at) * 1000)::bigint::text || chr(31) ||
            to_char(price_toman,'FM9999999999999990.00'),
            'UTF8'
          )),'hex')
        HAVING count(*) > 1
      ) duplicate_observations
    $sql$ INTO v_count;

    IF v_count > 0 THEN
      RAISE NOTICE 'INFO | % exact historical replay groups will be retained; migration 022 uses a non-unique lookup index and does not delete or merge history',v_count;
    ELSE
      RAISE NOTICE 'PASS | no historical replay groups found';
    END IF;

    EXECUTE 'SELECT count(*) FROM mahgold_private.market_quote_history
             WHERE source IS NULL OR symbol IS NULL OR observed_at IS NULL OR price_toman IS NULL'
      INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('market_quote_history contains %s rows with null fingerprint inputs',v_count));
    ELSE
      RAISE NOTICE 'PASS | observation fingerprint inputs are non-null';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | history data checks require mahgold_private.market_quote_history';
  END IF;

  IF to_regclass('public.products') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY[
         'category','pricing_mode','weight_grams','karat','labor_mode','labor_value',
         'seller_profit_percent','commission_percent','markup_percent','vat_percent'
       ]) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('public.products')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    EXECUTE $sql$
      SELECT count(*) FROM public.products
      WHERE pricing_mode='auto'
        AND category NOT IN (
          'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
          'آویز و پلاک','زنجیر','پابند','سرویس طلا','سایر زیورآلات'
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('%s automatic products are outside the verified jewelry category allow-list',v_count));
    ELSE
      RAISE NOTICE 'PASS | all automatic products use supported jewelry categories';
    END IF;

    EXECUTE $sql$
      SELECT count(*) FROM public.products
      WHERE pricing_mode='auto'
        AND (
          weight_grams IS NULL OR weight_grams <= 0
          OR karat IS NULL OR karat <= 0 OR karat > 24
          OR labor_mode IS NULL OR labor_mode NOT IN ('percent','per_gram','fixed')
          OR labor_value IS NULL OR labor_value < 0
          OR seller_profit_percent IS NULL OR seller_profit_percent < 0
          OR commission_percent IS NULL OR commission_percent < 0
          OR markup_percent IS DISTINCT FROM 0::numeric
          OR vat_percent IS DISTINCT FROM 10::numeric
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        format('%s automatic products have unreconciled pricing inputs',v_count));
    ELSE
      RAISE NOTICE 'PASS | automatic product pricing inputs satisfy fail-closed contract';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | product data checks require public.products';
  END IF;

  IF to_regclass('public.market_quotes') IS NOT NULL
     AND NOT EXISTS (
       SELECT 1 FROM unnest(ARRAY['symbol','source','is_live']) AS expected(column_name)
       WHERE NOT EXISTS (
         SELECT 1 FROM pg_attribute a
         WHERE a.attrelid=to_regclass('public.market_quotes')
           AND a.attname=expected.column_name AND a.attnum>0 AND NOT a.attisdropped
       )
     ) THEN
    EXECUTE $sql$
      SELECT count(*) FROM public.market_quotes
      WHERE symbol='gold_18k'
        AND NOT (
          (source='talasanj' AND is_live=true)
          OR (source='manual' AND is_live=false)
        )
    $sql$ INTO v_count;
    IF v_count > 0 THEN
      v_failures := array_append(v_failures,
        'Current gold_18k quote has a source/is_live mismatch');
    ELSE
      RAISE NOTICE 'PASS | current gold_18k quote source/live contract';
    END IF;
  ELSE
    RAISE NOTICE 'SKIP | quote data checks require public.market_quotes';
  END IF;

  RAISE NOTICE 'INFO | migrations 023, 025/032 and 044 create their own audit/provenance tables; their absence before installation is expected';

  IF cardinality(v_failures) > 0 THEN
    RAISE EXCEPTION 'MAHGOLD_PRICING_PREFLIGHT_BLOCKED: %',
      array_to_string(v_failures,'; ');
  END IF;

  RAISE NOTICE 'RESULT | PASS | compatibility checks found no blocking issue';
END
$stage_pricing_preflight$;

ROLLBACK;

-- ===== MIGRATION migration/049_stage_pricing_provisional_certification_pg13_DRAFT.sql =====
-- Stage-only provisional certification for the recovered 2026-12-04 pricing trigger snapshot.
-- Owner approval recorded 2026-12-24. This does NOT certify current Production source semantics.
-- Apply only to mahgoldi_mahgold_stage or disposable mahgold_ci. Manual quote/handoff writes remain MFA-gated.
BEGIN;

DO $pricing_cert_preflight$
DECLARE
  v_required text[] := ARRAY[
    'public.products',
    'public.market_quotes',
    'public.store_settings',
    'mahgold_private.market_quote_history',
    'mahgold_private.quote_pricing_batch_audit',
    'mahgold_private.product_price_provenance',
    'mahgold_private.provider_handoff_authorizations',
    'mahgold_private.provider_handoff_audit',
    'mahgold_private.manual_quote_audit',
    'mahgold_private.product_admin_price_history',
    'mahgold_private.provider_health_state'
  ];
  v_name text;
  v_step_up_not_null boolean;
  v_function_def text;
BEGIN
  IF current_database() NOT IN ('mahgoldi_mahgold_stage','mahgold_ci') THEN
    RAISE EXCEPTION 'STOP: provisional pricing certification is Stage/CI-only';
  END IF;
  IF current_setting('server_version_num')::integer < 130000
     OR current_setting('server_version_num')::integer >= 140000 THEN
    RAISE EXCEPTION 'STOP: PostgreSQL 13 is required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_stage' AND NOT rolsuper)
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='mahgoldi_mahgold_api' AND NOT rolsuper) THEN
    RAISE EXCEPTION 'STOP: expected restricted Stage roles are missing';
  END IF;

  FOREACH v_name IN ARRAY v_required LOOP
    IF to_regclass(v_name) IS NULL THEN
      RAISE EXCEPTION 'STOP: required pricing relation is missing: %', v_name;
    END IF;
  END LOOP;

  IF to_regprocedure('mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)') IS NULL
     OR to_regprocedure('mahgold_private.reprice_products_for_quote(bigint,bigint)') IS NULL
     OR to_regprocedure('mahgold_private.admin_save_product(text,text,uuid,jsonb)') IS NULL
     OR to_regprocedure('mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)') IS NULL
     OR to_regprocedure('mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)') IS NULL THEN
    RAISE EXCEPTION 'STOP: required atomic pricing or MFA-gated mutation function is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute a
    WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
      AND a.attname='session_id' AND a.attnum>0 AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION 'STOP: provider handoff session binding column is missing';
  END IF;

  SELECT a.attnotnull INTO v_step_up_not_null
  FROM pg_attribute a
  WHERE a.attrelid='mahgold_private.provider_handoff_authorizations'::regclass
    AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
  IF v_step_up_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOP: provider handoff must retain mandatory MFA step_up_id';
  END IF;

  SELECT a.attnotnull INTO v_step_up_not_null
  FROM pg_attribute a
  WHERE a.attrelid='mahgold_private.manual_quote_audit'::regclass
    AND a.attname='step_up_id' AND a.attnum>0 AND NOT a.attisdropped;
  IF v_step_up_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'STOP: manual quote audit must retain mandatory MFA step_up_id';
  END IF;

  SELECT pg_get_functiondef(
    'mahgold_private.admin_set_manual_gold18_quote(text,text,numeric,text)'::regprocedure
  ) INTO v_function_def;
  IF position('admin_step_up' IN v_function_def)=0
     OR position('market_quotes.write' IN v_function_def)=0 THEN
    RAISE EXCEPTION 'STOP: manual quote function does not enforce Step-up MFA';
  END IF;

  SELECT pg_get_functiondef(
    'mahgold_private.admin_authorize_talasanj_gold18_handoff(text,text,text)'::regprocedure
  ) INTO v_function_def;
  IF position('admin_step_up' IN v_function_def)=0
     OR position('market_quotes.write' IN v_function_def)=0 THEN
    RAISE EXCEPTION 'STOP: provider handoff function does not enforce Step-up MFA';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api','public.products','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','public.market_quotes','UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.market_quote_history','SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api','mahgold_private.product_price_provenance','SELECT') THEN
    RAISE EXCEPTION 'STOP: API runtime role has direct table privileges outside the security-definer contract';
  END IF;

  IF NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.ingest_talasanj_gold18_quote(numeric,timestamp with time zone,timestamp with time zone)','EXECUTE')
     OR NOT has_function_privilege('mahgoldi_mahgold_api',
       'mahgold_private.admin_save_product(text,text,uuid,jsonb)','EXECUTE') THEN
    RAISE EXCEPTION 'STOP: API runtime role lacks required security-definer function execution';
  END IF;
END
$pricing_cert_preflight$;

CREATE TABLE IF NOT EXISTS mahgold_private.pricing_reconciliation_certifications (
  certificate_key text PRIMARY KEY
    CHECK (certificate_key='talasanj-gold18-stage-20261204-provisional'),
  provider text NOT NULL CHECK (provider='talasanj'),
  symbol text NOT NULL CHECK (symbol='gold_18k'),
  status text NOT NULL
    CHECK (status IN ('provisional_owner_approved','revoked')),
  source_snapshot_date date NOT NULL,
  backup_restore_workflow_run_id bigint NOT NULL,
  selected_backup_run_id bigint NOT NULL,
  source_functions_blob_sha1 text NOT NULL CHECK (source_functions_blob_sha1 ~ '^[0-9a-f]{40}$'),
  parity_test_blob_sha1 text NOT NULL CHECK (parity_test_blob_sha1 ~ '^[0-9a-f]{40}$'),
  parity_workflow_run_id bigint NOT NULL,
  pg13_workflow_run_id bigint NOT NULL,
  quote_trigger_vectors integer NOT NULL CHECK (quote_trigger_vectors=512),
  product_trigger_vectors integer NOT NULL CHECK (product_trigger_vectors=512),
  mismatch_count integer NOT NULL CHECK (mismatch_count=0),
  approval_scope text NOT NULL CHECK (approval_scope='stage_only'),
  approval_basis text NOT NULL CHECK (length(btrim(approval_basis)) >= 40),
  approved_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  revoked_at timestamptz,
  CHECK ((status='revoked') = (revoked_at IS NOT NULL))
);

ALTER TABLE mahgold_private.pricing_reconciliation_certifications
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.pricing_reconciliation_certifications
  FROM PUBLIC,mahgoldi_mahgold_api;

-- This row records the project owner's explicit, temporary Stage-only approval.
-- ON CONFLICT DO NOTHING is intentional: rerunning this migration never reactivates a revoked certificate.
INSERT INTO mahgold_private.pricing_reconciliation_certifications (
  certificate_key,provider,symbol,status,source_snapshot_date,
  backup_restore_workflow_run_id,selected_backup_run_id,
  source_functions_blob_sha1,parity_test_blob_sha1,
  parity_workflow_run_id,pg13_workflow_run_id,
  quote_trigger_vectors,product_trigger_vectors,mismatch_count,
  approval_scope,approval_basis
) VALUES (
  'talasanj-gold18-stage-20261204-provisional',
  'talasanj','gold_18k','provisional_owner_approved',DATE '2026-12-04',
  47326331032,47269095546,
  '2cefc472923659365c4902839dc2b20f55099527',
  'ad43c54bfdcd4f63163ec568905fa31e7f854474',
  51540641600,51540641642,
  512,512,0,
  'stage_only',
  'Project owner explicitly approved the 2026-12-04 recovered backup snapshot as a temporary and limited basis for Stage pricing activation on 2026-12-24.'
) ON CONFLICT (certificate_key) DO NOTHING;

CREATE OR REPLACE FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, mahgold_private
AS $function$
  SELECT current_database() = 'mahgoldi_mahgold_stage'
     AND EXISTS (
       SELECT 1
       FROM mahgold_private.pricing_reconciliation_certifications c
       WHERE c.certificate_key='talasanj-gold18-stage-20261204-provisional'
         AND c.provider='talasanj'
         AND c.symbol='gold_18k'
         AND c.status='provisional_owner_approved'
         AND c.source_snapshot_date=DATE '2026-12-04'
         AND c.backup_restore_workflow_run_id=47326331032
         AND c.selected_backup_run_id=47269095546
         AND c.source_functions_blob_sha1='2cefc472923659365c4902839dc2b20f55099527'
         AND c.parity_test_blob_sha1='ad43c54bfdcd4f63163ec568905fa31e7f854474'
         AND c.parity_workflow_run_id=51540641600
         AND c.pg13_workflow_run_id=51540641642
         AND c.quote_trigger_vectors=512
         AND c.product_trigger_vectors=512
         AND c.mismatch_count=0
         AND c.approval_scope='stage_only'
         AND c.revoked_at IS NULL
     );
$function$;

ALTER FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.talasanj_pricing_reconciliation_is_certified()
  TO mahgoldi_mahgold_api;

COMMENT ON TABLE mahgold_private.pricing_reconciliation_certifications IS
  'Owner-approved, auditable pricing parity certificates. Provisional certificates are Stage-only and can be revoked by the database owner.';

COMMIT;
