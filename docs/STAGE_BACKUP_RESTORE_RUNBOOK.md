# Mahgold Stage — Backup and Restore Runbook

Status: Stage SQL export taken (152.07 KB; schema and data selected); restore not yet tested.
Target: `mahgoldi_mahgold_stage` only.
Production: explicitly out of scope.

## 1. Safety boundaries

- Never export, import, restore, truncate, drop, or alter the production database as part of this runbook.
- Do not restore a dump over the existing Stage database. A restore rehearsal must use a separate, disposable database.
- Do not upload database dumps, credentials, OTPs, MFA secrets, customer data, or order data to GitHub, chat, or public storage.
- Keep the Stage database password out of repository files and command history. Rotate the previously exposed Stage password after the test cycle.
- Do not run migration installer 900 again. The verified Stage schema already exists.
- Payment remains disabled.

## 2. Create a Stage backup using the hosting control panel

The current operator has access to phpPgAdmin for `mahgoldi_mahgold_stage`. Its database-level export endpoint is exposed by phpPgAdmin as the **Download / Export** action.

1. Open phpPgAdmin and select the database `mahgoldi_mahgold_stage` (verify the database name in the page header before exporting).
2. Use the database-level **Download / Export** action, not an export of an individual table.
3. Select SQL as the export format if offered.
4. Include the schema definitions and table data. Include sequences/identity-related definitions and ownership/privilege statements if the exporter offers those options.
5. If the interface offers a choice between plain SQL and a compressed archive, prefer plain SQL for the first reviewable backup; compression is optional after the file is safely saved.
6. Save the file locally with a timestamped name, for example:
   `mahgold-stage-YYYY-MM-DD-HHMM.sql`
7. Store it in an encrypted local location. Do not commit it to Git or send it in chat.
8. Record the exact file size and timestamp. Confirm the file is non-empty and can be opened as text if plain SQL was selected.

Important: phpPgAdmin versions differ. If the export page does not clearly offer a database-wide SQL export containing both schema and data, stop and do not assume that a partial/table-only export is a complete backup.

## 3. What to record as backup evidence

Record these items without sharing secrets or database contents:

- Database name: `mahgoldi_mahgold_stage`
- PostgreSQL version: `13.23`
- Backup timestamp and timezone
- Export format
- Whether schema and data were both selected
- File size
- Whether the file is non-empty and readable
- Where the encrypted local copy is stored

Do not paste dump contents into chat. A filename, size, and export-settings screenshot are sufficient for an initial review.

## 4. Restore rehearsal — isolated database only

### Current progress (2026-12-04)

- User confirmed the export format is SQL.
- User confirmed both Structure and Data were selected.
- Reported export size: 152.07 KB.
- A separate database was created through cPanel: `mahgoldi_restore_test`.
- The export is recorded as **taken**, not **restore-tested**. No import/restore has been run yet.
- The first attempted phpPgAdmin import rejected the `\\restrict` psql meta-command; the disposable database remained empty (read-only catalog check returned zero objects).
- The phpPgAdmin UI exposes database Export but the user reports no Import action. A second export was made using `Structure and data` + `COPY SQL`, with the same reported size (152.07 KB); its compatibility has not been verified.
- Restore rehearsal is currently blocked by the available phpPgAdmin interface. Do not try to execute the dump blindly in the SQL editor, do not enable Drop, and do not restore over Stage.
- Before importing, verify that `mahgoldi_restore_test` is visible in phpPgAdmin and that the import screen is explicitly scoped to that exact database. Do not select `mahgoldi_mahgold_stage`.


A backup is not proven until it can be restored. The rehearsal must not target the existing Stage database or Production.

1. Use the hosting control panel's PostgreSQL database manager, if it permits creation of a temporary database under the same account, to create a disposable database with a clearly temporary name such as `mahgoldi_mahgold_restore_test`.
2. Do not grant the runtime role `mahgoldi_mahgold_api` owner privileges on the temporary database.
3. Restore the backup into that temporary database only, using the control panel's import/restore function.
4. If the dump contains ownership statements for roles unavailable in the temporary environment, do not edit or replay it blindly. Stop and inspect the dump header and restore error first.
5. After restore, run read-only catalog checks to compare the expected schema, relation counts, routine counts, and ownership with the verified Stage baseline.
6. Do not connect the live Stage API or storefront to the temporary database.
7. Once the rehearsal is verified, delete the temporary database only through its explicit control-panel database deletion action, after confirming its exact temporary name. Never delete the real Stage or Production database.

### phpPgAdmin SQL-editor compatibility gate

The current phpPgAdmin interface reported by the operator has an SQL editor but no visible Import action. An SQL editor is not automatically equivalent to a PostgreSQL dump restore utility.

- A dump containing psql meta-commands such as `\\restrict`, `\\unrestrict`, `\\connect`, or a `COPY ... FROM stdin` data stream is not directly executable as one SQL-editor script.
- Do not solve this by deleting meta-command lines or replacing COPY blocks by hand. That can silently omit data or change restore semantics.
- If the exporter explicitly offers a plain SQL **INSERT statements** data mode (not COPY), export a new copy with schema + data to a local encrypted file. Inspect it offline first: it must contain ordinary SQL statements only, must not contain psql backslash commands, and must not contain COPY FROM STDIN blocks. Preserve the original 152.07 KB exports unchanged.
- Only if all those checks pass, and the SQL editor can be explicitly scoped to the disposable database `mahgoldi_restore_test`, may a restore rehearsal be attempted there. Start with a read-only check of the editor's selected database. Never paste the dump into an editor whose selected database is ambiguous.
- If INSERT mode is unavailable, or the SQL editor cannot be confidently scoped to the disposable database, stop. The available UI does not currently provide a safe restore path; keep the backup marked unverified. Do not invent a workaround involving the real Stage database.

The successful CI Sharp test does not change this restore gate. Backup restoration remains a separate prerequisite before media migration, Auth/MFA migration, or cutover.

If the hosting account does not provide a way to create a disposable database or restore into it, do not rehearse by overwriting Stage. Report that the restore test is blocked by the available account interface; keep the backup as unverified and continue only with non-destructive checks.

## 5. Read-only baseline from the verified Stage database

The following baseline was observed in the user's actual read-only verification output:

- Database: `mahgoldi_mahgold_stage`
- PostgreSQL: `13.23`
- Database owner: `mahgoldi_mahgold_stage`
- Relations in `public`: 12 tables and 2 sequences
- Relations in `mahgold_private`: 16 tables, 5 sequences, and 1 view
- Private routines: 24
- All counted relations and routines are owned by `mahgoldi_mahgold_stage`
- Expected core objects from migrations 001–021 were present
- Runtime API has USAGE but no CREATE in `public` and `mahgold_private`
- PUBLIC has no CREATE on `public`
- `pgcrypto` is absent; PostgreSQL core SHA-256 and UUID checks pass

This is a structural baseline only. It does not assert that business data has been backed up or that a restore has succeeded.

## 6. Completion criteria

Mark the backup as **taken** only after a complete database-level export file has been saved and its non-empty size recorded.

Mark the backup as **restore-tested** only after a restore into a separate disposable database succeeds and the read-only structural checks pass.

Until then:
- Do not start media migration from Supabase Storage.
- Do not migrate customer authentication or MFA records.
- Do not point the Stage API at this database for live integration.
- Do not perform production cutover.

## 7. Next stage after restore test

After a verified backup and successful isolated restore:
1. Inspect the current API implementation and environment-variable contract.
2. Plan media migration from Supabase Storage without deleting the source objects.
3. Wire the Stage API to the verified Stage database using the least-privilege runtime role.
4. Run Stage-only integration and security tests.
5. Keep payment disabled and Production unchanged until the user explicitly approves a separate cutover plan.
