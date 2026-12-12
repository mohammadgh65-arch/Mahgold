-- Stage-only, one-time administrator password bootstrap.
-- Run as a PostgreSQL role that has CREATE on mahgold_private and INSERT on
-- mahgold_private.admin_login_credentials. The SECURITY DEFINER function is
-- narrowly scoped; the function revokes the API role's EXECUTE grant after successful use.
BEGIN;

CREATE OR REPLACE FUNCTION mahgold_private.bootstrap_admin_login_credentials(
  p_email text,
  p_username text,
  p_password_hash text
) RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid;
  v_admin_count integer;
  v_mfa_count integer;
BEGIN
  IF current_database() !~ '_stage$' THEN
    RAISE EXCEPTION 'Stage database required';
  END IF;

  IF p_email IS NULL OR lower(btrim(p_email)) !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'
     OR p_username IS NULL OR p_username <> lower(btrim(p_username))
     OR p_username !~ '^[a-z0-9][a-z0-9._-]{2,31}$'
     OR p_password_hash IS NULL
     OR p_password_hash !~ '^[$]scrypt[$]16384[$]8[$]1[$][A-Za-z0-9_-]{22}[$][A-Za-z0-9_-]{86}$' THEN
    RAISE EXCEPTION 'Invalid bootstrap input';
  END IF;

  SELECT count(*) INTO v_admin_count
  FROM public.app_users u
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.role = 'admin' AND u.is_active = true;

  IF v_admin_count <> 1 THEN
    RAISE EXCEPTION 'Exactly one active administrator must match the email';
  END IF;

  SELECT u.id INTO v_user_id
  FROM public.app_users u
  JOIN public.store_admins a ON a.user_id = u.id
  WHERE lower(u.email) = lower(btrim(p_email))
    AND u.role = 'admin' AND u.is_active = true
  FOR UPDATE OF u;

  SELECT count(*) INTO v_mfa_count
  FROM mahgold_private.admin_mfa_factors
  WHERE user_id = v_user_id
    AND factor_type = 'totp'
    AND confirmed_at IS NOT NULL
    AND revoked_at IS NULL;

  IF v_mfa_count <> 1 THEN
    RAISE EXCEPTION 'One confirmed active TOTP factor is required';
  END IF;

  IF EXISTS (
    SELECT 1 FROM mahgold_private.admin_login_credentials
    WHERE user_id = v_user_id OR username = p_username
  ) THEN
    RAISE EXCEPTION 'Credentials already exist; bootstrap cannot overwrite them';
  END IF;

  INSERT INTO mahgold_private.admin_login_credentials(user_id, username, password_hash)
  VALUES (v_user_id, p_username, p_password_hash);

  -- One-time privilege: revoke the API role's ability to invoke this bootstrap again.
  EXECUTE 'REVOKE EXECUTE ON FUNCTION mahgold_private.bootstrap_admin_login_credentials(text, text, text) FROM mahgoldi_mahgold_api';

  RETURN v_user_id;
END;
$function$;

REVOKE ALL ON FUNCTION mahgold_private.bootstrap_admin_login_credentials(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION mahgold_private.bootstrap_admin_login_credentials(text, text, text)
  TO mahgoldi_mahgold_api;

COMMIT;
