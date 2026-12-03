-- Mahgold least-privilege runtime grants for PostgreSQL 13.
-- REVIEW ONLY. NOT EXECUTED. Requires separately provisioned NOLOGIN mahgold_owner
-- and LOGIN mahgold_api roles. Run only on an empty isolated staging DB after review.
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
    INTO owner_role FROM pg_roles WHERE rolname = 'mahgold_owner';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required NOLOGIN role mahgold_owner does not exist';
  END IF;
  IF owner_role.rolcanlogin OR owner_role.rolsuper OR owner_role.rolcreatedb
     OR owner_role.rolcreaterole OR owner_role.rolreplication THEN
    RAISE EXCEPTION 'mahgold_owner must be NOLOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION';
  END IF;

  SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
    INTO api_role FROM pg_roles WHERE rolname = 'mahgold_api';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Required LOGIN role mahgold_api does not exist';
  END IF;
  IF NOT api_role.rolcanlogin OR api_role.rolsuper OR api_role.rolcreatedb
     OR api_role.rolcreaterole OR api_role.rolreplication THEN
    RAISE EXCEPTION 'mahgold_api must be LOGIN, NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members m
    JOIN pg_roles granted ON granted.oid = m.roleid
    WHERE m.member = (SELECT oid FROM pg_roles WHERE rolname = 'mahgold_api')
  ) THEN
    RAISE EXCEPTION 'mahgold_api has role memberships; inspect and remove unintended inheritance first';
  END IF;

  -- Ownership transfer is not guaranteed by CREATEROLE alone. Fail early unless
  -- the migration session can assume mahgold_owner and that role can own objects
  -- in the target database and public schema. Superusers bypass these checks.
  SELECT rolsuper INTO session_is_superuser
    FROM pg_roles WHERE rolname = current_user;
  IF NOT COALESCE(session_is_superuser, false) AND current_user <> 'mahgold_owner'
     AND NOT pg_has_role(current_user, 'mahgold_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'Migration session must be a superuser or a member of mahgold_owner';
  END IF;
  IF NOT COALESCE(session_is_superuser, false) THEN
    IF NOT has_database_privilege('mahgold_owner', current_database(), 'CREATE') THEN
      RAISE EXCEPTION 'mahgold_owner needs CREATE on the target database for schema ownership';
    END IF;
    IF NOT has_schema_privilege('mahgold_owner', 'public', 'CREATE') THEN
      RAISE EXCEPTION 'mahgold_owner needs CREATE on schema public for table ownership';
    END IF;
  END IF;
END $$;

-- Keep the private namespace owned by the non-login migration role.
ALTER SCHEMA mahgold_private OWNER TO mahgold_owner;

-- PUBLIC must not create objects or access the private schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA mahgold_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public, mahgold_private TO mahgold_api;
-- Runtime role must never create objects, even if a hosting default or prior grant exists.
REVOKE CREATE ON SCHEMA public, mahgold_private FROM mahgold_api;
REVOKE CREATE ON SCHEMA mahgold_private FROM PUBLIC;

-- All application objects remain owned by the non-login migration owner.
ALTER TABLE public.app_users OWNER TO mahgold_owner;
ALTER TABLE public.store_admins OWNER TO mahgold_owner;
ALTER TABLE public.products OWNER TO mahgold_owner;
ALTER TABLE public.categories OWNER TO mahgold_owner;
ALTER TABLE public.market_quotes OWNER TO mahgold_owner;
ALTER TABLE public.store_settings OWNER TO mahgold_owner;
ALTER TABLE public.site_content OWNER TO mahgold_owner;
ALTER TABLE public.customer_cart_items OWNER TO mahgold_owner;
ALTER TABLE public.orders OWNER TO mahgold_owner;
ALTER TABLE public.order_items OWNER TO mahgold_owner;
ALTER TABLE public.order_status_events OWNER TO mahgold_owner;
ALTER TABLE public.inventory_reservations OWNER TO mahgold_owner;

ALTER TABLE mahgold_private.auth_otps OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.auth_rate_limits OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.auth_sessions OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.admin_step_up OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.admin_mfa_factors OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.admin_recovery_codes OWNER TO mahgold_owner;
ALTER TABLE mahgold_private.guest_scopes OWNER TO mahgold_owner;

ALTER FUNCTION mahgold_private.reject_paid_while_payment_disabled() OWNER TO mahgold_owner;
ALTER FUNCTION mahgold_private.record_order_status_event() OWNER TO mahgold_owner;
ALTER FUNCTION mahgold_private.set_updated_at() OWNER TO mahgold_owner;

-- Remove all inherited table privileges before applying the explicit runtime matrix.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, mahgold_api;
REVOKE ALL ON ALL TABLES IN SCHEMA mahgold_private FROM PUBLIC, mahgold_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC, mahgold_api;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA mahgold_private FROM PUBLIC, mahgold_api;

-- Customer identity: role is deliberately not updateable by the runtime role.
GRANT SELECT (id,email,phone,full_name,avatar_url,preferred_auth_method,role,is_active,email_verified_at,phone_verified_at,created_at,updated_at)
  ON public.app_users TO mahgold_api;
GRANT INSERT (email,email_verified_at)
  ON public.app_users TO mahgold_api;
GRANT INSERT (phone,phone_verified_at,preferred_auth_method)
  ON public.app_users TO mahgold_api;
GRANT UPDATE (email_verified_at,phone_verified_at,updated_at)
  ON public.app_users TO mahgold_api;

-- Admin membership is readable for authorization but never writable by API.
GRANT SELECT ON public.store_admins TO mahgold_api;

-- Current customer authentication and administrator MFA/session flows.
GRANT SELECT, INSERT, UPDATE ON mahgold_private.auth_otps TO mahgold_api;
GRANT INSERT, UPDATE ON mahgold_private.auth_rate_limits TO mahgold_api;
GRANT SELECT (scope_digest,window_started_at,request_count)
  ON mahgold_private.auth_rate_limits TO mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.auth_sessions TO mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_step_up TO mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_mfa_factors TO mahgold_api;
GRANT SELECT, INSERT, UPDATE ON mahgold_private.admin_recovery_codes TO mahgold_api;
-- Guest scope lifecycle: API may create, validate, touch and revoke scopes; never delete directly.
GRANT SELECT, INSERT, UPDATE ON mahgold_private.guest_scopes TO mahgold_api;

-- Public storefront read surface. No catalog or financial writes are granted yet.
GRANT SELECT ON public.products, public.categories, public.market_quotes,
  public.store_settings, public.site_content TO mahgold_api;

-- No DML is granted to orders/cart/inventory until their transactional API routes
-- and step-up/ownership checks have been implemented and tested.
-- No sequence grants are needed by the currently implemented auth endpoints.

-- Future objects created by the owner must not silently become PUBLIC-callable.
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA public
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA mahgold_private
  REVOKE ALL ON TABLES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA mahgold_private
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA public
  REVOKE USAGE, SELECT ON SEQUENCES FROM PUBLIC;
ALTER DEFAULT PRIVILEGES FOR ROLE mahgold_owner IN SCHEMA mahgold_private
  REVOKE USAGE, SELECT ON SEQUENCES FROM PUBLIC;

-- SECURITY DEFINER functions are trigger-only. Remove default PUBLIC EXECUTE.
REVOKE ALL ON FUNCTION mahgold_private.reject_paid_while_payment_disabled() FROM PUBLIC, mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.record_order_status_event() FROM PUBLIC, mahgold_api;
REVOKE ALL ON FUNCTION mahgold_private.set_updated_at() FROM PUBLIC, mahgold_api;

COMMIT;
