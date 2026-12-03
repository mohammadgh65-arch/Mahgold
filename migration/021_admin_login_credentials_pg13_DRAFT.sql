-- Stage 48: isolated administrator username/password credential storage.
-- PostgreSQL 13 compatible. REVIEW ONLY; no credentials or administrator accounts are seeded.
-- Passwords are stored only as versioned scrypt verifiers; plaintext is never persisted.
-- The existing email-OTP + TOTP login remains unchanged until the new flow is separately tested.
BEGIN;

CREATE TABLE IF NOT EXISTS mahgold_private.admin_login_credentials (
  user_id uuid PRIMARY KEY REFERENCES public.app_users(id) ON DELETE CASCADE,
  username text NOT NULL,
  password_hash text NOT NULL,
  failed_attempts smallint NOT NULL DEFAULT 0
    CHECK (failed_attempts BETWEEN 0 AND 5),
  locked_until timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT admin_login_username_normalized
    CHECK (username = lower(btrim(username))
      AND username ~ '^[a-z0-9][a-z0-9._-]{2,31}$'),
  CONSTRAINT admin_login_scrypt_verifier_format
    CHECK (password_hash ~ '^[$]scrypt[$]16384[$]8[$]1[$][A-Za-z0-9_-]{22}[$][A-Za-z0-9_-]{86}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS admin_login_username_uq
  ON mahgold_private.admin_login_credentials(username);

ALTER TABLE mahgold_private.admin_login_credentials OWNER TO mahgoldi_mahgold_stage;
REVOKE ALL ON TABLE mahgold_private.admin_login_credentials FROM PUBLIC, mahgoldi_mahgold_api;
GRANT SELECT, UPDATE ON TABLE mahgold_private.admin_login_credentials TO mahgoldi_mahgold_api;

COMMIT;
