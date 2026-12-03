-- Stage role preflight (read-only; PostgreSQL 13)
-- Run while connected to mahgoldi_mahgold_stage as the intended migration user.
-- This query performs no DDL/DML and does not change roles or privileges.

SELECT
  current_database() AS database_name,
  current_user AS connected_user,
  current_setting('server_version') AS postgres_version,
  owner.rolname AS actual_database_owner_role,
  owner.rolcanlogin AS actual_owner_can_login,
  owner.rolsuper AS actual_owner_is_superuser,
  owner.rolcreatedb AS actual_owner_can_create_database,
  owner.rolcreaterole AS actual_owner_can_create_roles,
  owner.rolreplication AS actual_owner_has_replication,
  pg_has_role(current_user, owner.oid, 'MEMBER') AS connected_user_is_member_of_actual_owner,
  (
    SELECT m.admin_option
    FROM pg_auth_members m
    WHERE m.roleid = owner.oid
      AND m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
    LIMIT 1
  ) AS connected_user_owner_membership_admin_option,
  (
    SELECT pg_get_userbyid(m.grantor)
    FROM pg_auth_members m
    WHERE m.roleid = owner.oid
      AND m.member = (SELECT oid FROM pg_roles WHERE rolname = current_user)
    LIMIT 1
  ) AS connected_user_owner_membership_grantor,
  api.rolcanlogin AS actual_api_can_login,
  api.rolsuper AS actual_api_is_superuser,
  api.rolcreatedb AS actual_api_can_create_database,
  api.rolcreaterole AS actual_api_can_create_roles,
  api.rolreplication AS actual_api_has_replication,
  EXISTS (
    SELECT 1 FROM pg_auth_members m WHERE m.member = api.oid
  ) AS actual_api_has_inherited_memberships,
  pg_has_role(api.oid, owner.oid, 'USAGE') AS actual_api_inherits_owner_privileges,
  has_database_privilege(api.oid, current_database(), 'CONNECT') AS actual_api_can_connect_database,
  has_schema_privilege(api.oid, 'public', 'USAGE') AS actual_api_has_public_usage,
  has_schema_privilege(api.oid, 'public', 'CREATE') AS actual_api_has_public_create,
  (
    SELECT string_agg(
      COALESCE(grantee.rolname, 'PUBLIC') || ':' || privilege.privilege_type,
      ', ' ORDER BY COALESCE(grantee.rolname, 'PUBLIC'), privilege.privilege_type
    )
    FROM pg_namespace n
    CROSS JOIN LATERAL aclexplode(COALESCE(n.nspacl, acldefault('n', n.nspowner))) privilege
    LEFT JOIN pg_roles grantee ON grantee.oid = privilege.grantee
    WHERE n.nspname = 'public'
      AND privilege.grantee IN (0, api.oid)
  ) AS public_schema_public_and_api_acl
FROM pg_database d
JOIN pg_roles owner ON owner.oid = d.datdba
JOIN pg_roles api ON api.rolname = 'mahgoldi_mahgold_api'
WHERE d.datname = current_database();
