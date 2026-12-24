-- PostgreSQL 13 regression for the Talasanj provider health relation.
-- Run only against the disposable CI database after migration 048 has been applied.

BEGIN;

DO $check$
BEGIN
  IF to_regclass('mahgold_private.provider_health_state') IS NULL THEN
    RAISE EXCEPTION 'provider health relation is missing';
  END IF;
  IF has_table_privilege('mahgoldi_mahgold_api', 'mahgold_private.provider_health_state', 'DELETE') THEN
    RAISE EXCEPTION 'runtime API unexpectedly has DELETE privilege';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN LATERAL aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) acl
    WHERE n.nspname = 'mahgold_private'
      AND c.relname = 'provider_health_state'
      AND acl.grantee = 0
      AND acl.privilege_type = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'PUBLIC unexpectedly has SELECT privilege';
  END IF;
  IF (SELECT count(*) FROM mahgold_private.provider_health_state) <> 0 THEN
    RAISE EXCEPTION 'provider health relation must not be seeded with synthetic state';
  END IF;
END
$check$;

SET ROLE mahgoldi_mahgold_api;
INSERT INTO mahgold_private.provider_health_state (
  provider, symbol, active_attempt_id, last_attempt_at
) VALUES (
  'talasanj', 'gold_18k', '00000000-0000-4000-8000-000000000048', clock_timestamp()
);
UPDATE mahgold_private.provider_health_state
SET last_provider_success_at = clock_timestamp()
WHERE provider = 'talasanj' AND symbol = 'gold_18k'
  AND active_attempt_id = '00000000-0000-4000-8000-000000000048';
DO $runtime$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM mahgold_private.provider_health_state
    WHERE provider='talasanj' AND symbol='gold_18k'
      AND last_provider_success_at IS NOT NULL
  ) THEN
    RAISE EXCEPTION 'runtime role could not read its provider health row';
  END IF;
END
$runtime$;
RESET ROLE;

ROLLBACK;
