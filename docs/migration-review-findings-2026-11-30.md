# Migration review findings — 2026-11-30

Scope: read-only review of the two pending migrations and current production order triggers. No SQL was applied and no production data was changed.

## Findings

### 1. Payment-status gate and lifecycle trigger are intentionally separate, but the current lifecycle contains a dead transition

The live trigger `mahgold_block_unverified_paid_status` rejects every update whose new status is `paid`. The lifecycle trigger also lists `paid → processing`, but no order can newly reach `paid` while the payment gate is enabled. This is safe while payment is disabled, but the `paid → processing` branch is dormant and must not be interpreted as a payment test.

**Release condition:** keep the payment gate enabled. Do not test or manually set `paid`; when a gateway is implemented, payment verification must be a separate trusted server-side flow and this gate must be revised only with explicit payment-readiness approval.

### 2. Live lifecycle includes pending → payment_failed

The currently installed status-transition trigger allows:
- `pending → awaiting_payment | cancelled | payment_failed`
- `awaiting_payment → cancelled | payment_failed`
- `paid → processing` (currently blocked by the independent payment gate)
- `processing → shipped`
- `shipped → completed`

Treat this exact live trigger definition as the source of truth when writing regression tests. The RLS migration does not change this trigger.

### 3. Paid-order immutability is layered

The live `guard_paid_order_archive_only` trigger compares the old/new order row after excluding archive/deletion audit fields and `updated_at`; it rejects changes to other fields for a basic admin when the old status is `paid`. The RLS migration separately replaces the admin policy predicates with AAL2-aware `zarin_is_admin()`.

**Test requirement:** in a disposable database, verify both the RLS denial for non-AAL2 users and the trigger denial for attempts to edit paid-order financial/status fields. Test allowed archive-only updates separately.

## Migration assessment

- Category constraint migration: reviewed against the live category list; preserves existing categories and adds `نیم ست`.
- AAL2 policy migration: policy names and tables were previously compared with live policy metadata. It changes admin authorization predicates and leaves customer ownership/public-read policies in place.
- Neither migration has been applied to production. Production migration history does not contain these versions.

## Next safe step

Run the regression checks only in a separate database. The current free-project quota blocks creation of that database; do not pause/delete existing projects or use the production-connected Cloudflare preview for writes.
