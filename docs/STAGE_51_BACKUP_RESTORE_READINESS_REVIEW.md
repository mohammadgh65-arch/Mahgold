# Stage 51 — Backup and restore readiness review

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Scope: read-only audit of existing backup workflows and a staging-only restore design. No workflow was dispatched, no secret was read, no artifact was downloaded, and no database or host was changed.

## Existing backup pipeline found

### Encrypted source database backup

File: `.github/workflows/supabase-backup.yml`

- Runs on a daily schedule (03:41 UTC) or manual dispatch.
- Reads the Supabase session-pooler URL and encryption passphrase from GitHub Actions secrets.
- Uses PostgreSQL 17 `pg_dump` in custom format with owner/ACL excluded.
- Encrypts the dump using GnuPG symmetric AES-256.
- Uploads an encrypted GitHub Actions artifact with a 7-day retention period.
- Removes the plaintext dump from the runner after encryption.

This is a database backup only. It does not back up the independent backend's private filesystem media directory.

### Isolated PostgreSQL 13 restore validation

File: `.github/workflows/verify-encrypted-backup-isolated-migration.yml`

- Runs on pushes to the development branch when this workflow file changes, or by manual dispatch.
- Uses a disposable PostgreSQL 13.23 service.
- Selects a successful scheduled backup from the `main` branch (or an explicitly supplied run ID), downloads its encrypted artifact, and decrypts it in the ephemeral runner.
- Uses PostgreSQL 17 client tools to inspect and convert the custom dump to SQL for the PG13 restore.
- Removes the specific PostgreSQL 17 `transaction_timeout` SET statement before executing the SQL on PostgreSQL 13.
- Excludes Supabase-managed extensions and the entire `storage` schema. The workflow explicitly labels this as an application-schema compatibility check, not a full database or Storage restore.
- Verifies restored catalog metadata and inspects pricing schema/function/trigger definitions without printing application row contents.
- Attempts to shred plaintext restore files at the end of the job.

The separate `.github/workflows/verify-encrypted-backup-isolated.yml` workflow targets PostgreSQL 17 and also excludes managed extensions; it is not evidence of a complete independent-backend restore.

## Verified gaps

1. **No private media backup:** `MAHGOLD_MEDIA_STORAGE_DIR` objects are not included in the Supabase DB dump. The current backup workflow predates/does not cover the independent API's private filesystem store.
2. **No atomic DB + media snapshot:** the upload lifecycle writes a private file and then records DB metadata; deletion tombstones the DB record before unlinking the file. A DB dump and filesystem copy taken at unrelated times can produce missing or orphaned media.
3. **Restore scope is intentionally partial:** the PG13 workflow excludes the Supabase Storage schema and managed extensions. It is not a full source-platform restore and does not restore the new independent API's media.
4. **Short artifact retention:** the existing encrypted Actions artifact is retained for 7 days. This is not yet a defined long-term operational backup policy.
5. **No declared recovery objectives:** no approved RPO/RTO, backup frequency policy for the independent backend, retention schedule, or restore acceptance threshold is established in this review.
6. **No host-level recovery proof:** filesystem ownership, permissions, disk capacity, off-host copy, and actual restore to an isolated Stage host remain unverified.
7. **Workflow coupling:** the migration-branch restore workflow selects the scheduled backup workflow by a fixed workflow ID on `main`; the source backup workflow itself is not a migration-branch deployment or backup of the independent backend.

## Safe Stage restore design

Before enabling the independent backend for real data, implement and rehearse the following only against disposable PostgreSQL 13 and an isolated temporary media directory:

1. **Freeze the write boundary:** disable or drain media uploads/deletes and other writes for the backup window, or use a rigorously defined snapshot mechanism that guarantees a consistent DB/filesystem point-in-time. Do not assume sequential uncoordinated copies are consistent.
2. **Create a database dump:** use a PostgreSQL client compatible with the source/target versions; use custom format, exclude ownership/ACL only when roles/privileges are provisioned separately, and record tool/server versions.
3. **Create a private media archive:** archive the complete configured media object directory without following symlinks. Preserve object names and enough metadata to restore owner/group and restrictive file permissions. Never archive the public web root as a substitute.
4. **Generate integrity manifests:** record SHA-256 and byte size for the database dump and every media object/archive. Keep manifests free of secrets and customer content.
5. **Encrypt before leaving the trusted runner/host:** use authenticated encryption or an independently verified encrypted archive format; keep keys/passphrases outside the backup artifact and outside logs. Do not upload plaintext dumps or media.
6. **Restore into a clean isolated target:** provision a new empty PostgreSQL 13 database and a new private media directory. Restore DB roles/privileges deliberately, then restore media with restrictive permissions and no public web exposure.
7. **Reconcile DB/media references:** compare all live DB media keys to files in the restored private directory; verify each referenced file's size and SHA-256; enumerate unreferenced files separately. Do not auto-delete during rehearsal.
8. **Run application-level smoke checks:** validate catalog/media metadata and public media reads through the API in the isolated environment; verify admin listing/deletion semantics with test fixtures; confirm payment remains disabled.
9. **Prove rollback and cleanup:** destroy the disposable target and plaintext material after evidence capture. Retain only encrypted test artifacts and non-sensitive pass/fail metadata under a defined retention policy.

## Required restore acceptance criteria

A rehearsal is not successful merely because `pg_restore` exits zero. It must demonstrate:

- database restore succeeds on the intended PostgreSQL major version;
- schema, required functions, triggers, constraints, and privileges are present;
- all DB-referenced media objects exist and match their manifest hashes;
- media files remain private and are not exposed through the web root;
- API health and representative read paths succeed against the restored isolated target;
- no production/Supabase/Cloudflare resource is used as the restore destination;
- elapsed restore time and backup age are recorded so the owner can set realistic RPO/RTO targets.

## Stage 51 disposition

**Existing encrypted DB backup and partial PG13 restore checks were found and audited. Full independent-backend backup/restore is NOT complete.** The missing coordinated private-media backup, reference reconciliation, host-level restore, and approved RPO/RTO remain open.

Next safe engineering step: build a disposable PG13 + temporary-filesystem rehearsal harness and integrity/reconciliation checks on this development branch. Do not run it against Supabase, production, or any customer data. Actual host restore remains gated on authorized isolated Stage access.
