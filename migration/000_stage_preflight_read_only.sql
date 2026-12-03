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
),
hosting_owner_role AS (
  SELECT r.oid, r.rolname, r.rolcanlogin, r.rolsuper, r.rolcreatedb, r.rolcreaterole, r.rolreplication
  FROM pg_database d
  JOIN pg_roles r ON r.oid = d.datdba
  WHERE d.datname = current_database()
),
hosting_api_role AS (
  SELECT oid, rolname, rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication
  FROM pg_roles WHERE rolname = 'mahgoldi_mahgold_api'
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
  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto') AS pgcrypto_enabled,
  (SELECT rolname FROM hosting_owner_role) AS actual_database_owner_role,
  (SELECT rolcanlogin FROM hosting_owner_role) AS actual_owner_can_login,
  (SELECT rolsuper FROM hosting_owner_role) AS actual_owner_is_superuser,
  (SELECT rolcreatedb FROM hosting_owner_role) AS actual_owner_can_create_database,
  (SELECT rolcreaterole FROM hosting_owner_role) AS actual_owner_can_create_roles,
  (SELECT rolreplication FROM hosting_owner_role) AS actual_owner_has_replication,
  CASE WHEN EXISTS (SELECT 1 FROM hosting_owner_role)
    THEN pg_has_role(current_user, (SELECT oid FROM hosting_owner_role), 'MEMBER')
    ELSE false END AS connected_user_is_member_of_actual_owner,
  (
    SELECT m.admin_option
    FROM pg_auth_members m
    JOIN hosting_owner_role owner ON owner.oid = m.roleid
    WHERE m.member = (SELECT oid FROM connected_role)
    LIMIT 1
  ) AS connected_user_owner_membership_admin_option,
  (
    SELECT pg_get_userbyid(m.grantor)
    FROM pg_auth_members m
    JOIN hosting_owner_role owner ON owner.oid = m.roleid
    WHERE m.member = (SELECT oid FROM connected_role)
    LIMIT 1
  ) AS connected_user_owner_membership_grantor,
  EXISTS (SELECT 1 FROM hosting_api_role) AS actual_api_role_exists,
  (SELECT rolcanlogin FROM hosting_api_role) AS actual_api_can_login,
  (SELECT rolsuper FROM hosting_api_role) AS actual_api_is_superuser,
  (SELECT rolcreatedb FROM hosting_api_role) AS actual_api_can_create_database,
  (SELECT rolcreaterole FROM hosting_api_role) AS actual_api_can_create_roles,
  (SELECT rolreplication FROM hosting_api_role) AS actual_api_has_replication,
  EXISTS (
    SELECT 1 FROM pg_auth_members m
    WHERE m.member = (SELECT oid FROM hosting_api_role)
  ) AS actual_api_has_inherited_memberships,
  (
    SELECT m.admin_option
    FROM pg_auth_members m
    JOIN hosting_owner_role owner ON owner.oid = m.roleid
    WHERE m.member = (SELECT oid FROM hosting_api_role)
    LIMIT 1
  ) AS actual_api_owner_membership_admin_option,
  CASE WHEN EXISTS (SELECT 1 FROM hosting_owner_role)
    THEN pg_has_role((SELECT oid FROM hosting_api_role), (SELECT oid FROM hosting_owner_role), 'USAGE')
    ELSE false END AS actual_api_inherits_owner_privileges,
  (
    SELECT pg_get_userbyid(n.nspowner)
    FROM pg_namespace n WHERE n.nspname = 'public'
  ) AS public_schema_owner,
  CASE WHEN EXISTS (SELECT 1 FROM hosting_api_role)
    THEN has_database_privilege((SELECT oid FROM hosting_api_role), current_database(), 'CONNECT')
    ELSE false END AS actual_api_can_connect_database,
  CASE WHEN EXISTS (SELECT 1 FROM hosting_api_role)
    THEN has_schema_privilege((SELECT oid FROM hosting_api_role), 'public', 'USAGE')
    ELSE false END AS actual_api_has_public_usage,
  CASE WHEN EXISTS (SELECT 1 FROM hosting_api_role)
    THEN has_schema_privilege((SELECT oid FROM hosting_api_role), 'public', 'CREATE')
    ELSE false END AS actual_api_has_public_create,
  (
    SELECT string_agg(granted.rolname, ', ' ORDER BY granted.rolname)
    FROM pg_auth_members m
    JOIN pg_roles granted ON granted.oid = m.roleid
    WHERE m.member = (SELECT oid FROM hosting_api_role)
  ) AS actual_api_member_of_roles,
  (
    SELECT string_agg(
      COALESCE(grantee.rolname, 'PUBLIC') || ':' || privilege.privilege_type,
      ', ' ORDER BY COALESCE(grantee.rolname, 'PUBLIC'), privilege.privilege_type
    )
    FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) privilege
    LEFT JOIN pg_roles grantee ON grantee.oid = privilege.grantee
    WHERE n.nspname = 'public'
      AND privilege.grantee IN (0, (SELECT oid FROM hosting_api_role))
  ) AS public_schema_public_and_api_acl,
  to_regprocedure('gen_random_uuid()') IS NOT NULL AS core_gen_random_uuid_available,
  EXISTS (
    SELECT 1 FROM pg_available_extensions WHERE name = 'pgcrypto'
  ) AS pgcrypto_is_available_to_install
