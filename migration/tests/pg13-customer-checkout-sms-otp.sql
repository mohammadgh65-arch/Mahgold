-- Regression contract for 046_customer_checkout_sms_otp_pg13_DRAFT.sql.
DO $checkout_otp$
DECLARE
  v_purpose_check text;
  v_wrapper oid;
  v_worker oid;
  v_grant oid;
  v_definer text;
BEGIN
  SELECT pg_get_constraintdef(c.oid)
    INTO v_purpose_check
  FROM pg_constraint c
  WHERE c.conrelid = 'mahgold_private.auth_otps'::regclass
    AND c.conname = 'auth_otps_purpose_check';

  IF v_purpose_check IS NULL OR position('checkout' IN v_purpose_check) = 0 THEN
    RAISE EXCEPTION 'auth_otps must allow the dedicated checkout purpose';
  END IF;

  IF to_regclass('mahgold_private.customer_checkout_otp_proofs') IS NULL THEN
    RAISE EXCEPTION 'session-bound checkout OTP proof table is missing';
  END IF;

  IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE oid = to_regclass('mahgold_private.customer_checkout_otp_proofs'))
     <> 'mahgoldi_mahgold_stage' THEN
    RAISE EXCEPTION 'checkout OTP proof table must be owned by the Stage owner role';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'mahgold_private'
      AND table_name = 'auth_otps'
      AND column_name = 'session_id'
  ) THEN
    RAISE EXCEPTION 'checkout OTP challenges must store their requesting session';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_indexes
    WHERE schemaname = 'mahgold_private'
      AND indexname = 'customer_checkout_otp_one_active_per_session_uq'
  ) THEN
    RAISE EXCEPTION 'one-active-proof-per-session uniqueness guard is missing';
  END IF;

  IF has_table_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_checkout_otp_proofs', 'SELECT')
     OR has_table_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_checkout_otp_proofs', 'INSERT')
     OR has_table_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_checkout_otp_proofs', 'UPDATE')
     OR has_table_privilege('mahgoldi_mahgold_api',
       'mahgold_private.customer_checkout_otp_proofs', 'DELETE') THEN
    RAISE EXCEPTION 'runtime API must not access checkout OTP proof rows directly';
  END IF;

  v_wrapper := to_regprocedure(
    'mahgold_private.customer_checkout(text,uuid,text,text,text,text)'
  );
  v_worker := to_regprocedure(
    'mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)'
  );
  v_grant := to_regprocedure(
    'mahgold_private.grant_customer_checkout_otp(text,uuid)'
  );

  IF v_wrapper IS NULL OR v_worker IS NULL OR v_grant IS NULL THEN
    RAISE EXCEPTION 'checkout OTP wrapper, private worker, or proof grant function is missing';
  END IF;

  SELECT pg_get_userbyid(p.proowner)
    INTO v_definer
  FROM pg_proc p WHERE p.oid = v_wrapper;
  IF v_definer <> 'mahgoldi_mahgold_stage'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_wrapper) THEN
    RAISE EXCEPTION 'checkout wrapper must be SECURITY DEFINER and owned by the Stage owner role';
  END IF;

  SELECT pg_get_userbyid(p.proowner)
    INTO v_definer
  FROM pg_proc p WHERE p.oid = v_grant;
  IF v_definer <> 'mahgoldi_mahgold_stage'
     OR NOT (SELECT prosecdef FROM pg_proc WHERE oid = v_grant) THEN
    RAISE EXCEPTION 'proof grant function must be SECURITY DEFINER and owned by the Stage owner role';
  END IF;

  IF NOT has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.customer_checkout(text,uuid,text,text,text,text)',
    'EXECUTE'
  ) OR NOT has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.grant_customer_checkout_otp(text,uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime API is missing the two scoped checkout OTP function grants';
  END IF;

  IF has_function_privilege(
    'mahgoldi_mahgold_api',
    'mahgold_private.customer_checkout_without_checkout_otp(text,uuid,text,text,text,text)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'runtime API must not execute the ungated checkout worker';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc p, LATERAL aclexplode(p.proacl) acl
    WHERE p.oid IN (v_wrapper, v_worker, v_grant)
      AND acl.grantee = 0
      AND acl.privilege_type = 'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'PUBLIC must not execute checkout OTP authorization functions';
  END IF;

  IF position('checkout_otp_required' IN pg_get_functiondef(v_wrapper)) = 0
     OR position('customer_checkout_otp_proofs' IN pg_get_functiondef(v_wrapper)) = 0 THEN
    RAISE EXCEPTION 'checkout entry point does not enforce the session-bound OTP proof';
  END IF;

  IF position('consumed_at IS NOT NULL' IN pg_get_functiondef(v_grant)) = 0
     OR position('purpose = ''checkout''' IN pg_get_functiondef(v_grant)) = 0
     OR position('channel = ''sms''' IN pg_get_functiondef(v_grant)) = 0
     OR position('session_id = v_session_id' IN pg_get_functiondef(v_grant)) = 0 THEN
    RAISE EXCEPTION 'proof grant function does not require a consumed checkout SMS challenge';
  END IF;
END
$checkout_otp$;
