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
