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
