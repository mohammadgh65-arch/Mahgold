-- CI-only role fixture. Run only inside the disposable PostgreSQL service.
-- The service's initial postgres user is a temporary CI superuser.
CREATE ROLE mahgoldi_mahgold_stage
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE mahgoldi_mahgold_api
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;

-- Mirror the verified cPanel ownership boundary in the disposable CI database.
-- The CI connection is a disposable superuser; production/stage roles are untouched.
ALTER DATABASE mahgold_ci OWNER TO mahgoldi_mahgold_stage;
-- Match the cPanel Stage preflight: PUBLIC has USAGE but not CREATE on public.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CREATE ON SCHEMA public TO mahgoldi_mahgold_stage;
