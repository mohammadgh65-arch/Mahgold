-- Read-only Stage owner DDL capability check (PostgreSQL 13).
-- This query makes no changes. Run in mahgoldi_mahgold_stage as mahgoldi.
SELECT
  current_database() AS database_name,
  current_user AS connected_user,
  d.datdba::regrole::text AS database_owner,
  has_database_privilege(d.datdba, d.oid, 'CREATE') AS owner_has_database_create,
  public_ns.nspowner::regrole::text AS public_schema_owner,
  has_schema_privilege(d.datdba, public_ns.oid, 'CREATE') AS owner_has_public_schema_create,
  EXISTS (
    SELECT 1 FROM pg_namespace n WHERE n.nspname = 'mahgold_private'
  ) AS private_schema_exists,
  (
    SELECT n.nspowner::regrole::text
    FROM pg_namespace n WHERE n.nspname = 'mahgold_private'
  ) AS private_schema_owner,
  COALESCE((
    SELECT has_schema_privilege(d.datdba, n.oid, 'CREATE')
    FROM pg_namespace n WHERE n.nspname = 'mahgold_private'
  ), false) AS owner_has_private_schema_create,
  pg_has_role(current_user, d.datdba, 'MEMBER') AS connected_user_is_owner_member
FROM pg_database d
JOIN pg_namespace public_ns ON public_ns.nspname = 'public'
WHERE d.datname = current_database();
