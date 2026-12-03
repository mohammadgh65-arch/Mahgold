-- MAHGOLD STAGE INSTALLER — REVIEW/APPROVAL REQUIRED
-- Target is strictly mahgoldi_mahgold_stage. Never run on production.
-- Run the whole file as one SQL submission in phpPgAdmin while connected as mahgoldi.
-- It verifies all safety gates before the first DDL, then assumes the NOLOGIN owner role.
-- If any guard fails, execution stops before migration DDL.
-- Payment remains disabled. No customer/order/payment data is imported.

DO $mahgold_stage_preflight$
DECLARE
  v_owner record;
  v_api record;
  v_db_owner text;
  v_objects bigint;
  v_public_create boolean;
BEGIN
  IF current_database() <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'STOP: wrong database %, expected mahgoldi_mahgold_stage', current_database();
  END IF;

  IF session_user <> 'mahgoldi' OR current_user <> 'mahgoldi' THEN
    RAISE EXCEPTION 'STOP: connect as mahgoldi; session_user=%, current_user=%', session_user, current_user;
  END IF;

  SELECT * INTO v_owner FROM pg_catalog.pg_roles WHERE rolname='mahgoldi_mahgold_stage';
  IF NOT FOUND OR v_owner.rolcanlogin OR v_owner.rolsuper OR v_owner.rolcreatedb OR v_owner.rolcreaterole OR v_owner.rolreplication THEN
    RAISE EXCEPTION 'STOP: owner role attributes do not match the verified NOLOGIN least-privilege role';
  END IF;

  SELECT * INTO v_api FROM pg_catalog.pg_roles WHERE rolname='mahgoldi_mahgold_api';
  IF NOT FOUND OR NOT v_api.rolcanlogin OR v_api.rolsuper OR v_api.rolcreatedb OR v_api.rolcreaterole OR v_api.rolreplication THEN
    RAISE EXCEPTION 'STOP: API role attributes do not match the verified LOGIN least-privilege role';
  END IF;

  IF (SELECT rolsuper FROM pg_catalog.pg_roles WHERE rolname=session_user) THEN
    RAISE EXCEPTION 'STOP: migration login must not be a superuser';
  END IF;
  IF NOT pg_catalog.pg_has_role(session_user, 'mahgoldi_mahgold_stage', 'MEMBER') THEN
    RAISE EXCEPTION 'STOP: connected login is not a member of the Stage owner role';
  END IF;
  IF pg_catalog.pg_has_role('mahgoldi_mahgold_api', 'mahgoldi_mahgold_stage', 'MEMBER') THEN
    RAISE EXCEPTION 'STOP: runtime API unexpectedly inherits Stage owner membership';
  END IF;

  SELECT pg_catalog.pg_get_userbyid(datdba) INTO v_db_owner
  FROM pg_catalog.pg_database WHERE datname=current_database();
  IF v_db_owner <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'STOP: database owner is %, expected mahgoldi_mahgold_stage', v_db_owner;
  END IF;
  IF NOT pg_catalog.has_database_privilege('mahgoldi_mahgold_stage', current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'STOP: Stage owner lacks database CREATE';
  END IF;
  IF NOT pg_catalog.has_schema_privilege('mahgoldi_mahgold_stage', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'STOP: Stage owner lacks CREATE on public schema';
  END IF;
  IF NOT pg_catalog.has_schema_privilege('mahgoldi_mahgold_api', 'public', 'USAGE') THEN
    RAISE EXCEPTION 'STOP: API role lacks public schema USAGE';
  END IF;
  IF pg_catalog.has_schema_privilege('mahgoldi_mahgold_api', 'public', 'CREATE') THEN
    RAISE EXCEPTION 'STOP: API role has CREATE on public schema';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_catalog.pg_namespace n,
         LATERAL pg_catalog.aclexplode(COALESCE(n.nspacl, pg_catalog.acldefault('n', n.nspowner))) a
    WHERE n.nspname='public' AND a.grantee=0 AND a.privilege_type='CREATE'
  ) THEN
    RAISE EXCEPTION 'STOP: PUBLIC has CREATE on public schema';
  END IF;
  IF pg_catalog.to_regnamespace('mahgold_private') IS NOT NULL THEN
    RAISE EXCEPTION 'STOP: mahgold_private schema already exists; target is not empty';
  END IF;

  SELECT count(*) INTO v_objects
  FROM pg_catalog.pg_class c
  JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='public' AND c.relkind IN ('r','p','v','m','S','f');
  SELECT v_objects + count(*) INTO v_objects
  FROM pg_catalog.pg_proc p
  JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
  WHERE n.nspname='public';
  IF v_objects <> 0 THEN
    RAISE EXCEPTION 'STOP: found % existing application relations/routines in public; expected zero', v_objects;
  END IF;

  IF current_setting('server_version_num')::integer < 130000
     OR current_setting('server_version_num')::integer >= 140000 THEN
    RAISE EXCEPTION 'STOP: PostgreSQL 13 is required; found %', current_setting('server_version');
  END IF;
  IF pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to('abc','UTF8')), 'hex')
     <> 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
     OR pg_catalog.gen_random_uuid() IS NULL THEN
    RAISE EXCEPTION 'STOP: PostgreSQL core SHA-256/UUID self-test failed';
  END IF;

  RAISE NOTICE 'PREFLIGHT PASSED: database=%, login=%, owner=%, api=%, application_objects=%',
    current_database(), session_user, 'mahgoldi_mahgold_stage', 'mahgoldi_mahgold_api', v_objects;
END
$mahgold_stage_preflight$;

SET ROLE mahgoldi_mahgold_stage;
DO $mahgold_owner_role_check$
BEGIN
  IF current_user <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'STOP: SET ROLE to Stage owner did not take effect';
  END IF;
END
$mahgold_owner_role_check$;

-- The following migrations are concatenated verbatim from the reviewed branch.
-- Each migration retains its own BEGIN/COMMIT boundary.
-- ===== 001_initial_schema_pg13_DRAFT =====
-- Mahgold independent backend: PostgreSQL 13.23 schema draft
-- STATUS: REVIEW ONLY. NOT EXECUTED ON ANY DATABASE.
-- Apply only to a newly-created, isolated staging database after review.
-- No source data, customer accounts, test orders, secrets, or admin accounts are inserted.
-- Payment remains disabled. No mechanism here can mark an order paid.

BEGIN;

-- PostgreSQL 13 provides gen_random_uuid() in core; no extension is required.
CREATE SCHEMA IF NOT EXISTS mahgold_private;

-- Independent identity store. Supabase auth.users is not reused.
CREATE TABLE IF NOT EXISTS public.app_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text,
  phone text,
  full_name text,
  avatar_url text,
  preferred_auth_method text NOT NULL DEFAULT 'email'
    CHECK (preferred_auth_method IN ('email','phone')),
  role text NOT NULL DEFAULT 'customer'
    CHECK (role IN ('customer','admin')),
  is_active boolean NOT NULL DEFAULT true,
  email_verified_at timestamptz,
  phone_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_users_email_normalized CHECK (email IS NULL OR email = lower(btrim(email))),
  CONSTRAINT app_users_has_login_identifier CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS app_users_email_uq ON public.app_users(email) WHERE email IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS app_users_phone_uq ON public.app_users(phone) WHERE phone IS NOT NULL;

-- OTP records store only an HMAC/hash, never the clear code.
CREATE TABLE IF NOT EXISTS mahgold_private.auth_otps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.app_users(id) ON DELETE CASCADE,
  destination text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email','sms')),
  purpose text NOT NULL CHECK (purpose IN ('login','admin_login','verify_email','verify_phone','admin_step_up')),
  code_digest text NOT NULL,
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  attempts smallint NOT NULL DEFAULT 0 CHECK (attempts BETWEEN 0 AND 5),
  request_ip_digest text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (expires_at > created_at)
);
-- The API must consume/invalidate an older challenge inside a transaction before inserting a new one.
CREATE UNIQUE INDEX IF NOT EXISTS auth_otps_one_unconsumed_uq
  ON mahgold_private.auth_otps(destination, purpose) WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS auth_otps_destination_created_idx
  ON mahgold_private.auth_otps(destination, created_at DESC);
CREATE INDEX IF NOT EXISTS auth_otps_expiry_idx
  ON mahgold_private.auth_otps(expires_at);

-- Distributed rate-limit counters: only keyed digests are retained, never raw IP addresses.
CREATE TABLE IF NOT EXISTS mahgold_private.auth_rate_limits (
  scope_digest text NOT NULL,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (scope_digest, window_started_at)
);
CREATE INDEX IF NOT EXISTS auth_rate_limits_updated_idx
  ON mahgold_private.auth_rate_limits(updated_at);

-- Opaque session tokens are hashed before storage; raw tokens stay only in secure cookies.
CREATE TABLE IF NOT EXISTS mahgold_private.auth_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  token_digest text NOT NULL UNIQUE,
  csrf_digest text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  ip_digest text,
  user_agent text,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON mahgold_private.auth_sessions(user_id);
CREATE INDEX IF NOT EXISTS auth_sessions_expiry_idx ON mahgold_private.auth_sessions(expires_at);

-- Separate short-lived proof for sensitive administrator actions.
CREATE TABLE IF NOT EXISTS mahgold_private.admin_step_up (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  proof_digest text NOT NULL UNIQUE,
  action_scope text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  revoked_at timestamptz,
  CHECK (expires_at > verified_at)
);
CREATE INDEX IF NOT EXISTS admin_step_up_user_expiry_idx
  ON mahgold_private.admin_step_up(user_id, action_scope, expires_at)
  WHERE consumed_at IS NULL AND revoked_at IS NULL;

-- TOTP secrets are authenticated-encrypted by the API before storage.
-- last_used_step prevents accepting the same TOTP time-step more than once.
CREATE TABLE IF NOT EXISTS mahgold_private.admin_mfa_factors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  factor_type text NOT NULL DEFAULT 'totp' CHECK (factor_type = 'totp'),
  secret_ciphertext bytea NOT NULL,
  encryption_key_version smallint NOT NULL DEFAULT 1 CHECK (encryption_key_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  last_used_step bigint,
  revoked_at timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS admin_mfa_one_active_factor_uq
  ON mahgold_private.admin_mfa_factors(user_id)
  WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS admin_mfa_factors_user_idx
  ON mahgold_private.admin_mfa_factors(user_id);

-- Recovery codes are random, single-use, and stored only as keyed digests.
CREATE TABLE IF NOT EXISTS mahgold_private.admin_recovery_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  code_digest text NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX IF NOT EXISTS admin_recovery_codes_user_idx
  ON mahgold_private.admin_recovery_codes(user_id);

CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL UNIQUE,
  slug text,
  description text,
  icon text,
  sort_order integer DEFAULT 0,
  is_active boolean DEFAULT true,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  category text NOT NULL CHECK (category IN ('طلای زینتی','طلای آب‌شده','سکه','شمش','انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','نیم ست','سایر زیورآلات')),
  description text NOT NULL DEFAULT '',
  image_url text,
  weight_grams numeric(12,3) NOT NULL DEFAULT 0 CHECK (weight_grams >= 0),
  karat numeric(5,2) NOT NULL DEFAULT 18 CHECK (karat > 0 AND karat <= 24),
  price_toman bigint NOT NULL DEFAULT 0 CHECK (price_toman >= 0),
  pricing_mode text NOT NULL DEFAULT 'manual' CHECK (pricing_mode IN ('manual','auto')),
  markup_percent numeric(7,3) NOT NULL DEFAULT 0 CHECK (markup_percent >= 0),
  stock integer NOT NULL DEFAULT 0 CHECK (stock >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  tag text,
  labor_mode text NOT NULL DEFAULT 'percent' CHECK (labor_mode IN ('percent','per_gram','fixed')),
  labor_value numeric(14,4) NOT NULL DEFAULT 0 CHECK (labor_value >= 0),
  seller_profit_percent numeric(8,4) NOT NULL DEFAULT 7 CHECK (seller_profit_percent >= 0),
  commission_percent numeric(8,4) NOT NULL DEFAULT 0 CHECK (commission_percent >= 0),
  vat_percent numeric(8,4) NOT NULL DEFAULT 10 CHECK (vat_percent >= 0),
  attributes jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS products_active_category_idx
  ON public.products(is_active, category);

CREATE TABLE IF NOT EXISTS public.market_quotes (
  -- Source uses GENERATED ALWAYS. Preserve source IDs only with OVERRIDING SYSTEM VALUE during approved import.
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  symbol text NOT NULL UNIQUE,
  title text NOT NULL,
  price_toman numeric(18,2) NOT NULL CHECK (price_toman >= 0),
  source text NOT NULL,
  observed_at timestamptz NOT NULL,
  is_live boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  provider_updated_at timestamptz
);
CREATE INDEX IF NOT EXISTS market_quotes_observed_at_idx
  ON public.market_quotes(observed_at DESC);

CREATE TABLE IF NOT EXISTS public.store_settings (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  store_name text NOT NULL DEFAULT 'مه گلد', -- Current source singleton row is also مه گلد; do not use the legacy زرین default.
  currency text NOT NULL DEFAULT 'تومان',
  default_markup_percent numeric(7,3) NOT NULL DEFAULT 0 CHECK (default_markup_percent >= 0),
  price_provider_status text NOT NULL DEFAULT 'not_configured'
    CHECK (price_provider_status IN ('not_configured','connected','stale','error')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.store_admins (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.site_content (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  content jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES public.app_users(id)
);
CREATE INDEX IF NOT EXISTS site_content_updated_by_idx ON public.site_content(updated_by);

CREATE TABLE IF NOT EXISTS public.customer_cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE CASCADE,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity BETWEEN 1 AND 99),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(user_id, product_id)
);
CREATE INDEX IF NOT EXISTS customer_cart_items_product_id_idx ON public.customer_cart_items(product_id);
CREATE INDEX IF NOT EXISTS customer_cart_items_user_id_idx ON public.customer_cart_items(user_id);

-- Guest checkout scopes are opaque, server-issued identities for anonymous checkout.
-- Store only a keyed digest; raw bearer tokens exist only in the Secure HttpOnly cookie.
CREATE TABLE IF NOT EXISTS mahgold_private.guest_scopes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_digest bytea NOT NULL UNIQUE CHECK (octet_length(token_digest) = 32),
  key_version smallint NOT NULL DEFAULT 1 CHECK (key_version > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  last_seen_at timestamptz,
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS guest_scopes_expiry_idx
  ON mahgold_private.guest_scopes(expires_at)
  WHERE revoked_at IS NULL;

-- Orders are schema-only at initial launch. No rows are imported or seeded.
-- The API must enforce the full order lifecycle transactionally.
CREATE TABLE IF NOT EXISTS public.orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- Source uses GENERATED ALWAYS. Keep test/order rows out; new order numbers are server-generated.
  order_number bigint GENERATED ALWAYS AS IDENTITY UNIQUE,
  customer_name text NOT NULL,
  customer_phone text NOT NULL,
  customer_email text,
  shipping_address text,
  customer_note text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','awaiting_payment','paid','processing','shipped','completed','cancelled','payment_failed')),
  currency text NOT NULL DEFAULT 'تومان',
  subtotal_toman bigint NOT NULL CHECK (subtotal_toman >= 0),
  shipping_toman bigint NOT NULL DEFAULT 0 CHECK (shipping_toman >= 0),
  total_toman bigint NOT NULL CHECK (total_toman >= 0),
  payment_provider text,
  payment_reference text,
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  customer_id uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  guest_scope_id uuid REFERENCES mahgold_private.guest_scopes(id) ON DELETE RESTRICT,
  idempotency_key uuid,
  idempotency_fingerprint text,
  idempotency_response jsonb,
  archived_at timestamptz,
  archived_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.app_users(id) ON DELETE SET NULL,
  CONSTRAINT orders_customer_or_guest_scope_exclusive CHECK (customer_id IS NULL OR guest_scope_id IS NULL),
  CONSTRAINT orders_positive_amounts CHECK (subtotal_toman > 0 AND total_toman > 0),
  CONSTRAINT orders_total_consistency CHECK (total_toman = subtotal_toman + shipping_toman)
);
CREATE UNIQUE INDEX IF NOT EXISTS orders_idempotency_key_uidx
  ON public.orders(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_created_at_idx ON public.orders(created_at DESC);
CREATE INDEX IF NOT EXISTS orders_status_idx ON public.orders(status);
CREATE INDEX IF NOT EXISTS orders_customer_created_idx ON public.orders(customer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS orders_archived_by_idx ON public.orders(archived_by);
CREATE INDEX IF NOT EXISTS orders_deleted_by_idx ON public.orders(deleted_by);
CREATE INDEX IF NOT EXISTS orders_active_admin_created_idx ON public.orders(created_at DESC)
  WHERE archived_at IS NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS orders_active_admin_list_idx ON public.orders( created_at DESC)
  WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS orders_archived_admin_created_idx ON public.orders(created_at DESC)
  WHERE archived_at IS NOT NULL AND deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS orders_archived_admin_list_idx ON public.orders(archived_at DESC)
  WHERE archived_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS orders_deleted_admin_created_idx ON public.orders(created_at DESC)
  WHERE deleted_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  product_name text NOT NULL,
  category text NOT NULL,
  weight_grams numeric(12,3) NOT NULL DEFAULT 0 CHECK (weight_grams >= 0),
  karat numeric(5,2) NOT NULL DEFAULT 18 CHECK (karat > 0 AND karat <= 24),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_toman bigint NOT NULL,
  line_total_toman bigint NOT NULL,
  CONSTRAINT order_items_unit_price_toman_check CHECK (unit_price_toman >= 0),
  CONSTRAINT order_items_line_total_toman_check CHECK (line_total_toman >= 0),
  CONSTRAINT order_items_positive_prices_check CHECK (unit_price_toman > 0 AND line_total_toman > 0),
  CONSTRAINT order_items_line_math_check CHECK (line_total_toman = unit_price_toman * quantity),
  created_at timestamptz NOT NULL DEFAULT now(),
  pricing_mode text NOT NULL DEFAULT 'manual' CHECK (pricing_mode IN ('manual','auto')),
  gold_rate_toman numeric,
  gold_value_toman bigint,
  labor_toman bigint,
  seller_profit_toman bigint,
  commission_toman bigint,
  vat_toman bigint,
  pricing_breakdown jsonb
);
CREATE INDEX IF NOT EXISTS order_items_order_id_idx ON public.order_items(order_id);
CREATE INDEX IF NOT EXISTS order_items_product_id_idx ON public.order_items(product_id);

CREATE TABLE IF NOT EXISTS public.order_status_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  status text NOT NULL,
  note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS order_status_events_order_created_idx
  ON public.order_status_events(order_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.inventory_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id uuid NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity integer NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'reserved'
    CHECK (status IN ('reserved','consumed','released','expired')),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '15 minutes'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(order_id, product_id),
  CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS inventory_reservations_expiry_idx
  ON public.inventory_reservations(status, expires_at);
CREATE INDEX IF NOT EXISTS inventory_reservations_product_idx
  ON public.inventory_reservations(product_id, status, expires_at);

-- Intentionally no admin account, no OTP, no session, no customer, no order rows.
-- Intentionally no grants: hosting DB role names/ownership must be confirmed first.
-- This remains a review draft, not a production-ready or byte-for-byte clone.
-- Identity import note: market_quotes.id and orders.order_number are ALWAYS identity
-- columns in the source and target. An approved data import that preserves IDs must
-- use INSERT ... OVERRIDING SYSTEM VALUE, then set each identity sequence to a safe
-- next value. Do not import orders or dependent test rows under the current policy.
-- Remaining source indexes, exact FK delete actions, trigger dependencies, grants,
-- and the complete column diff still require final reconciliation and PG13 staging tests.
-- No live database or host has been modified.

COMMIT;


-- ===== 002_security_triggers_pg13_DRAFT =====
-- Mahgold PostgreSQL 13 security triggers (REVIEW-ONLY DRAFT)
-- NOT EXECUTED. Depends on migration/001_initial_schema_pg13_DRAFT.sql.
-- Payments are deliberately disabled: paid is rejected on INSERT and UPDATE.

BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.reject_paid_while_payment_disabled()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
BEGIN
  IF NEW.status = 'paid' THEN
    RAISE EXCEPTION 'Payment confirmation is disabled'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status <> 'pending' THEN
    RAISE EXCEPTION 'New orders must start as pending'
      USING ERRCODE = '23514';
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status = 'pending' AND NEW.status IN ('awaiting_payment','cancelled','payment_failed'))
      OR
      (OLD.status = 'awaiting_payment' AND NEW.status IN ('cancelled','payment_failed'))
      OR
      (OLD.status = 'paid' AND NEW.status = 'processing')
      OR
      (OLD.status = 'processing' AND NEW.status = 'shipped')
      OR
      (OLD.status = 'shipped' AND NEW.status = 'completed')
    ) THEN
      RAISE EXCEPTION 'Invalid order status transition: % -> %', OLD.status, NEW.status
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_orders_payment_and_transition_guard ON public.orders;
CREATE TRIGGER mahgold_orders_payment_and_transition_guard
BEFORE INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION mahgold_private.reject_paid_while_payment_disabled();

CREATE OR REPLACE FUNCTION mahgold_private.record_order_status_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.order_status_events(order_id, status, note)
    VALUES (NEW.id, NEW.status, 'Order created');
  ELSIF NEW.status IS DISTINCT FROM OLD.status THEN
    INSERT INTO public.order_status_events(order_id, status, note)
    VALUES (NEW.id, NEW.status, NULL);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_orders_status_history ON public.orders;
CREATE TRIGGER mahgold_orders_status_history
AFTER INSERT OR UPDATE OF status ON public.orders
FOR EACH ROW
EXECUTE FUNCTION mahgold_private.record_order_status_event();

CREATE OR REPLACE FUNCTION mahgold_private.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mahgold_products_updated_at ON public.products;
CREATE TRIGGER mahgold_products_updated_at
BEFORE UPDATE ON public.products
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_cart_updated_at ON public.customer_cart_items;
CREATE TRIGGER mahgold_cart_updated_at
BEFORE UPDATE ON public.customer_cart_items
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_orders_updated_at ON public.orders;
CREATE TRIGGER mahgold_orders_updated_at
BEFORE UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_reservations_updated_at ON public.inventory_reservations;
CREATE TRIGGER mahgold_reservations_updated_at
BEFORE UPDATE ON public.inventory_reservations
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_store_settings_updated_at ON public.store_settings;
CREATE TRIGGER mahgold_store_settings_updated_at
BEFORE UPDATE ON public.store_settings
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

DROP TRIGGER IF EXISTS mahgold_site_content_updated_at ON public.site_content;
CREATE TRIGGER mahgold_site_content_updated_at
BEFORE UPDATE ON public.site_content
FOR EACH ROW EXECUTE FUNCTION mahgold_private.set_updated_at();

-- IMPORTANT:
-- 1) Do not apply until table/column reconciliation and independent test review finish.
-- 2) SECURITY DEFINER function ownership must be a non-login migration/owner role.
-- 3) Revoke EXECUTE from PUBLIC and grant only what is strictly needed after roles exist.
-- 4) The current unconditional paid block is intentional. Enabling payments later requires
--    a separately reviewed gateway-verification design; never simply remove this guard.
-- 5) API must write order and items/status history in a single transaction.
-- 6) This draft does not yet implement reservation release/consumption, stock locking,
--    idempotency enforcement, product price recalculation or admin step-up validation.

COMMIT;


-- ===== 003_runtime_privileges_pg13_DRAFT =====
-- Mahgold least-privilege runtime grants for PostgreSQL 13.
-- REVIEW ONLY. NOT EXECUTED. Uses the verified cPanel NOLOGIN owner role mahgoldi_mahgold_stage
-- and LOGIN runtime role mahgoldi_mahgold_api. Run only on an approved isolated Stage DB after review.
-- Do not put role passwords in this file or repository.
-- The API business routes are not implemented yet; this grants only current auth
-- route access plus safe public catalog reads. Extend only alongside reviewed routes.

BEGIN;

DO $$
DECLARE
  owner_role record;
  api_role record;
  session_is_superuser boolean;
BEGIN
  SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
    INTO owner_role FROM pg_roles WHERE rolname = 'mahgoldi_mahgold_stage';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required NOLOGIN role mahgoldi_mahgold_stage does not exist';
  END IF;
  IF owner_role.rolcanlogin OR owner_role.rolsuper OR owner_role.rolcreatedb
     OR owner_role.rolcreaterole OR owner_role.rolreplication THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_stage must be NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION';
  END IF;

  SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
    INTO api_role FROM pg_roles WHERE rolname = 'mahgoldi_mahgold_api';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required LOGIN role mahgoldi_mahgold_api does not exist';
  END IF;
  IF NOT api_role.rolcanlogin OR api_role.rolsuper OR api_role.rolcreatedb
     OR api_role.rolcreaterole OR api_role.rolreplication THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api must be LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    JOIN pg_roles granted ON granted.oid = m.roleid
    WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = 'mahgoldi_mahgold_api')
  ) THEN
    RAISE EXCEPTION 'mahgoldi_mahgold_api has role memberships; inspect and remove unintended inheritance first';
  END IF;

  -- Ownership transfer is not guaranteed by CREATEROLE alone. Fail early unless
  -- the migration session can assume mahgoldi_mahgold_stage and that role can own objects
  -- in the target database and public schema. Superusers bypass these checks.
  SELECT rolsuper INTO session_is_superuser
    FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(session_is_superuser, false) AND current_user <> 'mahgoldi_mahgold_stage'
     AND NOT pg_has_role(current_user, 'mahgoldi_mahgold_stage', 'MEMBER') THEN
    RAISE EXCEPTION 'Migration session must be a superuser or a member of mahgoldi_mahgold_stage';
  END IF;
  IF NOT COALESCE(session_is_superuser, false) THEN
    IF NOT has_database_privilege('mahgoldi_mahgold_stage', current_database(), 'CREATE') THEN
      RAISE EXCEPTION 'mahgoldi_mahgold_stage needs CREATE on the target database for schema ownership';
    END IF;
    IF NOT has_schema_privilege('mahgoldi_mahgold_stage', 'public', 'CREATE') THEN
      RAISE EXCEPTION 'mahgoldi_mahgold_stage needs CREATE on schema public for table ownership';
    END IF;
  END IF;
END $$;

-- Keep the private namespace owned by the non-login migration role.
ALTER SCHEMA mahgold_private OWNER TO mahgoldi_mahgold_stage;

-- PUBLIC must not create objects or access the private schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA mahgold_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public, mahgold_private TO mahgoldi_mahgold_api;
-- Runtime role must never create objects, even if a hosting default or prior grant exists.
REVOKE CREATE ON SCHEMA public, mahgold_private FROM mahgoldi_mahgold_api;
REVOKE CREATE ON SCHEMA mahgold_private FROM PUBLIC;

-- Fail closed if the migration principal cannot enforce the host's public-schema ACL.
DO $mahgold$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) a
    WHERE n.nspname = 'public'
      AND a.grantee = 0
      AND a.privilege_type = 'CREATE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not have CREATE on schema public; ask the host to revoke it before migration';
  END IF;

  IF has_schema_privilege('mahgoldi_mahgold_api', 'public', 'CREATE')
     OR has_schema_privilege('mahgoldi_mahgold_api', 'mahgold_private', 'CREATE') THEN
    RAISE EXCEPTION 'Runtime API role must not have CREATE on application schemas';
  END IF;
END
$mahgold$;

-- All application objects remain owned by the non-login migration owner.
ALTER TABLE public.app_users OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.store_admins OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.products OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.categories OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.market_quotes OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.store_settings OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.site_content OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.customer_cart_items OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.orders OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.order_items OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.order_status_events OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE public.inventory_reservations OWNER TO mahgoldi_mahgold_stage;

ALTER TABLE mahgold_private.auth_otps OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.auth_rate_limits OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.auth_sessions OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.admin_step_up OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.admin_mfa_factors OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.admin_recovery_codes OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.guest_scopes OWNER TO mahgoldi_mahgold_stage;

ALTER FUNCTION mahgold_private.reject_paid_while_payment_disabled() OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.record_order_status_event() OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.set_updated_at() OWNER TO mahgoldi_mahgold_stage;

-- Remove all inherited table privileges before applying the explicit runtime matrix.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON ALL TABLES IN SCHEMA mahgold_private FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA mahgold_private FROM PUBLIC, mahgoldi_mahgold_api;

-- Customer identity: role is deliberately not updateable by the runtime role.
GRANT SELECT (id,email,phone,full_name,avatar_url,preferred_auth_method,role,is_active,email_verified_at,phone_verified_at,created_at,updated_at)
  ON public.app_users TO mahgoldi_mahgold_api;
GRANT INSERT (email,email_verified_at)
  ON public.app_users TO mahgoldi_mahgold_api;
GRANT INSERT (phone,phone_verified_at,preferred_auth_method)
  ON public.app_users TO mahgoldi_mahgold_api;
GRANT UPDATE (email_verified_at,phone_verified_at,updated_at)
  ON public.app_users TO mahgoldi_mahgold_api;

-- Admin membership is readable for authorization but never writable by API.
GRANT SELECT ON public.store_admins TO mahgoldi_mahgold_api;

-- Current customer authentication and administrator MFA/session flows.
GRANT SELECT, INSERT, UPDATE ON mahgold_private.auth_otps TO mahgoldi_mahgold_api;
GRANT INSERT, UPDATE ON mahgold_private.auth_rate_limits TO mahgoldi_mahgold_api;
GRANT SELECT (scope_digest,window_started_at,request_count)
  ON mahgold_private.auth_rate_limits TO mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.auth_sessions TO mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_step_up TO mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_mfa_factors TO mahgoldi_mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_recovery_codes TO mahgoldi_mahgold_api;
-- Guest scope lifecycle: API may create, validate, touch and revoke scopes; never delete directly.
GRANT SELECT, INSERT, UPDATE ON mahgold_private.guest_scopes TO mahgoldi_mahgold_api;

-- Public storefront read surface. No catalog or financial writes are granted yet.
GRANT SELECT ON public.products, public.categories, public.market_quotes,
  public.store_settings, public.site_content TO mahgoldi_mahgold_api;

-- No DML is granted to orders/cart/inventory until their transactional API routes
-- and step-up/ownership checks have been implemented and tested.
-- No sequence grants are needed by the currently implemented auth endpoints.

-- Future objects created by the owner must not silently become PUBLIC-callable.
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA mahgold_private
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA mahgold_private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgoldi_mahgold_stage IN SCHEMA mahgold_private
  REVOKE USAGE, SELECT ON SEQUENCES FROM PUBLIC;

-- SECURITY DEFINER functions are trigger-only. Remove default PUBLIC EXECUTE.
REVOKE ALL ON FUNCTION mahgold_private.reject_paid_while_payment_disabled() FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.record_order_status_event() FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.set_updated_at() FROM PUBLIC, mahgoldi_mahgold_api;

COMMIT;


-- ===== 004_customer_business_functions_pg13_DRAFT =====
-- Stage 32-33: customer-scoped business read/write functions.
-- SECURITY DEFINER functions keep mahgoldi_mahgold_api away from direct cart/order table DML.
-- Apply only after 001-003 on the disposable PostgreSQL 13 staging database.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.resolve_customer_session(p_token_digest text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
  SELECT u.id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'customer'
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_snapshot(p_token_digest text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_cart jsonb;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'productId', c.product_id, 'quantity', c.quantity,
    'product', jsonb_build_object('id', p.id, 'name', p.name, 'category', p.category,
      'imageUrl', p.image_url, 'weightGrams', p.weight_grams, 'karat', p.karat,
      'priceToman', p.price_toman, 'isActive', p.is_active)
  ) ORDER BY c.created_at), '[]'::jsonb)
  INTO v_cart
  FROM public.customer_cart_items c
  JOIN public.products p ON p.id = c.product_id
  WHERE c.user_id = v_user;
  RETURN v_cart;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_set(
  p_token_digest text, p_product_id uuid, p_quantity integer
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_product public.products%ROWTYPE;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 99 THEN
    RAISE EXCEPTION 'invalid_cart_quantity' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_product FROM public.products
  WHERE id = p_product_id AND is_active = true FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'P0002'; END IF;
  INSERT INTO public.customer_cart_items(user_id, product_id, quantity)
  VALUES(v_user, p_product_id, p_quantity)
  ON CONFLICT(user_id, product_id) DO UPDATE SET quantity = EXCLUDED.quantity, updated_at = now();
  RETURN mahgold_private.customer_cart_snapshot(p_token_digest);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_cart_remove(
  p_token_digest text, p_product_id uuid
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));
  DELETE FROM public.customer_cart_items WHERE user_id = v_user AND product_id = p_product_id;
  RETURN mahgold_private.customer_cart_snapshot(p_token_digest);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.customer_orders_snapshot(p_token_digest text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_user uuid; v_orders jsonb;
BEGIN
  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000'; END IF;
  SELECT COALESCE(jsonb_agg(order_doc ORDER BY created_at DESC), '[]'::jsonb)
  INTO v_orders
  FROM (
    SELECT o.created_at,
      jsonb_build_object(
        'id', o.id, 'orderNumber', o.order_number, 'status', o.status,
        'customerName', o.customer_name, 'customerPhone', o.customer_phone,
        'shippingAddress', o.shipping_address, 'customerNote', o.customer_note,
        'currency', o.currency, 'subtotalToman', o.subtotal_toman,
        'shippingToman', o.shipping_toman, 'totalToman', o.total_toman,
        'createdAt', o.created_at, 'updatedAt', o.updated_at,
        'items', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'productName', i.product_name, 'category', i.category,
          'weightGrams', i.weight_grams, 'karat', i.karat,
          'quantity', i.quantity, 'unitPriceToman', i.unit_price_toman,
          'lineTotalToman', i.line_total_toman
        ) ORDER BY i.created_at) FROM public.order_items i WHERE i.order_id = o.id), '[]'::jsonb),
        'statusHistory', COALESCE((SELECT jsonb_agg(jsonb_build_object(
          'status', e.status, 'note', e.note, 'createdAt', e.created_at
        ) ORDER BY e.created_at) FROM public.order_status_events e WHERE e.order_id = o.id), '[]'::jsonb)
      ) AS order_doc
    FROM public.orders o
    WHERE o.customer_id = v_user AND o.guest_scope_id IS NULL
      AND o.archived_at IS NULL AND o.deleted_at IS NULL
  ) owned;
  RETURN v_orders;
END;
$$;

ALTER FUNCTION mahgold_private.resolve_customer_session(text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_snapshot(text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_cart_remove(text,uuid) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.customer_orders_snapshot(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON FUNCTION mahgold_private.resolve_customer_session(text) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_snapshot(text) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_cart_remove(text,uuid) FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.customer_orders_snapshot(text) FROM PUBLIC, mahgoldi_mahgold_api;

GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_snapshot(text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_set(text,uuid,integer) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_cart_remove(text,uuid) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_orders_snapshot(text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 005_customer_checkout_pg13_DRAFT =====
-- Stage 34: authenticated customer checkout, manual-price only until source parity is proven.
-- Atomic order + item snapshots + inventory decrement/reservation + idempotency response.
-- Apply only after migrations 001-004 on disposable PostgreSQL 13 CI.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.customer_checkout(
  p_token_digest text,
  p_idempotency_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_customer_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_user uuid;
  v_existing public.orders%ROWTYPE;
  v_fingerprint text;
  v_name text;
  v_phone text;
  v_address text;
  v_note text;
  v_order_id uuid;
  v_order_number bigint;
  v_subtotal bigint := 0;
  v_line bigint;
  v_product record;
  v_response jsonb;
  v_item_count integer := 0;
BEGIN
  IF p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'idempotency_key_required' USING ERRCODE = '22023';
  END IF;

  v_user := mahgold_private.resolve_customer_session(p_token_digest);
  IF v_user IS NULL THEN
    RAISE EXCEPTION 'customer_session_required' USING ERRCODE = '28000';
  END IF;

  -- All cart writers and checkout take this per-customer lock first.
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-cart:' || v_user::text, 0));

  v_name := btrim(COALESCE(p_customer_name, ''));
  v_phone := btrim(COALESCE(p_customer_phone, ''));
  v_address := btrim(COALESCE(p_shipping_address, ''));
  v_note := btrim(COALESCE(p_customer_note, ''));

  IF length(v_name) < 2 OR length(v_name) > 120
     OR v_phone !~ '^\+[1-9][0-9]{7,14}$'
     OR length(v_address) < 8 OR length(v_address) > 1000
     OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_checkout_contact' USING ERRCODE = '22023';
  END IF;

  -- Serialize same-key requests before looking up or claiming the globally unique key.
  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0));

  v_fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'customer_name', v_name,
    'customer_phone', v_phone,
    'shipping_address', v_address,
    'customer_note', v_note,
    'shipping_toman', 0,
    'contract_version', 1
  )::text, 'UTF8')), 'hex');

  SELECT * INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.customer_id IS DISTINCT FROM v_user
       OR v_existing.idempotency_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_existing.idempotency_response || jsonb_build_object('replayed', true);
  END IF;

  -- Cart mutations use the same per-customer advisory lock. Lock products first
  -- in canonical UUID order (matching customer_cart_set), then lock cart rows.
  PERFORM 1
  FROM public.customer_cart_items c
  JOIN public.products p ON p.id = c.product_id
  WHERE c.user_id = v_user
  ORDER BY p.id
  FOR UPDATE OF p;

  PERFORM 1 FROM public.customer_cart_items c
  WHERE c.user_id = v_user
  ORDER BY c.product_id
  FOR UPDATE;

  IF NOT EXISTS (SELECT 1 FROM public.customer_cart_items WHERE user_id = v_user) THEN
    RAISE EXCEPTION 'cart_empty' USING ERRCODE = 'P0002';
  END IF;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, p.is_active, c.quantity
    FROM public.customer_cart_items c
    JOIN public.products p ON p.id = c.product_id
    WHERE c.user_id = v_user
    ORDER BY p.id
    FOR UPDATE OF p
  LOOP
    IF v_product.pricing_mode <> 'manual' THEN
      RAISE EXCEPTION 'auto_pricing_parity_unverified' USING ERRCODE = '0A000';
    END IF;
    IF v_product.stock < v_product.quantity THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;
    IF v_product.is_active IS FALSE OR v_product.price_toman <= 0 THEN
      RAISE EXCEPTION 'product_unavailable_or_unpriced' USING ERRCODE = 'P0002';
    END IF;
    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;
    IF v_line <= 0 OR v_line > 9223372036854775807::bigint
       OR v_subtotal > 9223372036854775807::bigint - v_line THEN
      RAISE EXCEPTION 'checkout_amount_overflow' USING ERRCODE = '22003';
    END IF;
    v_subtotal := v_subtotal + v_line;
    v_item_count := v_item_count + 1;
    IF v_item_count > 50 THEN
      RAISE EXCEPTION 'checkout_item_limit_exceeded' USING ERRCODE = '22023';
    END IF;
  END LOOP;

  IF v_item_count = 0 OR v_subtotal <= 0 THEN
    RAISE EXCEPTION 'cart_empty_or_invalid' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.orders(
    customer_id, customer_name, customer_phone, customer_email,
    shipping_address, customer_note, status, currency,
    subtotal_toman, shipping_toman, total_toman,
    idempotency_key, idempotency_fingerprint
  )
  SELECT v_user, v_name, v_phone, u.email, v_address, v_note, 'pending', 'تومان',
         v_subtotal, 0, v_subtotal, p_idempotency_key, v_fingerprint
  FROM public.app_users u WHERE u.id = v_user
  RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, c.quantity
    FROM public.customer_cart_items c
    JOIN public.products p ON p.id = c.product_id
    WHERE c.user_id = v_user
    ORDER BY p.id
  LOOP
    UPDATE public.products
      SET stock = stock - v_product.quantity
      WHERE id = v_product.id AND stock >= v_product.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;

    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;

    INSERT INTO public.order_items(
      order_id, product_id, product_name, category, weight_grams, karat,
      quantity, unit_price_toman, line_total_toman, pricing_mode,
      gold_rate_toman, gold_value_toman, labor_toman,
      seller_profit_toman, commission_toman, vat_toman, pricing_breakdown
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.category,
      v_product.weight_grams, v_product.karat, v_product.quantity,
      v_product.price_toman, v_line, 'manual',
      NULL, NULL, NULL, NULL, NULL, NULL,
      jsonb_build_object('pricing_mode','manual','source_price_toman',v_product.price_toman)
    );

    INSERT INTO public.inventory_reservations(
      order_id, product_id, quantity, status, expires_at
    ) VALUES (
      v_order_id, v_product.id, v_product.quantity, 'reserved', now() + interval '15 minutes'
    );
  END LOOP;

  DELETE FROM public.customer_cart_items WHERE user_id = v_user;

  v_response := jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'currency', 'تومان',
    'subtotal_toman', v_subtotal,
    'shipping_toman', 0,
    'total_toman', v_subtotal,
    'replayed', false
  );
  UPDATE public.orders SET idempotency_response = v_response WHERE id = v_order_id;
  RETURN v_response;
END;
$$;

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 006_guest_checkout_pg13_DRAFT =====
-- Stage 35: anonymous guest checkout bound to an active server-issued guest scope.
-- Raw guest tokens never enter PostgreSQL; only a 32-byte HMAC digest is accepted.
-- Manual-price products only until exact source pricing parity is approved.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.guest_checkout(
  p_token_digest bytea,
  p_idempotency_key uuid,
  p_customer_name text,
  p_customer_phone text,
  p_shipping_address text,
  p_customer_note text,
  p_items jsonb
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_scope uuid;
  v_existing public.orders%ROWTYPE;
  v_fingerprint text;
  v_name text;
  v_phone text;
  v_address text;
  v_note text;
  v_order_id uuid;
  v_order_number bigint;
  v_subtotal bigint := 0;
  v_line bigint;
  v_product record;
  v_response jsonb;
  v_item_count integer := 0;
  v_locked_count integer := 0;
  v_distinct_count integer := 0;
  v_valid_quantities boolean := false;
  v_canonical_items jsonb;
BEGIN
  IF p_idempotency_key IS NULL OR p_token_digest IS NULL
     OR octet_length(p_token_digest) <> 32 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_identity' USING ERRCODE = '22023';
  END IF;

  SELECT id INTO v_scope
  FROM mahgold_private.guest_scopes
  WHERE token_digest = p_token_digest
    AND key_version = 1
    AND revoked_at IS NULL
    AND expires_at > now()
  FOR SHARE;

  IF v_scope IS NULL THEN
    RAISE EXCEPTION 'guest_scope_required' USING ERRCODE = '28000';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-guest:' || v_scope::text, 0));

  v_name := btrim(COALESCE(p_customer_name, ''));
  v_phone := btrim(COALESCE(p_customer_phone, ''));
  v_address := btrim(COALESCE(p_shipping_address, ''));
  v_note := btrim(COALESCE(p_customer_note, ''));

  IF length(v_name) < 2 OR length(v_name) > 120
     OR v_phone !~ '^\+[1-9][0-9]{7,14}$'
     OR length(v_address) < 8 OR length(v_address) > 1000
     OR length(v_note) > 1000 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_contact' USING ERRCODE = '22023';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(p_items) < 1 OR jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM jsonb_array_elements(p_items) AS e(value)
    WHERE CASE
      WHEN jsonb_typeof(e.value) <> 'object' THEN true
      WHEN (SELECT count(*) FROM jsonb_object_keys(e.value)) <> 2 THEN true
      WHEN NOT (e.value ? 'productId') THEN true
      WHEN NOT (e.value ? 'quantity') THEN true
      ELSE false
    END
  ) THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  SELECT count(*)::integer,
         count(DISTINCT x."productId")::integer,
         COALESCE(bool_and(COALESCE(x.quantity = trunc(x.quantity)
                    AND x.quantity BETWEEN 1 AND 99, false)), false)
  INTO v_item_count, v_distinct_count, v_valid_quantities
  FROM jsonb_to_recordset(p_items) AS x("productId" uuid, quantity numeric);

  IF v_item_count < 1 OR v_item_count > 50
     OR v_distinct_count <> v_item_count
     OR NOT v_valid_quantities THEN
    RAISE EXCEPTION 'invalid_guest_checkout_items' USING ERRCODE = '22023';
  END IF;

  SELECT jsonb_agg(
    jsonb_build_object('productId', x."productId", 'quantity', x.quantity::integer)
    ORDER BY x."productId"
  )
  INTO v_canonical_items
  FROM jsonb_to_recordset(p_items) AS x("productId" uuid, quantity numeric);

  PERFORM pg_advisory_xact_lock(hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0));

  v_fingerprint := encode(sha256(convert_to(jsonb_build_object(
    'customer_name', v_name,
    'customer_phone', v_phone,
    'shipping_address', v_address,
    'customer_note', v_note,
    'shipping_toman', 0,
    'items', v_canonical_items,
    'contract_version', 1
  )::text, 'UTF8')), 'hex');

  SELECT * INTO v_existing
  FROM public.orders
  WHERE idempotency_key = p_idempotency_key
  FOR UPDATE;

  IF FOUND THEN
    IF v_existing.customer_id IS NOT NULL
       OR v_existing.guest_scope_id IS DISTINCT FROM v_scope
       OR v_existing.idempotency_fingerprint IS DISTINCT FROM v_fingerprint THEN
      RAISE EXCEPTION 'idempotency_conflict' USING ERRCODE = 'P0001';
    END IF;
    RETURN v_existing.idempotency_response || jsonb_build_object('replayed', true);
  END IF;

  -- Product locks are always acquired in canonical UUID order before any stock write.
  PERFORM 1
  FROM public.products p
  JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
    ON x."productId" = p.id
  ORDER BY p.id
  FOR UPDATE OF p;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, p.is_active, x.quantity
    FROM public.products p
    JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
      ON x."productId" = p.id
    ORDER BY p.id
  LOOP
    IF v_product.pricing_mode <> 'manual' THEN
      RAISE EXCEPTION 'auto_pricing_parity_unverified' USING ERRCODE = '0A000';
    END IF;
    IF v_product.is_active IS FALSE OR v_product.price_toman <= 0 THEN
      RAISE EXCEPTION 'product_unavailable_or_unpriced' USING ERRCODE = 'P0002';
    END IF;
    IF v_product.stock < v_product.quantity THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;

    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;
    IF v_line <= 0 OR v_subtotal > 9223372036854775807::bigint - v_line THEN
      RAISE EXCEPTION 'checkout_amount_overflow' USING ERRCODE = '22003';
    END IF;
    v_subtotal := v_subtotal + v_line;
    v_locked_count := v_locked_count + 1;
  END LOOP;

  IF v_locked_count <> v_item_count THEN
    RAISE EXCEPTION 'product_unavailable' USING ERRCODE = 'P0002';
  END IF;

  INSERT INTO public.orders(
    customer_id, guest_scope_id, customer_name, customer_phone, customer_email,
    shipping_address, customer_note, status, currency,
    subtotal_toman, shipping_toman, total_toman,
    idempotency_key, idempotency_fingerprint
  ) VALUES (
    NULL, v_scope, v_name, v_phone, NULL,
    v_address, v_note, 'pending', 'تومان',
    v_subtotal, 0, v_subtotal,
    p_idempotency_key, v_fingerprint
  )
  RETURNING id, order_number INTO v_order_id, v_order_number;

  FOR v_product IN
    SELECT p.id, p.name, p.category, p.weight_grams, p.karat, p.price_toman,
           p.pricing_mode, p.stock, x.quantity
    FROM public.products p
    JOIN jsonb_to_recordset(v_canonical_items) AS x("productId" uuid, quantity integer)
      ON x."productId" = p.id
    ORDER BY p.id
  LOOP
    UPDATE public.products
      SET stock = stock - v_product.quantity
      WHERE id = v_product.id AND stock >= v_product.quantity;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'insufficient_stock' USING ERRCODE = 'P0003';
    END IF;

    v_line := v_product.price_toman::bigint * v_product.quantity::bigint;

    INSERT INTO public.order_items(
      order_id, product_id, product_name, category, weight_grams, karat,
      quantity, unit_price_toman, line_total_toman, pricing_mode,
      gold_rate_toman, gold_value_toman, labor_toman,
      seller_profit_toman, commission_toman, vat_toman, pricing_breakdown
    ) VALUES (
      v_order_id, v_product.id, v_product.name, v_product.category,
      v_product.weight_grams, v_product.karat, v_product.quantity,
      v_product.price_toman, v_line, 'manual',
      NULL, NULL, NULL, NULL, NULL, NULL,
      jsonb_build_object('pricing_mode','manual','source_price_toman',v_product.price_toman)
    );

    INSERT INTO public.inventory_reservations(
      order_id, product_id, quantity, status, expires_at
    ) VALUES (
      v_order_id, v_product.id, v_product.quantity, 'reserved', now() + interval '15 minutes'
    );
  END LOOP;

  v_response := jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'status', 'pending',
    'currency', 'تومان',
    'subtotal_toman', v_subtotal,
    'shipping_toman', 0,
    'total_toman', v_subtotal,
    'replayed', false
  );
  UPDATE public.orders SET idempotency_response = v_response WHERE id = v_order_id;
  RETURN v_response;
END;
$$;

ALTER FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.guest_checkout(bytea,uuid,text,text,text,text,jsonb) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 007_admin_order_status_pg13_DRAFT =====
-- Stage 36: atomic administrator order status change with one-use MFA step-up.
-- Session, administrator allow-list, scoped proof consumption, order update and status event
-- are validated/committed inside one SECURITY DEFINER function.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_update_order_status(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_new_status text,
  p_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_order public.orders%ROWTYPE;
  v_note text;
  v_event_id uuid;
  v_proof_id uuid;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND archived_at IS NULL
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_new_status NOT IN (
    'awaiting_payment','cancelled','payment_failed','processing','shipped','completed'
  ) THEN
    RAISE EXCEPTION 'invalid_order_status' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (v_order.status = 'pending' AND p_new_status IN ('awaiting_payment','cancelled','payment_failed'))
    OR
    (v_order.status = 'awaiting_payment' AND p_new_status IN ('cancelled','payment_failed'))
    OR
    (v_order.status = 'paid' AND p_new_status = 'processing')
    OR
    (v_order.status = 'processing' AND p_new_status = 'shipped')
    OR
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
  END IF;

  -- Consume the scoped, unexpired MFA proof only after validating order existence
  -- and transition; consumption and status mutation share this SQL transaction.
  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'orders.status'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.orders
  SET status = p_new_status
  WHERE id = p_order_id;

  SELECT id INTO v_event_id
  FROM public.order_status_events
  WHERE order_id = p_order_id AND status = p_new_status
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF v_event_id IS NOT NULL AND v_note <> '' THEN
    UPDATE public.order_status_events SET note = v_note WHERE id = v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_new_status,
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 008_reservation_expiry_worker_pg13_DRAFT =====
-- Stage 37: bounded, concurrency-safe release of expired inventory reservations.
-- Staging draft only. Runs only when explicitly invoked by the one-shot worker.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.release_expired_reservations(
  p_batch_size integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_order record;
  v_product record;
  v_reservation record;
  v_processed integer := 0;
  v_released integer := 0;
  v_restored bigint := 0;
  v_order_released integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500 THEN
    RAISE EXCEPTION 'invalid_reservation_batch_size' USING ERRCODE = '22023';
  END IF;

  -- Lock orders first. This is the shared serialization point with administrator
  -- status changes; SKIP LOCKED lets parallel worker invocations split the queue.
  FOR v_order IN
    SELECT o.id, o.status
    FROM public.orders o
    WHERE o.status IN ('pending', 'awaiting_payment', 'cancelled')
      AND EXISTS (
        SELECT 1
        FROM public.inventory_reservations r
        WHERE r.order_id = o.id
          AND r.status = 'reserved'
          AND (r.expires_at <= now() OR o.status = 'cancelled')
      )
    ORDER BY o.created_at, o.id
    LIMIT p_batch_size
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    -- Lock all affected products in canonical UUID order before changing any
    -- reservation. Checkout locks products before it creates reservations.
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = v_order.id
        AND r.status = 'reserved'
        AND (r.expires_at <= now() OR v_order.status = 'cancelled')
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    v_order_released := 0;

    -- The order lock + product locks serialize all release paths. Conditional
    -- UPDATE is the final idempotency guard; stock restoration is in this txn.
    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'expired'
      WHERE order_id = v_order.id
        AND status = 'reserved'
        AND (expires_at <= now() OR v_order.status = 'cancelled')
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_order_released := v_order_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;

    IF v_order_released > 0 THEN
      v_released := v_released + v_order_released;
      IF v_order.status IN ('pending', 'awaiting_payment') THEN
        UPDATE public.orders
        SET status = 'cancelled'
        WHERE id = v_order.id;
      END IF;
    END IF;
    v_processed := v_processed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'processed_orders', v_processed,
    'released_reservations', v_released,
    'restored_units', v_restored
  );
END;
$$;

ALTER FUNCTION mahgold_private.release_expired_reservations(integer) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.release_expired_reservations(integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.release_expired_reservations(integer) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 009_admin_reservation_release_pg13_DRAFT =====
-- Stage 38: release reserved inventory atomically when an administrator
-- cancels an order or marks payment as failed. Also reconcile older terminal rows.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_update_order_status(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_new_status text,
  p_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_order public.orders%ROWTYPE;
  v_note text;
  v_event_id uuid;
  v_proof_id uuid;
  v_product record;
  v_reservation record;
  v_released integer := 0;
  v_restored bigint := 0;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  -- Shared serialization point with the expiry worker.
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND archived_at IS NULL
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_new_status NOT IN (
    'awaiting_payment','cancelled','payment_failed','processing','shipped','completed'
  ) THEN
    RAISE EXCEPTION 'invalid_order_status' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (v_order.status = 'pending' AND p_new_status IN ('awaiting_payment','cancelled','payment_failed'))
    OR
    (v_order.status = 'awaiting_payment' AND p_new_status IN ('cancelled','payment_failed'))
    OR
    (v_order.status = 'paid' AND p_new_status = 'processing')
    OR
    (v_order.status = 'processing' AND p_new_status = 'shipped')
    OR
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'orders.status'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  -- Cancellation and payment failure are terminal for inventory reservation
  -- purposes. Lock every affected product in canonical UUID order, matching
  -- the expiry worker's order -> product -> reservation lock sequence.
  IF p_new_status IN ('cancelled', 'payment_failed') THEN
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = p_order_id
        AND r.status = 'reserved'
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'expired'
      WHERE order_id = p_order_id
        AND status = 'reserved'
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_released := v_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET status = p_new_status
  WHERE id = p_order_id;

  SELECT id INTO v_event_id
  FROM public.order_status_events
  WHERE order_id = p_order_id AND status = p_new_status
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF v_event_id IS NOT NULL AND v_note <> '' THEN
    UPDATE public.order_status_events SET note = v_note WHERE id = v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_new_status,
    'released_reservations', v_released,
    'restored_units', v_restored,
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

-- Reconcile terminal orders created before this migration. The worker remains
-- idempotent and uses the same order -> product -> reservation lock sequence.
CREATE OR REPLACE FUNCTION mahgold_private.release_expired_reservations(
  p_batch_size integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_order record;
  v_product record;
  v_reservation record;
  v_processed integer := 0;
  v_released integer := 0;
  v_restored bigint := 0;
  v_order_released integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500 THEN
    RAISE EXCEPTION 'invalid_reservation_batch_size' USING ERRCODE = '22023';
  END IF;

  FOR v_order IN
    SELECT o.id, o.status
    FROM public.orders o
    WHERE o.status IN ('pending', 'awaiting_payment', 'cancelled', 'payment_failed')
      AND EXISTS (
        SELECT 1
        FROM public.inventory_reservations r
        WHERE r.order_id = o.id
          AND r.status = 'reserved'
          AND (r.expires_at <= now() OR o.status IN ('cancelled', 'payment_failed'))
      )
    ORDER BY o.created_at, o.id
    LIMIT p_batch_size
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = v_order.id
        AND r.status = 'reserved'
        AND (r.expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    v_order_released := 0;
    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'expired'
      WHERE order_id = v_order.id
        AND status = 'reserved'
        AND (expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_order_released := v_order_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;

    IF v_order_released > 0 THEN
      v_released := v_released + v_order_released;
      IF v_order.status IN ('pending', 'awaiting_payment') THEN
        UPDATE public.orders SET status = 'cancelled' WHERE id = v_order.id;
      END IF;
    END IF;
    v_processed := v_processed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'processed_orders', v_processed,
    'released_reservations', v_released,
    'restored_units', v_restored
  );
END;
$$;

ALTER FUNCTION mahgold_private.release_expired_reservations(integer) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.release_expired_reservations(integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.release_expired_reservations(integer) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 010_reservation_terminal_semantics_pg13_DRAFT =====
-- Stage 39: distinguish time-expired reservations from explicitly released ones.
-- Re-runnable staging migration. No production execution.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.admin_update_order_status(
  p_session_digest text,
  p_step_up_digest text,
  p_order_id uuid,
  p_new_status text,
  p_note text DEFAULT ''
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_order public.orders%ROWTYPE;
  v_note text;
  v_event_id uuid;
  v_proof_id uuid;
  v_product record;
  v_reservation record;
  v_released integer := 0;
  v_restored bigint := 0;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_order_id IS NULL THEN
    RAISE EXCEPTION 'invalid_admin_order_status_request' USING ERRCODE = '22023';
  END IF;

  v_note := btrim(COALESCE(p_note, ''));
  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'invalid_admin_order_status_note' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  -- Shared serialization point with the expiry worker.
  SELECT * INTO v_order
  FROM public.orders
  WHERE id = p_order_id
    AND archived_at IS NULL
    AND deleted_at IS NULL
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'order_not_found' USING ERRCODE = 'P0002';
  END IF;

  IF p_new_status NOT IN (
    'awaiting_payment','cancelled','payment_failed','processing','shipped','completed'
  ) THEN
    RAISE EXCEPTION 'invalid_order_status' USING ERRCODE = '22023';
  END IF;

  IF NOT (
    (v_order.status = 'pending' AND p_new_status IN ('awaiting_payment','cancelled','payment_failed'))
    OR
    (v_order.status = 'awaiting_payment' AND p_new_status IN ('cancelled','payment_failed'))
    OR
    (v_order.status = 'paid' AND p_new_status = 'processing')
    OR
    (v_order.status = 'processing' AND p_new_status = 'shipped')
    OR
    (v_order.status = 'shipped' AND p_new_status = 'completed')
  ) THEN
    RAISE EXCEPTION 'invalid_order_status_transition' USING ERRCODE = '23514';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'orders.status'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  -- Cancellation and payment failure are terminal for inventory reservation
  -- purposes. Lock every affected product in canonical UUID order, matching
  -- the expiry worker's order -> product -> reservation lock sequence.
  IF p_new_status IN ('cancelled', 'payment_failed') THEN
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = p_order_id
        AND r.status = 'reserved'
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = 'released'
      WHERE order_id = p_order_id
        AND status = 'reserved'
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_released := v_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;
  END IF;

  UPDATE public.orders
  SET status = p_new_status
  WHERE id = p_order_id;

  SELECT id INTO v_event_id
  FROM public.order_status_events
  WHERE order_id = p_order_id AND status = p_new_status
  ORDER BY created_at DESC, id DESC
  LIMIT 1;

  IF v_event_id IS NOT NULL AND v_note <> '' THEN
    UPDATE public.order_status_events SET note = v_note WHERE id = v_event_id;
  END IF;

  RETURN jsonb_build_object(
    'order_id', p_order_id,
    'order_number', v_order.order_number,
    'previous_status', v_order.status,
    'status', p_new_status,
    'released_reservations', v_released,
    'restored_units', v_restored,
    'updated_at', now(),
    'status_event_id', v_event_id
  );
END;
$$;

ALTER FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_update_order_status(text,text,uuid,text,text) TO mahgoldi_mahgold_api;

-- Reconcile terminal orders created before this migration. The worker remains
-- idempotent and uses the same order -> product -> reservation lock sequence.
CREATE OR REPLACE FUNCTION mahgold_private.release_expired_reservations(
  p_batch_size integer DEFAULT 50
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_order record;
  v_product record;
  v_reservation record;
  v_processed integer := 0;
  v_released integer := 0;
  v_restored bigint := 0;
  v_order_released integer;
BEGIN
  IF p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500 THEN
    RAISE EXCEPTION 'invalid_reservation_batch_size' USING ERRCODE = '22023';
  END IF;

  FOR v_order IN
    SELECT o.id, o.status
    FROM public.orders o
    WHERE o.status IN ('pending', 'awaiting_payment', 'cancelled', 'payment_failed')
      AND EXISTS (
        SELECT 1
        FROM public.inventory_reservations r
        WHERE r.order_id = o.id
          AND r.status = 'reserved'
          AND (r.expires_at <= now() OR o.status IN ('cancelled', 'payment_failed'))
      )
    ORDER BY o.created_at, o.id
    LIMIT p_batch_size
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    FOR v_product IN
      SELECT p.id
      FROM public.products p
      JOIN public.inventory_reservations r ON r.product_id = p.id
      WHERE r.order_id = v_order.id
        AND r.status = 'reserved'
        AND (r.expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      ORDER BY p.id
      FOR UPDATE OF p
    LOOP
      NULL;
    END LOOP;

    v_order_released := 0;
    FOR v_reservation IN
      UPDATE public.inventory_reservations
      SET status = CASE WHEN expires_at <= now() THEN 'expired' ELSE 'released' END
      WHERE order_id = v_order.id
        AND status = 'reserved'
        AND (expires_at <= now() OR v_order.status IN ('cancelled', 'payment_failed'))
      RETURNING product_id, quantity
    LOOP
      UPDATE public.products
      SET stock = stock + v_reservation.quantity
      WHERE id = v_reservation.product_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'reservation_product_missing' USING ERRCODE = '23503';
      END IF;
      v_order_released := v_order_released + 1;
      v_restored := v_restored + v_reservation.quantity;
    END LOOP;

    IF v_order_released > 0 THEN
      v_released := v_released + v_order_released;
      IF v_order.status IN ('pending', 'awaiting_payment') THEN
        UPDATE public.orders SET status = 'cancelled' WHERE id = v_order.id;
      END IF;
    END IF;
    v_processed := v_processed + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'processed_orders', v_processed,
    'released_reservations', v_released,
    'restored_units', v_restored
  );
END;
$$;

ALTER FUNCTION mahgold_private.release_expired_reservations(integer) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.release_expired_reservations(integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.release_expired_reservations(integer) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 011_inventory_reconciliation_pg13_DRAFT =====
-- Stage 40: inventory reconciliation report and MFA-gated safe repair.
-- PostgreSQL 13 compatible. Apply only in the isolated staging pipeline.
-- Stock is decremented when a reservation is created. Therefore products.stock is
-- AVAILABLE stock, not physical/on-hand stock; reservation sums must never be
-- blindly added to stock or compared as if they were a complete stock ledger.
BEGIN;

CREATE OR REPLACE VIEW mahgold_private.inventory_reconciliation_report AS
SELECT
  r.id AS reservation_id,
  r.order_id,
  r.product_id,
  o.status AS order_status,
  r.status AS reservation_status,
  r.quantity,
  r.expires_at,
  CASE
    WHEN o.id IS NULL THEN 'orphan_order'
    WHEN p.id IS NULL THEN 'orphan_product'
    WHEN r.status = 'reserved'
      AND o.status IN ('cancelled','payment_failed') THEN 'reserved_on_terminal_order'
    WHEN r.status = 'reserved'
      AND o.status IN ('paid','processing','shipped','completed') THEN 'reserved_on_finalized_order'
    WHEN r.status = 'reserved'
      AND r.expires_at <= now()
      AND o.status IN ('pending','awaiting_payment') THEN 'overdue_reservation'
    WHEN r.status = 'expired'
      AND o.status IN ('pending','awaiting_payment') THEN 'expired_order_not_cancelled'
    WHEN r.status = 'consumed'
      AND o.status NOT IN ('paid','processing','shipped','completed') THEN 'consumed_on_nonfinal_order'
    ELSE NULL
  END AS issue_code,
  CASE
    WHEN o.id IS NULL OR p.id IS NULL THEN 'manual_review'
    WHEN r.status = 'reserved'
      AND o.status IN ('cancelled','payment_failed') THEN 'safe_release'
    WHEN r.status = 'reserved'
      AND o.status IN ('pending','awaiting_payment')
      AND r.expires_at <= now() THEN 'safe_expiry_release'
    WHEN r.status = 'expired'
      AND o.status IN ('pending','awaiting_payment') THEN 'manual_review'
    ELSE 'manual_review'
  END AS recommended_action
FROM public.inventory_reservations r
LEFT JOIN public.orders o ON o.id = r.order_id
LEFT JOIN public.products p ON p.id = r.product_id
WHERE
  o.id IS NULL
  OR p.id IS NULL
  OR (r.status = 'reserved' AND o.status IN ('cancelled','payment_failed','paid','processing','shipped','completed'))
  OR (r.status = 'reserved' AND r.expires_at <= now() AND o.status IN ('pending','awaiting_payment'))
  OR (r.status = 'expired' AND o.status IN ('pending','awaiting_payment'))
  OR (r.status = 'consumed' AND o.status NOT IN ('paid','processing','shipped','completed'));

CREATE TABLE IF NOT EXISTS mahgold_private.inventory_reconciliation_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  applied boolean NOT NULL,
  batch_size integer NOT NULL CHECK (batch_size BETWEEN 1 AND 500),
  issue_count_before integer NOT NULL CHECK (issue_count_before >= 0),
  worker_result jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION mahgold_private.admin_reconcile_inventory(
  p_session_digest text,
  p_step_up_digest text DEFAULT NULL,
  p_apply boolean DEFAULT false,
  p_batch_size integer DEFAULT 100
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof_id uuid;
  v_issue_count integer;
  v_worker_result jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_batch_size IS NULL OR p_batch_size < 1 OR p_batch_size > 500
     OR p_apply IS NULL THEN
    RAISE EXCEPTION 'invalid_inventory_reconciliation_request' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.is_active = true
    AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT count(*)::integer INTO v_issue_count
  FROM mahgold_private.inventory_reconciliation_report;

  IF NOT p_apply THEN
    RETURN jsonb_build_object(
      'applied', false,
      'issue_count', v_issue_count,
      'report_view', 'mahgold_private.inventory_reconciliation_report',
      'repair_policy', 'only expired pending/awaiting and cancelled/payment_failed reservations are auto-released; all other anomalies require manual review'
    );
  END IF;

  IF p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$' THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'inventory.reconcile'
    AND consumed_at IS NULL
    AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  -- Existing worker takes order -> product (UUID order) -> reservation locks,
  -- and updates stock only when a reserved row makes its one-way terminal transition.
  v_worker_result := mahgold_private.release_expired_reservations(p_batch_size);

  INSERT INTO mahgold_private.inventory_reconciliation_audit(
    admin_user_id, applied, batch_size, issue_count_before, worker_result
  ) VALUES (v_admin, true, p_batch_size, v_issue_count, v_worker_result);

  RETURN jsonb_build_object(
    'applied', true,
    'issue_count_before', v_issue_count,
    'worker_result', v_worker_result,
    'remaining_issue_count', (SELECT count(*)::integer FROM mahgold_private.inventory_reconciliation_report)
  );
END;
$$;

ALTER VIEW mahgold_private.inventory_reconciliation_report OWNER TO mahgoldi_mahgold_stage;
ALTER TABLE mahgold_private.inventory_reconciliation_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.inventory_reconciliation_report FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON TABLE mahgold_private.inventory_reconciliation_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_reconcile_inventory(text,text,boolean,integer) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 012_admin_product_mutations_pg13_DRAFT =====
-- Stage 41: MFA-gated administrator product create/update.
-- PostgreSQL 13 compatible; apply only in the isolated CI/staging database.
-- Auto-pricing is intentionally rejected until source numeric/rounding parity is certified.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.product_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS product_admin_audit_product_created_idx
  ON mahgold_private.product_admin_audit(product_id, created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_product(
  p_session_digest text,
  p_step_up_digest text,
  p_product_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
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
  v_stock integer;
  v_is_active boolean;
  v_tag text;
  v_attributes jsonb;
  v_allowed text[] := ARRAY[
    'name','category','description','image_url','weight_grams','karat',
    'price_toman','stock','is_active','pricing_mode','tag','attributes'
  ];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY[
       'name','category','description','weight_grams','karat',
       'price_toman','stock','is_active','pricing_mode'
     ]) THEN
    RAISE EXCEPTION 'invalid_product_request' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key)
    WHERE NOT (k.key = ANY(v_allowed))
  ) THEN
    RAISE EXCEPTION 'unknown_product_field' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'name') <> 'string'
     OR length(btrim(p_payload->>'name')) NOT BETWEEN 1 AND 180
     OR jsonb_typeof(p_payload->'category') <> 'string'
     OR (p_payload->>'category') NOT IN (
       'طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره',
       'آویز و پلاک','زنجیر','پابند','سرویس طلا','نیم ست','سایر زیورآلات'
     )
     OR jsonb_typeof(p_payload->'description') <> 'string'
     OR length(p_payload->>'description') > 5000
     OR jsonb_typeof(p_payload->'pricing_mode') <> 'string'
     OR p_payload->>'pricing_mode' <> 'manual' THEN
    RAISE EXCEPTION 'invalid_product_fields_or_automatic_pricing_not_enabled'
      USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'weight_grams') <> 'number'
     OR (p_payload->>'weight_grams') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,3})?$'
     OR (p_payload->>'weight_grams')::numeric < 0
     OR (p_payload->>'weight_grams')::numeric > 999999999 THEN
    RAISE EXCEPTION 'invalid_product_weight' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'karat') <> 'number'
     OR (p_payload->>'karat') !~ '^(0|[1-9][0-9]*)([.][0-9]{1,2})?$'
     OR (p_payload->>'karat')::numeric <= 0
     OR (p_payload->>'karat')::numeric > 24 THEN
    RAISE EXCEPTION 'invalid_product_karat' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'price_toman') <> 'number'
     OR (p_payload->>'price_toman') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'price_toman')::numeric > 9223372036854775807 THEN
    RAISE EXCEPTION 'invalid_product_price' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'stock') <> 'number'
     OR (p_payload->>'stock') !~ '^(0|[1-9][0-9]*)$'
     OR (p_payload->>'stock')::numeric > 2147483647 THEN
    RAISE EXCEPTION 'invalid_product_stock' USING ERRCODE = '22023';
  END IF;

  IF jsonb_typeof(p_payload->'is_active') <> 'boolean' THEN
    RAISE EXCEPTION 'invalid_product_active_flag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'image_url' AND p_payload->'image_url' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'image_url') <> 'string'
       OR length(p_payload->>'image_url') > 2048
       OR (p_payload->>'image_url') !~ '^https://[^[:space:]]+$|^/media/[A-Za-z0-9._/-]+$') THEN
    RAISE EXCEPTION 'invalid_product_image_url' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'tag' AND p_payload->'tag' <> 'null'::jsonb
     AND (jsonb_typeof(p_payload->'tag') <> 'string' OR length(p_payload->>'tag') > 100) THEN
    RAISE EXCEPTION 'invalid_product_tag' USING ERRCODE = '22023';
  END IF;

  IF p_payload ? 'attributes' AND (
    jsonb_typeof(p_payload->'attributes') IS DISTINCT FROM 'object'
    OR CASE WHEN jsonb_typeof(p_payload->'attributes') = 'object'
      THEN (SELECT count(*) FROM jsonb_object_keys(p_payload->'attributes')) > 64 ELSE false END
  ) THEN
    RAISE EXCEPTION 'invalid_product_attributes' USING ERRCODE = '22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE s.token_digest = p_session_digest
    AND s.revoked_at IS NULL AND s.expires_at > now()
    AND u.is_active = true AND u.role = 'admin'
  FOR SHARE OF s, u, a;

  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at = now()
  WHERE user_id = v_admin
    AND proof_digest = p_step_up_digest
    AND action_scope = 'product.catalog'
    AND consumed_at IS NULL AND revoked_at IS NULL
    AND expires_at > now()
  RETURNING id INTO v_proof_id;

  IF v_proof_id IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE = '42501';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_category := p_payload->>'category';
  v_description := p_payload->>'description';
  v_image_url := CASE WHEN p_payload->'image_url' IS NULL OR p_payload->'image_url' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'image_url' END;
  v_weight := (p_payload->>'weight_grams')::numeric;
  v_karat := (p_payload->>'karat')::numeric;
  v_price := (p_payload->>'price_toman')::bigint;
  v_stock := (p_payload->>'stock')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;
  v_tag := CASE WHEN p_payload->'tag' IS NULL OR p_payload->'tag' = 'null'::jsonb
    THEN NULL ELSE p_payload->>'tag' END;
  v_attributes := COALESCE(p_payload->'attributes', '{}'::jsonb);

  IF p_product_id IS NULL THEN
    INSERT INTO public.products(
      name, category, description, image_url, weight_grams, karat,
      price_toman, pricing_mode, stock, is_active, tag, attributes
    ) VALUES (
      v_name, v_category, v_description, v_image_url, v_weight, v_karat,
      v_price, 'manual', v_stock, v_is_active, v_tag, v_attributes
    ) RETURNING id INTO v_product_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(p) INTO v_before
    FROM public.products p
    WHERE p.id = p_product_id
    FOR UPDATE;
    IF v_before IS NULL THEN
      RAISE EXCEPTION 'product_not_found' USING ERRCODE = 'P0002';
    END IF;
    UPDATE public.products SET
      name = v_name, category = v_category, description = v_description,
      image_url = v_image_url, weight_grams = v_weight, karat = v_karat,
      price_toman = v_price, pricing_mode = 'manual', stock = v_stock,
      is_active = v_is_active, tag = v_tag, attributes = v_attributes
    WHERE id = p_product_id;
    v_product_id := p_product_id;
    v_action := 'updated';
  END IF;

  SELECT to_jsonb(p) INTO v_after FROM public.products p WHERE p.id = v_product_id;
  INSERT INTO mahgold_private.product_admin_audit(
    admin_user_id, product_id, action, before_data, after_data
  ) VALUES (v_admin, v_product_id, v_action, v_before, v_after);

  RETURN jsonb_build_object(
    'product_id', v_product_id,
    'action', v_action,
    'name', v_name,
    'category', v_category,
    'price_toman', v_price,
    'stock', v_stock,
    'is_active', v_is_active
  );
END;
$$;

ALTER TABLE mahgold_private.product_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.product_admin_audit FROM PUBLIC, mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_product(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 013_admin_category_mutations_pg13_DRAFT =====
-- Stage 42A: MFA-gated jewelry category administration (PostgreSQL 13).
-- Isolated staging/CI only. Categories are soft-deactivated, never hard-deleted.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.category_admin_audit (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  category_id uuid NOT NULL REFERENCES public.categories(id) ON DELETE RESTRICT,
  action text NOT NULL CHECK (action IN ('created','updated')),
  before_data jsonb,
  after_data jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS category_admin_audit_category_created_idx
  ON mahgold_private.category_admin_audit(category_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS categories_slug_uq
  ON public.categories(slug) WHERE slug IS NOT NULL;

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_category(
  p_session_digest text,
  p_step_up_digest text,
  p_category_id uuid,
  p_payload jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_admin uuid;
  v_proof uuid;
  v_before jsonb;
  v_after jsonb;
  v_id uuid;
  v_action text;
  v_name text;
  v_slug text;
  v_description text;
  v_icon text;
  v_sort_order integer;
  v_is_active boolean;
  v_allowed text[] := ARRAY['name','slug','description','icon','sort_order','is_active'];
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR NOT (p_payload ?& ARRAY['name','slug','description','icon','sort_order','is_active']) THEN
    RAISE EXCEPTION 'invalid_category_request' USING ERRCODE='22023';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(p_payload) AS k(key) WHERE NOT (k.key = ANY(v_allowed))) THEN
    RAISE EXCEPTION 'unknown_category_field' USING ERRCODE='22023';
  END IF;

  v_name := btrim(p_payload->>'name');
  v_slug := lower(btrim(p_payload->>'slug'));
  v_description := p_payload->>'description';
  v_icon := p_payload->>'icon';
  IF jsonb_typeof(p_payload->'name') IS DISTINCT FROM 'string'
     OR v_name NOT IN ('طلای زینتی','انگشتر','گردنبند','دستبند','النگو','گوشواره','آویز و پلاک','زنجیر','پابند','سرویس طلا','نیم ست','سایر زیورآلات')
     OR jsonb_typeof(p_payload->'slug') IS DISTINCT FROM 'string'
     OR v_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$' OR length(v_slug)>80
     OR jsonb_typeof(p_payload->'description') IS DISTINCT FROM 'string'
     OR length(v_description)>1000
     OR (p_payload->'icon' <> 'null'::jsonb AND jsonb_typeof(p_payload->'icon') IS DISTINCT FROM 'string')
     OR length(COALESCE(v_icon,''))>100
     OR jsonb_typeof(p_payload->'sort_order') IS DISTINCT FROM 'number'
     OR (p_payload->>'sort_order') !~ '^-?(0|[1-9][0-9]*)$'
     OR (p_payload->>'sort_order')::numeric NOT BETWEEN -100000 AND 100000
     OR jsonb_typeof(p_payload->'is_active') IS DISTINCT FROM 'boolean' THEN
    RAISE EXCEPTION 'invalid_category_fields' USING ERRCODE='22023';
  END IF;
  v_sort_order := (p_payload->>'sort_order')::integer;
  v_is_active := (p_payload->>'is_active')::boolean;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
    AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  UPDATE mahgold_private.admin_step_up
  SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='category.catalog' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  IF p_category_id IS NULL THEN
    INSERT INTO public.categories(name,slug,description,icon,sort_order,is_active)
    VALUES(v_name,v_slug,v_description,NULLIF(v_icon,''),v_sort_order,v_is_active)
    RETURNING id INTO v_id;
    v_action := 'created';
  ELSE
    SELECT to_jsonb(c) INTO v_before FROM public.categories c WHERE c.id=p_category_id FOR UPDATE;
    IF v_before IS NULL THEN RAISE EXCEPTION 'category_not_found' USING ERRCODE='P0002'; END IF;
    IF (v_before->>'name') IS DISTINCT FROM v_name AND EXISTS(
      SELECT 1 FROM public.products p WHERE p.category=v_before->>'name'
    ) THEN RAISE EXCEPTION 'category_in_use_name_is_immutable' USING ERRCODE='23514'; END IF;
    UPDATE public.categories SET name=v_name,slug=v_slug,description=v_description,
      icon=NULLIF(v_icon,''),sort_order=v_sort_order,is_active=v_is_active
    WHERE id=p_category_id;
    v_id:=p_category_id;
    v_action:='updated';
  END IF;

  SELECT to_jsonb(c) INTO v_after FROM public.categories c WHERE c.id=v_id;
  INSERT INTO mahgold_private.category_admin_audit(admin_user_id,category_id,action,before_data,after_data)
  VALUES(v_admin,v_id,v_action,v_before,v_after);
  RETURN jsonb_build_object('category_id',v_id,'action',v_action,'name',v_name,'slug',v_slug,'is_active',v_is_active);
EXCEPTION
  WHEN unique_violation THEN RAISE EXCEPTION 'category_name_or_slug_already_exists' USING ERRCODE='23505';
END;
$$;

ALTER TABLE mahgold_private.category_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.category_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_category(text,text,uuid,jsonb) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 014_talasanj_quote_persistence_pg13_DRAFT =====
-- Stage 43A: atomic Talasanj quote persistence and append-only history.
-- No product repricing is performed here. PostgreSQL 13 compatible; staging/CI only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.market_quote_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  quote_id bigint NOT NULL REFERENCES public.market_quotes(id) ON DELETE RESTRICT,
  symbol text NOT NULL,
  price_toman numeric(18,2) NOT NULL CHECK (price_toman > 0),
  source text NOT NULL CHECK (source = 'talasanj'),
  observed_at timestamptz NOT NULL,
  provider_updated_at timestamptz,
  received_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS market_quote_history_symbol_received_idx
  ON mahgold_private.market_quote_history(symbol, received_at DESC);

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
  v_history_id bigint;
BEGIN
  IF p_price_toman IS NULL OR p_price_toman <= 0
     OR p_price_toman <> round(p_price_toman,2)
     OR p_price_toman > 9999999999999999.99
     OR p_observed_at IS NULL
     OR p_observed_at < now() - interval '5 minutes'
     OR p_observed_at > now() + interval '1 minute'
     OR (p_provider_updated_at IS NOT NULL AND
       (p_provider_updated_at < now() - interval '5 minutes'
        OR p_provider_updated_at > now() + interval '1 minute')) THEN
    RAISE EXCEPTION 'invalid_or_stale_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO public.market_quotes(
    symbol,title,price_toman,source,observed_at,is_live,provider_updated_at
  ) VALUES(
    'gold_18k','طلای ۱۸ عیار، هر گرم',p_price_toman,'talasanj',p_observed_at,true,p_provider_updated_at
  )
  ON CONFLICT(symbol) DO UPDATE SET
    title=EXCLUDED.title,
    price_toman=EXCLUDED.price_toman,
    source=EXCLUDED.source,
    observed_at=EXCLUDED.observed_at,
    is_live=true,
    provider_updated_at=EXCLUDED.provider_updated_at
  WHERE EXCLUDED.observed_at >= public.market_quotes.observed_at
  RETURNING * INTO v_quote;

  IF v_quote.id IS NULL THEN
    RAISE EXCEPTION 'out_of_order_talasanj_quote' USING ERRCODE='22023';
  END IF;

  INSERT INTO mahgold_private.market_quote_history(
    quote_id,symbol,price_toman,source,observed_at,provider_updated_at
  ) VALUES(
    v_quote.id,v_quote.symbol,v_quote.price_toman,v_quote.source,
    v_quote.observed_at,v_quote.provider_updated_at
  ) RETURNING id INTO v_history_id;

  INSERT INTO public.store_settings(id,price_provider_status)
  VALUES(1,'connected')
  ON CONFLICT(id) DO UPDATE SET price_provider_status='connected',updated_at=now();

  RETURN jsonb_build_object(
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


-- ===== 015_admin_site_content_pg13_DRAFT =====
-- Stage 46A: bounded, MFA-gated site content JSON with append-only audit.
-- PostgreSQL 13 compatible; staging/CI only. Rich HTML is intentionally not accepted.
BEGIN;
CREATE TABLE IF NOT EXISTS mahgold_private.site_content_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  before_content jsonb,
  after_content jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS site_content_admin_audit_created_idx
  ON mahgold_private.site_content_admin_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_site_content(
  p_session_digest text, p_step_up_digest text, p_content jsonb
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_before jsonb; v_after jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_content IS NULL OR jsonb_typeof(p_content) IS DISTINCT FROM 'object'
     OR octet_length(p_content::text) > 262144
     OR p_content::text ~* '<[[:space:]]*/?[[:alpha:]][^>]*>'
     OR p_content::text ~* 'javascript[[:space:]]*:'
     OR p_content::text ~* 'data[[:space:]]*:[[:space:]]*text/html'
     OR p_content::text ~* 'on[a-z]+[[:space:]]*=' THEN
    RAISE EXCEPTION 'invalid_site_content' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='store_content.write' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT content INTO v_before FROM public.site_content WHERE id=1 FOR UPDATE;
  INSERT INTO public.site_content(id,content,updated_at,updated_by)
  VALUES(1,p_content,now(),v_admin)
  ON CONFLICT(id) DO UPDATE SET content=EXCLUDED.content,updated_at=now(),updated_by=v_admin
  RETURNING content INTO v_after;
  INSERT INTO mahgold_private.site_content_admin_audit(admin_user_id,before_content,after_content)
  VALUES(v_admin,v_before,v_after);
  RETURN jsonb_build_object('updated',true,'updated_at',now(),'content_bytes',octet_length(v_after::text));
END;
$$;
ALTER TABLE mahgold_private.site_content_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.site_content_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_site_content(text,text,jsonb) TO mahgoldi_mahgold_api;
COMMIT;


-- ===== 016_media_upload_audit_pg13_DRAFT =====
-- Stage 45C: private media upload audit and session-bound recording.
-- PostgreSQL 13 compatible; isolated CI/staging only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.media_upload_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  object_key text NOT NULL UNIQUE,
  mime_type text NOT NULL CHECK (mime_type IN ('image/jpeg','image/png','image/webp')),
  width integer NOT NULL CHECK (width BETWEEN 1 AND 6000),
  height integer NOT NULL CHECK (height BETWEEN 1 AND 6000),
  byte_size bigint NOT NULL CHECK (byte_size BETWEEN 1 AND 8388608),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (width::bigint * height::bigint <= 24000000),
  CHECK (
    (mime_type='image/jpeg' AND object_key ~ '^[0-9a-f-]{36}[.]jpg$') OR
    (mime_type='image/png' AND object_key ~ '^[0-9a-f-]{36}[.]png$') OR
    (mime_type='image/webp' AND object_key ~ '^[0-9a-f-]{36}[.]webp$')
  )
);
CREATE INDEX IF NOT EXISTS media_upload_audit_created_idx
  ON mahgold_private.media_upload_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.record_media_upload(
  p_session_digest text,
  p_object_key text,
  p_mime_type text,
  p_width integer,
  p_height integer,
  p_byte_size bigint
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_id bigint;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_object_key IS NULL OR p_mime_type IS NULL OR p_mime_type NOT IN ('image/jpeg','image/png','image/webp')
     OR p_width IS NULL OR p_width < 1 OR p_width > 6000
     OR p_height IS NULL OR p_height < 1 OR p_height > 6000
     OR p_width::bigint * p_height::bigint > 24000000
     OR p_byte_size IS NULL OR p_byte_size < 1 OR p_byte_size > 8388608
     OR NOT (
       (p_mime_type='image/jpeg' AND p_object_key ~ '^[0-9a-f-]{36}[.]jpg$') OR
       (p_mime_type='image/png' AND p_object_key ~ '^[0-9a-f-]{36}[.]png$') OR
       (p_mime_type='image/webp' AND p_object_key ~ '^[0-9a-f-]{36}[.]webp$')
     ) THEN
    RAISE EXCEPTION 'invalid_media_metadata' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  INSERT INTO mahgold_private.media_upload_audit(
    admin_user_id,object_key,mime_type,width,height,byte_size
  ) VALUES(v_admin,p_object_key,p_mime_type,p_width,p_height,p_byte_size)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id',v_id,'key',p_object_key,'mime_type',p_mime_type,
    'width',p_width,'height',p_height,'bytes',p_byte_size
  );
END;
$$;

ALTER TABLE mahgold_private.media_upload_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.media_upload_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.record_media_upload(text,text,text,integer,integer,bigint) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 017_admin_public_store_settings_pg13_DRAFT =====
-- Stage 46C: non-financial public store settings with scoped MFA and audit.
-- PostgreSQL 13 compatible; isolated CI/staging only.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.store_settings_admin_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  before_store_name text NOT NULL,
  after_store_name text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_settings_admin_audit_created_idx
  ON mahgold_private.store_settings_admin_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_save_public_store_name(
  p_session_digest text,
  p_step_up_digest text,
  p_store_name text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_before text; v_after text;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_store_name IS NULL OR length(btrim(p_store_name)) < 2
     OR length(p_store_name) > 120
     OR p_store_name ~ '[<>[:cntrl:]]'
     OR p_store_name ~* 'javascript[[:space:]]*:' THEN
    RAISE EXCEPTION 'invalid_public_store_settings' USING ERRCODE='22023';
  END IF;

  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN
    RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000';
  END IF;

  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='store_settings.public' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN
    RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501';
  END IF;

  SELECT store_name INTO v_before FROM public.store_settings WHERE id=1 FOR UPDATE;
  INSERT INTO public.store_settings(id,store_name)
  VALUES(1,p_store_name)
  ON CONFLICT(id) DO UPDATE SET store_name=EXCLUDED.store_name,updated_at=now()
  RETURNING store_name INTO v_after;

  INSERT INTO mahgold_private.store_settings_admin_audit(
    admin_user_id,before_store_name,after_store_name
  ) VALUES(v_admin,COALESCE(v_before,''),v_after);

  RETURN jsonb_build_object('updated',true,'store_name',v_after,'updated_at',now());
END;
$$;

ALTER TABLE mahgold_private.store_settings_admin_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.store_settings_admin_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_save_public_store_name(text,text,text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 018_public_media_read_pg13_DRAFT =====
-- Stage 45D: public read projection for audited media only.
-- PostgreSQL 13 compatible; isolated development/CI only.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.](jpg|png|webp)$' THEN
    RETURN NULL;
  END IF;

  SELECT jsonb_build_object(
    'key', object_key,
    'mime_type', mime_type,
    'width', width,
    'height', height,
    'bytes', byte_size
  )
  INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key = p_object_key;

  RETURN v_data;
END;
$$;

ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 019_media_admin_lifecycle_pg13_DRAFT =====
-- Stage 45F/45G: authenticated media inventory and reference-safe soft deletion.
-- PostgreSQL 13 compatible; staging/CI only.
BEGIN;

ALTER TABLE mahgold_private.media_upload_audit
  ADD COLUMN IF NOT EXISTS deleted_at timestamptz;

CREATE INDEX IF NOT EXISTS media_upload_audit_active_idx
  ON mahgold_private.media_upload_audit(id DESC)
  WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS mahgold_private.media_delete_audit (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  media_id bigint NOT NULL UNIQUE REFERENCES mahgold_private.media_upload_audit(id) ON DELETE RESTRICT,
  admin_user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE RESTRICT,
  object_key text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS media_delete_audit_created_idx
  ON mahgold_private.media_delete_audit(created_at DESC);

CREATE OR REPLACE FUNCTION mahgold_private.admin_list_media(
  p_session_digest text, p_limit integer DEFAULT 50, p_before_id bigint DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_data jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_limit IS NULL OR p_limit < 1 OR p_limit > 100
     OR (p_before_id IS NOT NULL AND p_before_id < 1) THEN
    RAISE EXCEPTION 'invalid_media_list_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin';
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  SELECT COALESCE(jsonb_agg(x.item ORDER BY x.id DESC),'[]'::jsonb) INTO v_data
  FROM (
    SELECT m.id, jsonb_build_object(
      'id',m.id,'key',m.object_key,'mime_type',m.mime_type,
      'width',m.width,'height',m.height,'bytes',m.byte_size,
      'created_at',m.created_at,'url','/media/'||m.object_key,
      'in_use',(
        EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0)
        OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(m.object_key in c.content::text)>0)
        OR EXISTS (SELECT 1 FROM public.categories c WHERE position(m.object_key in to_jsonb(c)::text)>0)
      )
    ) AS item
    FROM mahgold_private.media_upload_audit m
    WHERE m.deleted_at IS NULL AND (p_before_id IS NULL OR m.id<p_before_id)
    ORDER BY m.id DESC LIMIT p_limit
  ) x;
  RETURN v_data;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.admin_get_media(
  p_session_digest text, p_object_key text
) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_data jsonb;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin';
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  SELECT jsonb_build_object(
    'id',m.id,'key',m.object_key,'mime_type',m.mime_type,
    'width',m.width,'height',m.height,'bytes',m.byte_size,
    'created_at',m.created_at,'url','/media/'||m.object_key,
    'in_use',(
      EXISTS (SELECT 1 FROM public.products p WHERE position(m.object_key in to_jsonb(p)::text)>0)
      OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(m.object_key in c.content::text)>0)
        OR EXISTS (SELECT 1 FROM public.categories c WHERE position(m.object_key in to_jsonb(c)::text)>0)
    )
  ) INTO v_data
  FROM mahgold_private.media_upload_audit m
  WHERE m.object_key=p_object_key AND m.deleted_at IS NULL;
  RETURN v_data;
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.admin_delete_media(
  p_session_digest text, p_step_up_digest text, p_object_key text
) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_admin uuid; v_proof uuid; v_id bigint; v_in_use boolean;
BEGIN
  IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
     OR p_step_up_digest IS NULL OR p_step_up_digest !~ '^[a-f0-9]{64}$'
     OR p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RAISE EXCEPTION 'invalid_media_delete_request' USING ERRCODE='22023';
  END IF;
  SELECT u.id INTO v_admin
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id=s.user_id
  JOIN public.store_admins a ON a.user_id=u.id
  WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL
    AND s.expires_at>now() AND u.is_active AND u.role='admin'
  FOR SHARE OF s,u,a;
  IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;

  UPDATE mahgold_private.admin_step_up SET consumed_at=now()
  WHERE user_id=v_admin AND proof_digest=p_step_up_digest
    AND action_scope='media.delete' AND consumed_at IS NULL
    AND revoked_at IS NULL AND expires_at>now()
  RETURNING id INTO v_proof;
  IF v_proof IS NULL THEN RAISE EXCEPTION 'admin_step_up_required' USING ERRCODE='42501'; END IF;

  SELECT id INTO v_id FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL FOR UPDATE;
  IF v_id IS NULL THEN RAISE EXCEPTION 'media_not_found' USING ERRCODE='P0002'; END IF;

  SELECT (
    EXISTS (SELECT 1 FROM public.products p WHERE position(p_object_key in to_jsonb(p)::text)>0)
    OR EXISTS (SELECT 1 FROM public.site_content c WHERE position(p_object_key in c.content::text)>0)
    OR EXISTS (SELECT 1 FROM public.categories c WHERE position(p_object_key in to_jsonb(c)::text)>0)
  ) INTO v_in_use;
  IF v_in_use THEN RAISE EXCEPTION 'media_in_use' USING ERRCODE='23503'; END IF;

  UPDATE mahgold_private.media_upload_audit SET deleted_at=now() WHERE id=v_id;
  INSERT INTO mahgold_private.media_delete_audit(media_id,admin_user_id,object_key)
  VALUES(v_id,v_admin,p_object_key);
  RETURN jsonb_build_object('deleted',true,'key',p_object_key,'audit_id',v_id);
END;
$$;

CREATE OR REPLACE FUNCTION mahgold_private.get_public_media_metadata(p_object_key text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE v_data jsonb;
BEGIN
  IF p_object_key IS NULL OR p_object_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}[.]webp$' THEN
    RETURN NULL;
  END IF;
  SELECT jsonb_build_object(
    'key',object_key,'mime_type',mime_type,'width',width,
    'height',height,'bytes',byte_size
  ) INTO v_data
  FROM mahgold_private.media_upload_audit
  WHERE object_key=p_object_key AND deleted_at IS NULL;
  RETURN v_data;
END;
$$;

ALTER TABLE mahgold_private.media_delete_audit OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_list_media(text,integer,bigint) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_get_media(text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.admin_delete_media(text,text,text) OWNER TO mahgoldi_mahgold_stage;
ALTER FUNCTION mahgold_private.get_public_media_metadata(text) OWNER TO mahgoldi_mahgold_stage;

REVOKE ALL ON TABLE mahgold_private.media_delete_audit FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_get_media(text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.admin_delete_media(text,text,text) FROM PUBLIC,mahgoldi_mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.get_public_media_metadata(text) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_media(text,integer,bigint) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_get_media(text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_delete_media(text,text,text) TO mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.get_public_media_metadata(text) TO mahgoldi_mahgold_api;

COMMIT;


-- ===== 020_admin_order_list_pg13_DRAFT =====
-- Stage 47: least-privilege administrator order queue projection.
-- PostgreSQL 13 compatible; staging/CI only. Read-only and session revalidated in DB.
BEGIN;
CREATE OR REPLACE FUNCTION mahgold_private.admin_list_orders(
 p_session_digest text,p_limit integer DEFAULT 25,p_status text DEFAULT NULL,
 p_before_created_at timestamptz DEFAULT NULL,p_before_id uuid DEFAULT NULL
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path=pg_catalog,public,mahgold_private AS $$
DECLARE v_admin uuid; v_items jsonb; v_has_more boolean;
BEGIN
 IF p_session_digest IS NULL OR p_session_digest !~ '^[a-f0-9]{64}$'
 OR p_limit IS NULL OR p_limit<1 OR p_limit>100
 OR (p_status IS NOT NULL AND p_status NOT IN ('pending','awaiting_payment','paid','processing','shipped','completed','cancelled','payment_failed'))
 OR ((p_before_created_at IS NULL) <> (p_before_id IS NULL)) THEN
 RAISE EXCEPTION 'invalid_admin_order_list_request' USING ERRCODE='22023'; END IF;
 SELECT u.id INTO v_admin FROM mahgold_private.auth_sessions s
 JOIN public.app_users u ON u.id=s.user_id JOIN public.store_admins a ON a.user_id=u.id
 WHERE s.token_digest=p_session_digest AND s.revoked_at IS NULL AND s.expires_at>now()
 AND u.is_active=true AND u.role='admin';
 IF v_admin IS NULL THEN RAISE EXCEPTION 'admin_authentication_required' USING ERRCODE='28000'; END IF;
 WITH page AS (
  SELECT o.* FROM public.orders o WHERE o.archived_at IS NULL AND o.deleted_at IS NULL
  AND (p_status IS NULL OR o.status=p_status)
  AND (p_before_created_at IS NULL OR (o.created_at,o.id)<(p_before_created_at,p_before_id))
  ORDER BY o.created_at DESC,o.id DESC LIMIT p_limit+1
 ), numbered AS (
  SELECT page.*,row_number() OVER(ORDER BY created_at DESC,id DESC) rn FROM page
 )
 SELECT COALESCE(jsonb_agg(jsonb_build_object(
  'id',n.id,'order_number',n.order_number,'customer_name',n.customer_name,
  'customer_phone',n.customer_phone,'customer_email',n.customer_email,
  'shipping_address',n.shipping_address,'customer_note',n.customer_note,'status',n.status,
  'currency',n.currency,'subtotal_toman',n.subtotal_toman,'shipping_toman',n.shipping_toman,
  'total_toman',n.total_toman,'created_at',n.created_at,'updated_at',n.updated_at,
  'items',(SELECT COALESCE(jsonb_agg(jsonb_build_object(
   'product_name',oi.product_name,'category',oi.category,'weight_grams',oi.weight_grams,
   'karat',oi.karat,'quantity',oi.quantity,'unit_price_toman',oi.unit_price_toman,
   'line_total_toman',oi.line_total_toman) ORDER BY oi.created_at,oi.id),'[]'::jsonb)
   FROM public.order_items oi WHERE oi.order_id=n.id)
 ) ORDER BY n.created_at DESC,n.id DESC) FILTER(WHERE n.rn<=p_limit),'[]'::jsonb),
 COALESCE(bool_or(n.rn>p_limit),false) INTO v_items,v_has_more FROM numbered n;
 RETURN jsonb_build_object('items',v_items,'has_more',v_has_more);
END; $$;
ALTER FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) FROM PUBLIC,mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.admin_list_orders(text,integer,text,timestamptz,uuid) TO mahgoldi_mahgold_api;
COMMIT;


-- ===== 021_admin_login_credentials_pg13_DRAFT =====
-- Stage 48: isolated administrator username/password credential storage.
-- PostgreSQL 13 compatible. REVIEW ONLY; no credentials or administrator accounts are seeded.
-- Passwords are stored only as versioned scrypt verifiers; plaintext is never persisted.
-- The existing email-OTP + TOTP login remains unchanged until the new flow is separately tested.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.admin_login_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  username text NOT NULL,
  password_hash text NOT NULL,
  failed_attempts smallint NOT NULL DEFAULT 0
    CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_login_username_normalized
    CHECK (username = lower(btrim(username))
      AND username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  CONSTRAINT admin_login_scrypt_verifier_format
    CHECK (password_hash ~ '^[$]scrypt[$]16384[$]8[$]1[$][A-Za-z0-9_-]{22}[$][A-Za-z0-9_-]{86}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_login_username_uq
  ON mahgold_private.admin_login_credentials(username);

ALTER TABLE mahgold_private.admin_login_credentials OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.admin_login_credentials FROM PUBLIC, mahgoldi_mahgold_api;
GRANT SELECT, UPDATE ON TABLE mahgold_private.admin_login_credentials TO mahgoldi_mahgold_api;

COMMIT;

RESET ROLE;
