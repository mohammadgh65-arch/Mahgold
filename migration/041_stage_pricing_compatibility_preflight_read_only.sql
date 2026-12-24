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
