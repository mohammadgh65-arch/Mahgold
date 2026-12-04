# Stage 53 — Data migration and reconciliation harness

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Scope: offline, synthetic-data-only implementation. No Supabase export was read, no production data was accessed, no database was changed, and no media files were copied.

## Implemented

- `migration/api-v2/data-reconciliation.js`: pure Node.js reconciliation module; it has no database, filesystem, network, or environment-secret dependencies.
- `migration/api-v2/data-reconciliation.test.js`: Node built-in tests using synthetic Persian catalog/settings/content fixtures and synthetic media hashes.
- The module accepts only the five approved business datasets:
  - `categories`
  - `products`
  - `market_quotes`
  - `store_settings`
  - `site_content`
- Any unrecognized dataset is rejected. Explicitly excluded order, checkout, identity, session, MFA, guest-scope, and rate-limit datasets are rejected if supplied.
- Each dataset is reconciled by its declared stable key (`id`): row counts, missing IDs, extra IDs, duplicate IDs, and field-level record differences are reported. JSON object key order is normalized, while value and type differences remain significant.
- Media manifests are checked by safe relative object key, SHA-256, and byte size. Missing, extra, duplicate, malformed, unsafe-path, and changed objects are surfaced; nothing is automatically deleted.

## Safety and migration rules

1. Preserve product/category UUIDs where the source/target schema permits.
2. Preserve product pricing fields, inventory, active state, attributes, and image references as source values; do not calculate or refresh prices during data copy.
3. Preserve quote source and observation timestamps. Live quotes must be independently refreshed from the approved provider after cutover; old quotes are not treated as fresh.
4. Preserve singleton store settings and site-content records.
5. Do not import orders, order items, order-status history, reservations, audit events, customer carts, Supabase auth users/credentials, OTPs, sessions, MFA factors, recovery codes, or guest tokens.
6. Do not automatically delete orphan media. Produce an exception list for owner review.
7. Never copy Supabase Storage URLs into the final independent catalog; media objects must be copied to approved private storage and references rewritten through a separately verified mapping.
8. Keep payment disabled and keep all target operations on disposable Stage/CI databases until explicit owner approval.

## Test coverage

The synthetic suite covers:
- successful five-dataset + media reconciliation;
- missing, extra, and changed records;
- rejection of order and auth/session datasets;
- rejection of unknown dataset names;
- duplicate primary-key rejection;
- stable comparison independent of JSON object key order;
- media hash/size mismatch and orphan detection;
- unsafe media path, malformed hash, invalid size, and duplicate object rejection;
- empty dataset behavior; and
- a static guard against network/database/environment-secret coupling.

The tests are included in the existing `npm test` command through Node's built-in test discovery. Fresh CI results must be checked before claiming the implementation passes.

## Known limitations / remaining work

- This harness does not connect to Supabase or PostgreSQL and does not perform import, export, or writes.
- No current source export or actual media object manifest was available in this step; all fixtures are synthetic. Counts from the earlier read-only inventory (21 products, 6 categories, 7 market quotes, one settings row, one content row) are planning inputs, not freshly revalidated source data.
- The market quote source schema uses an identity key. Retaining source IDs requires a reviewed import procedure using `OVERRIDING SYSTEM VALUE` followed by sequence synchronization; this harness only compares IDs.
- The actual source-to-target mapping, media URL-to-private-object mapping, MIME/content validation, and byte-level copy verification require a separately authorized isolated export and temporary filesystem.
- Site-content media references may be nested or embedded in structured content. A source-specific extractor and explicit reviewed URL rewrite map are still required before any import.
- Database foreign-key and semantic invariants must be tested on a disposable PostgreSQL 13 target after mapping is finalized.

## Stage 53 disposition

**Offline reconciliation engine and synthetic tests are committed. Actual data migration remains blocked pending an authorized isolated source export and temporary media workspace.** No production readiness, data parity, or successful real-data migration is claimed.
