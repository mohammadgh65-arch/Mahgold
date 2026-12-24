# Stage Talasanj pricing activation runbook

Status: DRAFT — prepared for review; not installed on Stage.
Scope: `mahgoldi_mahgold_stage` only. No Production, main branch, live customer/order data, payment, DNS, or Supabase operation is part of this runbook.

## Approval basis and remaining limitation

The project owner explicitly approved the already-recovered 2026-12-04 backup snapshot as a temporary and limited basis for Stage activation on 2026-12-24.

The certificate records:
- Backup restore workflow: `47326331032`; selected backup run: `47269095546`.
- Recovered source-functions file blob SHA-1: `2cefc472923659365c4902839dc2b20f55099527`.
- Direct parity workflow: `51540641600`; 512 quote-trigger vectors and 512 product-trigger vectors; zero mismatches.
- PostgreSQL 13 test workflow: `51540641642`.
- The source snapshot is historical. This does not certify that Production source functions remained unchanged after 2026-12-04.

The database certificate is provisional, Stage-only, revocable, and cannot open the gate in any database other than `mahgoldi_mahgold_stage`. It does not auto-expire; no expiry duration was specified, so it remains active only until the owner revokes it or replaces it with a later certification.

## Required migration order

Assumption: baseline migrations 001–021 are already installed on Stage.

The consolidated installer is:

`migration/901_stage_install_022_049_REVIEW_ONLY.sql`

It contains the initial read-only preflight, the migrations below in order, the post-migration read-only preflight, and the final provisional certificate migration. It has a top-level guard for the exact Stage database and restricted non-superuser migration login. Prefer reviewing this consolidated file and executing it as one SQL submission rather than manually copying migration contents.

For manual review, the same migration order is:

`migration/041_stage_pricing_compatibility_preflight_read_only.sql`

If it raises `MAHGOLD_PRICING_PREFLIGHT_BLOCKED`, stop and investigate; do not continue.

Apply the following migrations in this order, each as a complete SQL submission:

1. `022_talasanj_observation_dedup_pg13_DRAFT.sql`
2. `025_admin_talasanj_handoff_pg13_DRAFT.sql`
3. `023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`
4. `024_admin_manual_quote_pg13_DRAFT.sql`
5. `044_admin_product_price_history_pg13_DRAFT.sql`
6. `045_admin_auto_pricing_pg13_DRAFT.sql`
7. `048_talasanj_provider_health_state_pg13_DRAFT.sql`
8. `030_admin_manual_quote_session_authorization_pg13_DRAFT.sql`
9. `032_admin_talasanj_handoff_session_authorization_pg13_DRAFT.sql`

Then run the read-only compatibility preflight again. Only if it passes, apply:

10. `049_stage_pricing_provisional_certification_pg13_DRAFT.sql`

The final migration performs its own strict preflight. It requires the complete quote/repricing/audit schema, restricted API privileges, the Stage database name, and mandatory Step-up MFA for manual quote and provider-handoff functions.

Migrations 030 and 032 were corrected in this branch: both require a fresh one-time `market_quotes.write` Step-up proof, persist the proof ID, and refuse to set `step_up_id` NOT NULL if any historical row lacks MFA evidence. They do not relax MFA. If legacy null proof rows exist, the migration stops for manual review.

## Pricing behavior preserved

- The automatic formula remains the recovered formula implemented in migrations 023 and 045.
- Only eligible automatic jewelry products are repriced by quote ingestion.
- Manual-priced products are not bulk-repriced or converted to automatic mode.
- The shared transaction advisory lock remains `mahgold:quote:talasanj:gold_18k`.
- Quote freshness remains five minutes, with the existing one-minute future tolerance.
- Manual quote override and provider-handoff HTTP endpoints remain blocked with `pricing_reconciliation_pending`; this task does not enable them.
- Administrator product changes continue to require a fresh Step-up proof.

## Scheduled Stage sync

The one-shot runner is `migration/api-v2/talasanj-sync-cron.js`; the Stage deployment manifest explicitly includes it.

The runner:
- Calls only `https://stage.mah-gold.ir/internal/market-quotes/gold-18k/sync` by default.
- Requires HTTPS and a bearer secret; it never embeds credentials in the repository.
- Reads the secret from `TALASANJ_SYNC_SECRET` or the protected file `/home/mahgoldi/.mahgold-stage-sync-secret`.
- Uses the PostgreSQL session advisory lock `mahgold:talasanj:sync-runner` to prevent overlapping cron invocations across app workers.
- Does not use an Express `setInterval`, and does not print provider payloads or secrets.

After the Stage package is installed and the protected secret file is created by the owner with mode 600, the cPanel Cron schedule can run once per minute using:

```bash
source /home/mahgoldi/nodevenv/mahgold-api-stage/22/bin/activate && cd /home/mahgoldi/mahgold-api-stage && node talasanj-sync-cron.js
```

Do not create the secret file from a chat command and do not paste the secret into GitHub, this document, or ChatGPT.

## Validation and release boundary

- CI must pass Node tests, PostgreSQL 13 migration/regression tests, the provisional-certificate/revocation test, and the Stage deployment manifest test.
- CI success is not a Stage installation.
- This branch/PR does not upload to the Stage FTP inbox, restart Passenger, or alter the Stage database.
- Stage installation, database migration execution, cron setup, and Passenger restart each require separate explicit owner approval.
