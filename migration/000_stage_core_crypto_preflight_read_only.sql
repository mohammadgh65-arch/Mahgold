-- Read-only Stage preflight: verify PostgreSQL 13 core UUID/SHA-256 support.
-- Safe to run in phpPgAdmin. SELECT only; no DDL, DML, role or extension changes.
SELECT
  current_database() AS database_name,
  current_user AS connected_user,
  current_setting('server_version') AS postgres_version,
  EXISTS (
    SELECT 1 FROM pg_catalog.pg_extension WHERE extname = 'pgcrypto'
  ) AS pgcrypto_installed_not_required,
  pg_catalog.to_regprocedure('pg_catalog.sha256(bytea)') IS NOT NULL
    AS core_sha256_function_available,
  (
    pg_catalog.encode(
      pg_catalog.sha256(pg_catalog.convert_to('abc', 'UTF8')),
      'hex'
    ) = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  ) AS core_sha256_known_answer_ok,
  pg_catalog.to_regprocedure('pg_catalog.gen_random_uuid()') IS NOT NULL
    AS core_gen_random_uuid_available,
  pg_catalog.gen_random_uuid() IS NOT NULL
    AS core_gen_random_uuid_executes;
