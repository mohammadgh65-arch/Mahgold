-- Read-only preflight for the isolated Mahgold Stage database.
-- Run this before any migration. It creates or changes nothing.
WITH connected_role AS (
  SELECT oid, rolname, rolsuper FROM pg_roles WHERE rolname = current_user
),
owner_role AS (
  SELECT oid, rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
  FROM pg_roles WHERE rolname = 'mahgold_owner'
),
api_role AS (
  SELECT oid, rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
  FROM pg_roles WHERE rolname = 'mahgold_api'
)
SELECT
  current_database() AS database_name,
  current_user AS connected_as,
  current_setting('server_version') AS postgres_version,
  current_database() ~* '_stage$' AS database_name_is_stage,
  EXISTS (SELECT 1 FROM connected_role WHERE rolsuper) AS connected_role_is_superuser,
  EXISTS (SELECT 1 FROM owner_role) AS owner_role_exists,
  COALESCE((SELECT NOT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
            AND NOT rolcreaterole AND NOT rolreplication FROM owner_role), false)
    AS owner_role_is_locked_down,
  EXISTS (SELECT 1 FROM api_role) AS api_role_exists,
  COALESCE((SELECT rolcanlogin AND NOT rolsuper AND NOT rolcreatedb
            AND NOT rolcreaterole AND NOT rolreplication FROM api_role), false)
    AS api_role_is_locked_down,
  EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = (SELECT oid FROM api_role)
  ) AS api_role_has_inherited_memberships,
  CASE
    WHEN EXISTS (SELECT 1 FROM connected_role WHERE rolsuper) THEN true
    WHEN EXISTS (SELECT 1 FROM connected_role) AND EXISTS (SELECT 1 FROM owner_role)
      THEN pg_has_role((SELECT oid FROM connected_role), (SELECT oid FROM owner_role), 'MEMBER')
    ELSE false
  END AS migration_user_is_owner_member,
  CASE WHEN EXISTS (SELECT 1 FROM owner_role)
    THEN has_database_privilege((SELECT oid FROM owner_role), current_database(), 'CREATE')
    ELSE false END AS owner_can_create_in_database,
  CASE WHEN EXISTS (SELECT 1 FROM owner_role)
    THEN has_schema_privilege((SELECT oid FROM owner_role), 'public', 'CREATE')
    ELSE false END AS owner_can_create_in_public_schema,
  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') AS pgcrypto_enabled;
