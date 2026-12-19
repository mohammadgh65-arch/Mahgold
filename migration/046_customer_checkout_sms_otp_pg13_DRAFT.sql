-- MAHGOLD 046: checkout-specific SMS OTP authorization.
-- Draft only. Apply after 005_customer_checkout_pg13_DRAFT.sql on disposable PostgreSQL 13 CI.
-- This migration does not configure an SMS provider and must not be run on Stage/Production
-- until the matching API request/verify flow has been implemented and reviewed.

BEGIN;

-- Keep checkout OTP challenges separate from login OTP challenges.
ALTER TABLE mahgold_private.auth_otps
  DROP CONSTRAINT IF EXISTS auth_otps_purpose_check;
ALTER TABLE mahgold_private.auth_otps
  ADD CONSTRAINT auth_otps_purpose_check
  CHECK (purpose IN ('login','admin_login','verify_email','verify_phone','admin_step_up','checkout'));

-- Checkout challenges are explicitly bound to the customer session that requested them.
ALTER TABLE mahgold_private.auth_otps
  ADD COLUMN IF NOT EXISTS session_id uuid REFERENCES mahgold_private.auth_sessions(id) ON DELETE CASCADE;
ALTER TABLE mahgold_private.auth_otps
  DROP CONSTRAINT IF EXISTS auth_otps_checkout_binding_check;
ALTER TABLE mahgold_private.auth_otps
  ADD CONSTRAINT auth_otps_checkout_binding_check
  CHECK (purpose <> 'checkout' OR (channel = 'sms' AND user_id IS NOT NULL AND session_id IS NOT NULL));

-- A successful checkout OTP verification creates a short-lived, session-bound,
-- one-use authorization record. OTP codes themselves are never stored here.
CREATE TABLE IF NOT EXISTS mahgold_private.customer_checkout_otp_proofs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES mahgold_private.auth_sessions(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.app_users(id) ON DELETE CASCADE,
  destination text NOT NULL,
  otp_id uuid NOT NULL UNIQUE REFERENCES mahgold_private.auth_otps(id) ON DELETE RESTRICT,
  verified_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  CHECK (left(destination, 1) = '+' AND length(destination) BETWEEN 9 AND 16 AND substring(destination FROM 2 FOR 1) BETWEEN '1' AND '9' AND translate(substring(destination FROM 2), '0123456789', '') = ''),
  CHECK (expires_at > verified_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_checkout_otp_one_active_per_session_uq
  ON mahgold_private.customer_checkout_otp_proofs(session_id)
  WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_checkout_otp_expiry_idx
  ON mahgold_private.customer_checkout_otp_proofs(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mahgold_private.customer_checkout_otp_proofs FROM PUBLIC, mahgoldi_mahgold_api;

-- Called only after the API has successfully verified a consumed SMS challenge.
-- The challenge must have been requested for this authenticated customer/session.
CREATE OR REPLACE FUNCTION mahgold_private.grant_customer_checkout_otp(
  p_token_digest text,
  p_otp_id uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_session_id uuid;
  v_user_id uuid;
  v_destination text;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_otp_id IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_otp_proof' USING ERRCODE = '22023';
  END IF;

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT o.destination
    INTO v_destination
  FROM mahgold_private.auth_otps o
  WHERE o.id = p_otp_id
    AND o.user_id = v_user_id
    AND o.session_id = v_session_id
    AND o.channel = 'sms'
    AND o.purpose = 'checkout'
    AND o.consumed_at IS NOT NULL
    AND o.expires_at > now()
    AND o.created_at > now() - interval '10 minutes'
    AND o.attempts < 5
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_or_expired_checkout_otp' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE session_id = v_session_id
     AND consumed_at IS NULL;

  INSERT INTO mahgold_private.customer_checkout_otp_proofs(
    session_id, user_id, destination, otp_id, verified_at, expires_at
  ) VALUES (
    v_session_id, v_user_id, v_destination, p_otp_id, now(), now() + interval '5 minutes'
  );
END;
$$;

ALTER FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  TO mahgoldi_mahgold_api;

-- Preserve the existing atomic checkout implementation as a private worker.
-- The public/runtime entry point below adds the OTP gate without duplicating
-- or changing the established inventory, pricing, reservation, and idempotency logic.
DO $rename$
BEGIN
  IF to_regprocedure('mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)') IS NULL
     AND to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)') IS NOT NULL THEN
    ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
      RENAME TO customer_checkout_without_checkout_otp;
  END IF;
END
$rename$;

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
  v_session_id uuid;
  v_user_id uuid;
  v_proof_id uuid;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_request' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries before inspecting either the prior order or its proof.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0)
  );

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  -- An already-created order may be replayed safely after the one-use proof
  -- was consumed. The original worker still validates owner and fingerprint.
  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
  ) THEN
    RETURN mahgold_private.customer_checkout_without_checkout_otp(
      p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
      p_shipping_address, p_customer_note
    );
  END IF;

  SELECT p.id
    INTO v_proof_id
  FROM mahgold_private.customer_checkout_otp_proofs p
  WHERE p.session_id = v_session_id
    AND p.user_id = v_user_id
    AND p.destination = btrim(COALESCE(p_customer_phone, ''))
    AND p.consumed_at IS NULL
    AND p.expires_at > now()
  ORDER BY p.verified_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE id = v_proof_id
     AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  RETURN mahgold_private.customer_checkout_without_checkout_otp(
    p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
    p_shipping_address, p_customer_note
  );
END;
$$;

ALTER FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;
),
  CHECK (expires_at > verified_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_checkout_otp_one_active_per_session_uq
  ON mahgold_private.customer_checkout_otp_proofs(session_id)
  WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_checkout_otp_expiry_idx
  ON mahgold_private.customer_checkout_otp_proofs(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mahgold_private.customer_checkout_otp_proofs FROM PUBLIC, mahgoldi_mahgold_api;

-- Called only after the API has successfully verified a consumed SMS challenge.
-- The challenge must have been requested for this authenticated customer/session.
CREATE OR REPLACE FUNCTION mahgold_private.grant_customer_checkout_otp(
  p_token_digest text,
  p_otp_id uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_session_id uuid;
  v_user_id uuid;
  v_destination text;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_otp_id IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_otp_proof' USING ERRCODE = '22023';
  END IF;

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT o.destination
    INTO v_destination
  FROM mahgold_private.auth_otps o
  WHERE o.id = p_otp_id
    AND o.user_id = v_user_id
    AND o.channel = 'sms'
    AND o.purpose = 'checkout'
    AND o.consumed_at IS NOT NULL
    AND o.expires_at > now()
    AND o.created_at > now() - interval '10 minutes'
    AND o.attempts < 5
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_or_expired_checkout_otp' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE session_id = v_session_id
     AND consumed_at IS NULL;

  INSERT INTO mahgold_private.customer_checkout_otp_proofs(
    session_id, user_id, destination, otp_id, verified_at, expires_at
  ) VALUES (
    v_session_id, v_user_id, v_destination, p_otp_id, now(), now() + interval '5 minutes'
  );
END;
$$;

ALTER FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  TO mahgoldi_mahgold_api;

-- Preserve the existing atomic checkout implementation as a private worker.
-- The public/runtime entry point below adds the OTP gate without duplicating
-- or changing the established inventory, pricing, reservation, and idempotency logic.
DO $rename$
BEGIN
  IF to_regprocedure('mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)') IS NULL
     AND to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)') IS NOT NULL THEN
    ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
      RENAME TO customer_checkout_without_checkout_otp;
  END IF;
END
$rename$;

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
  v_session_id uuid;
  v_user_id uuid;
  v_proof_id uuid;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_request' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries before inspecting either the prior order or its proof.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0)
  );

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  -- An already-created order may be replayed safely after the one-use proof
  -- was consumed. The original worker still validates owner and fingerprint.
  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
  ) THEN
    RETURN mahgold_private.customer_checkout_without_checkout_otp(
      p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
      p_shipping_address, p_customer_note
    );
  END IF;

  SELECT p.id
    INTO v_proof_id
  FROM mahgold_private.customer_checkout_otp_proofs p
  WHERE p.session_id = v_session_id
    AND p.user_id = v_user_id
    AND p.destination = btrim(COALESCE(p_customer_phone, ''))
    AND p.consumed_at IS NULL
    AND p.expires_at > now()
  ORDER BY p.verified_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE id = v_proof_id
     AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  RETURN mahgold_private.customer_checkout_without_checkout_otp(
    p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
    p_shipping_address, p_customer_note
  );
END;
$$;

ALTER FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;
),
  CHECK (expires_at > verified_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_checkout_otp_one_active_per_session_uq
  ON mahgold_private.customer_checkout_otp_proofs(session_id)
  WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_checkout_otp_expiry_idx
  ON mahgold_private.customer_checkout_otp_proofs(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mahgold_private.customer_checkout_otp_proofs FROM PUBLIC, mahgoldi_mahgold_api;

-- Called only after the API has successfully verified a consumed SMS challenge.
-- The challenge must have been requested for this authenticated customer/session.
CREATE OR REPLACE FUNCTION mahgold_private.grant_customer_checkout_otp(
  p_token_digest text,
  p_otp_id uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_session_id uuid;
  v_user_id uuid;
  v_destination text;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_otp_id IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_otp_proof' USING ERRCODE = '22023';
  END IF;

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT o.destination
    INTO v_destination
  FROM mahgold_private.auth_otps o
  WHERE o.id = p_otp_id
    AND o.user_id = v_user_id
    AND o.channel = 'sms'
    AND o.purpose = 'checkout'
    AND o.consumed_at IS NOT NULL
    AND o.expires_at > now()
    AND o.created_at > now() - interval '10 minutes'
    AND o.attempts < 5
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_or_expired_checkout_otp' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE session_id = v_session_id
     AND consumed_at IS NULL;

  INSERT INTO mahgold_private.customer_checkout_otp_proofs(
    session_id, user_id, destination, otp_id, verified_at, expires_at
  ) VALUES (
    v_session_id, v_user_id, v_destination, p_otp_id, now(), now() + interval '5 minutes'
  );
END;
$$;

ALTER FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  TO mahgoldi_mahgold_api;

-- Preserve the existing atomic checkout implementation as a private worker.
-- The public/runtime entry point below adds the OTP gate without duplicating
-- or changing the established inventory, pricing, reservation, and idempotency logic.
DO $rename$
BEGIN
  IF to_regprocedure('mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)') IS NULL
     AND to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)') IS NOT NULL THEN
    ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
      RENAME TO customer_checkout_without_checkout_otp;
  END IF;
END
$rename$;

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
  v_session_id uuid;
  v_user_id uuid;
  v_proof_id uuid;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_request' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries before inspecting either the prior order or its proof.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0)
  );

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  -- An already-created order may be replayed safely after the one-use proof
  -- was consumed. The original worker still validates owner and fingerprint.
  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
  ) THEN
    RETURN mahgold_private.customer_checkout_without_checkout_otp(
      p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
      p_shipping_address, p_customer_note
    );
  END IF;

  SELECT p.id
    INTO v_proof_id
  FROM mahgold_private.customer_checkout_otp_proofs p
  WHERE p.session_id = v_session_id
    AND p.user_id = v_user_id
    AND p.destination = btrim(COALESCE(p_customer_phone, ''))
    AND p.consumed_at IS NULL
    AND p.expires_at > now()
  ORDER BY p.verified_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE id = v_proof_id
     AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  RETURN mahgold_private.customer_checkout_without_checkout_otp(
    p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
    p_shipping_address, p_customer_note
  );
END;
$$;

ALTER FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;
),
  CHECK (expires_at > verified_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_checkout_otp_one_active_per_session_uq
  ON mahgold_private.customer_checkout_otp_proofs(session_id)
  WHERE consumed_at IS NULL;
CREATE INDEX IF NOT EXISTS customer_checkout_otp_expiry_idx
  ON mahgold_private.customer_checkout_otp_proofs(expires_at)
  WHERE consumed_at IS NULL;

REVOKE ALL ON TABLE mahgold_private.customer_checkout_otp_proofs FROM PUBLIC, mahgoldi_mahgold_api;

-- Called only after the API has successfully verified a consumed SMS challenge.
-- The challenge must have been requested for this authenticated customer/session.
CREATE OR REPLACE FUNCTION mahgold_private.grant_customer_checkout_otp(
  p_token_digest text,
  p_otp_id uuid
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public, mahgold_private
AS $$
DECLARE
  v_session_id uuid;
  v_user_id uuid;
  v_destination text;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_otp_id IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_otp_proof' USING ERRCODE = '22023';
  END IF;

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  SELECT o.destination
    INTO v_destination
  FROM mahgold_private.auth_otps o
  WHERE o.id = p_otp_id
    AND o.user_id = v_user_id
    AND o.channel = 'sms'
    AND o.purpose = 'checkout'
    AND o.consumed_at IS NOT NULL
    AND o.expires_at > now()
    AND o.created_at > now() - interval '10 minutes'
    AND o.attempts < 5
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_or_expired_checkout_otp' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE session_id = v_session_id
     AND consumed_at IS NULL;

  INSERT INTO mahgold_private.customer_checkout_otp_proofs(
    session_id, user_id, destination, otp_id, verified_at, expires_at
  ) VALUES (
    v_session_id, v_user_id, v_destination, p_otp_id, now(), now() + interval '5 minutes'
  );
END;
$$;

ALTER FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.grant_customer_checkout_otp(text,uuid)
  TO mahgoldi_mahgold_api;

-- Preserve the existing atomic checkout implementation as a private worker.
-- The public/runtime entry point below adds the OTP gate without duplicating
-- or changing the established inventory, pricing, reservation, and idempotency logic.
DO $rename$
BEGIN
  IF to_regprocedure('mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)') IS NULL
     AND to_regprocedure('mahgold_private.customer_checkout(text,uuid,text,text,text,text)') IS NOT NULL THEN
    ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
      RENAME TO customer_checkout_without_checkout_otp;
  END IF;
END
$rename$;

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
  v_session_id uuid;
  v_user_id uuid;
  v_proof_id uuid;
BEGIN
  IF p_token_digest IS NULL OR length(p_token_digest) <> 64 OR p_idempotency_key IS NULL THEN
    RAISE EXCEPTION 'invalid_checkout_request' USING ERRCODE = '22023';
  END IF;

  -- Serialize retries before inspecting either the prior order or its proof.
  PERFORM pg_advisory_xact_lock(
    hashtextextended('mahgold-checkout:' || p_idempotency_key::text, 0)
  );

  SELECT s.id, s.user_id
    INTO v_session_id, v_user_id
  FROM mahgold_private.auth_sessions s
  JOIN public.app_users u ON u.id = s.user_id
  WHERE s.token_digest = p_token_digest
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND u.role = 'customer'
    AND u.is_active IS TRUE
  FOR UPDATE OF s;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'authentication_required' USING ERRCODE = '28000';
  END IF;

  -- An already-created order may be replayed safely after the one-use proof
  -- was consumed. The original worker still validates owner and fingerprint.
  IF EXISTS (
    SELECT 1 FROM public.orders o
    WHERE o.idempotency_key = p_idempotency_key
  ) THEN
    RETURN mahgold_private.customer_checkout_without_checkout_otp(
      p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
      p_shipping_address, p_customer_note
    );
  END IF;

  SELECT p.id
    INTO v_proof_id
  FROM mahgold_private.customer_checkout_otp_proofs p
  WHERE p.session_id = v_session_id
    AND p.user_id = v_user_id
    AND p.destination = btrim(COALESCE(p_customer_phone, ''))
    AND p.consumed_at IS NULL
    AND p.expires_at > now()
  ORDER BY p.verified_at DESC
  LIMIT 1
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  UPDATE mahgold_private.customer_checkout_otp_proofs
     SET consumed_at = now()
   WHERE id = v_proof_id
     AND consumed_at IS NULL;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'checkout_otp_required' USING ERRCODE = '28000';
  END IF;

  RETURN mahgold_private.customer_checkout_without_checkout_otp(
    p_token_digest, p_idempotency_key, p_customer_name, p_customer_phone,
    p_shipping_address, p_customer_note
  );
END;
$$;

ALTER FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;

ALTER FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  FROM PUBLIC, mahgoldi_mahgold_api;
GRANT EXECUTE ON FUNCTION mahgold_private.customer_checkout(text,uuid,text,text,text,text)
  TO mahgoldi_mahgold_api;

COMMIT;
