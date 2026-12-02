-- CI-only role fixture. Run only inside the disposable PostgreSQL service.
-- The service's initial postgres user is a temporary CI superuser.
CREATE ROLE mahgold_owner
  NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
CREATE ROLE mahgold_api
  LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION;
