-- Read-only Stage capability preflight for PostgreSQL 13.
-- Run while connected to mahgoldi_mahgold_stage as mahgoldi.
-- This query performs no DDL/DML and does not change roles, extensions, or privileges.

SELECT
  current_database() AS database_name,
  current_user AS connected_user,
  current_setting('server_version') AS postgres_version,
  pg_has_role(current_user, 'mahgoldi_mahgold_stage', 'MEMBER')
    AS connected_user_is_member_of_stage_owner,
  has_database_privilege('mahgoldi_mahgold_stage', current_database(), 'CREATE')
    AS stage_owner_has_database_create,
  has_schema_privilege('mahgoldi_mahgold_stage', 'public', 'CREATE')
    AS stage_owner_has_public_schema_create,
  EXISTS (
    SELECT 1 FROM pg_extension WHERE extname = 'pgcrypto'
  ) AS pgcrypto_already_installed,
  (
    SELECT extversion FROM pg_extension WHERE extname = 'pgcrypto'
  ) AS installed_pgcrypto_version,
  (
    SELECT default_version FROM pg_available_extensions WHERE name = 'pgcrypto'
  ) AS available_pgcrypto_default_version,
  (
    SELECT string_agg(
      version || ':trusted=' || trusted::text || ':superuser=' || superuser::text,
      ', ' ORDER BY version
    )
    FROM pg_available_extension_versions
    WHERE name = 'pgcrypto'
  ) AS available_pgcrypto_versions_and_trust;
