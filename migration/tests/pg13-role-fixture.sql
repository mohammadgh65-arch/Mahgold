-- CI-only role fixture. Run only inside the disposable PostgreSQL service.
-- The service's initial postgres user is a temporary CI superuser.
CREATE ROLE mahgoldi_mahgold_stage
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE mahgoldi_mahgold_api
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
