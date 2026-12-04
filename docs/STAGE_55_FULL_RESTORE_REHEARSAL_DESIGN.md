# Stage 55 — Full Database + Private Media Restore Rehearsal

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **restore protocol and acceptance gates defined; no restore executed**

## Purpose

Prove that a backup can restore the independent backend's database and private media as one consistent recovery unit. A successful database-only restore is insufficient because product media metadata and private filesystem objects must agree.

This stage is limited to disposable PostgreSQL 13 CI and synthetic media fixtures. It does not authorize access to Supabase exports, production databases, Cloudflare, cPanel, live storage, customer records, or real backup artifacts.

## Existing evidence and known gaps

The Stage 51 review found:
- an encrypted scheduled database backup workflow with a seven-day artifact retention period;
- a PostgreSQL 13 compatibility restore workflow that excludes managed extensions and the Storage schema;
- no backup of the independent API's private `MAHGOLD_MEDIA_STORAGE_DIR`;
- no coordinated database/filesystem snapshot;
- no established RPO/RTO, long-term retention policy, or host-level restore proof.

The Stage 50 review found private media path, file-mode, upload validation, and cleanup controls in source, but cPanel ownership, quotas, Sharp/libvips, and actual host filesystem behavior remain unverified.

These are source/workflow observations, not proof of a complete operational backup.

## Recovery unit and consistency boundary

A valid independent-backend recovery set consists of:
1. PostgreSQL dump for the same declared snapshot boundary;
2. private media object archive from that same boundary;
3. a manifest binding both artifacts to a unique backup-set ID and recording creation time, tool versions, object count, byte totals, and SHA-256 digests;
4. encryption metadata sufficient for an authorized recovery operator, with the key kept outside the artifact and repository.

The database and media archive must not be captured at unrelated times. For the rehearsal, writes are frozen while the two synthetic components are generated. For a future live system, use a verified quiesce/maintenance window or a storage/database snapshot design with a documented consistency guarantee. A pair of sequential copies without a write barrier is not an atomic backup.

## Synthetic rehearsal procedure

1. Start a fresh disposable PostgreSQL 13 service and a fresh temporary private media directory in CI.
2. Apply only the reviewed independent-backend schema draft to that disposable database.
3. Insert synthetic catalog/settings/content fixtures only. Do not seed orders, customers, auth/session/MFA data, payment data, or secrets.
4. Create synthetic WebP-like opaque test payload files with deterministic names and known SHA-256/size values. These are integrity fixtures, not real product photographs.
5. Produce a database dump and private-media archive while the fixture write boundary is frozen.
6. Generate a redacted manifest with backup-set ID, component digests, object keys, sizes, and hashes. Do not include row payloads, user data, absolute host paths, or secrets.
7. Verify the archive before extraction. Reject absolute paths, parent traversal, duplicate object keys, symlinks, hard links, device nodes, and unexpected file types.
8. Restore into a second clean PostgreSQL 13 database and a second empty private directory. Do not restore over a non-empty target.
9. Verify database schema/constraints and fixture row counts. Recompute every restored media object's byte size and SHA-256.
10. Run the existing data-reconciliation engine against the synthetic source/restore manifests. All five permitted business datasets and media objects must match exactly.
11. Verify that every database-referenced media object exists and matches its manifest; report unreferenced files separately. Do not automatically delete orphans.
12. Run isolated API health and representative catalog/media-read smoke checks with payment disabled.
13. Destroy both disposable databases, temporary media directories, and plaintext dump/archive material after the test. Retain only non-sensitive pass/fail metadata.

## Mandatory negative tests

The harness must fail closed for:
- mismatched database and media backup-set IDs;
- corrupted database dump or media archive digest;
- object size/hash mismatch after extraction;
- missing referenced media object;
- unexpected extra object (reported as orphan, not silently deleted);
- traversal and absolute archive paths;
- duplicate archive entries;
- symlink/hard-link/device entries;
- extraction into a non-empty destination;
- interrupted restore or injected database restore failure;
- failed media extraction after database restore, proving the whole disposable target is discarded rather than treated as recovered;
- manifest with missing required fields, malformed hashes, invalid sizes, or duplicate keys.

## Restore acceptance criteria

A restore passes only when all are true:
- PostgreSQL 13 restore exits successfully and required schema objects/constraints are present;
- source and restored synthetic row counts match;
- all media references resolve to private files with matching SHA-256 and byte size;
- the restored media directory is outside the web root and restrictive permissions are retained;
- no archive entry escaped the intended restore directory;
- representative API health/catalog/media-read checks pass against the isolated restore;
- payment remains disabled and no order/customer/auth data was introduced;
- elapsed backup and restore durations, artifact sizes, and object counts are recorded without sensitive payloads;
- all disposable resources and plaintext temporary artifacts are cleaned up.

A successful CI rehearsal proves only the synthetic CI path. It does not prove cPanel filesystem semantics, off-host durability, encryption-key recovery, production RPO/RTO, or real backup recoverability.

## Operational gates still requiring owner/host decisions

Before a real independent-backend backup is enabled:
- choose and document RPO and RTO;
- approve backup frequency, retention, off-host destination, and encryption-key custody/recovery;
- verify available disk and inode capacity for both live media and restore workspace;
- verify cPanel ownership, restrictive permissions, symlink protections, and Sharp/libvips on an isolated Stage app;
- establish a coordinated database/media snapshot or write-quiescence procedure;
- perform an authorized restore to a separate empty Stage database and private media directory;
- record restore evidence and obtain explicit owner approval before any production cutover.

## Explicit non-actions

No Supabase export or backup artifact was downloaded or decrypted. No production or cPanel host was contacted. No Cloudflare, DNS, secret, database, or live filesystem setting was changed. No real media, customer, authentication, order, or payment data was accessed or copied.

## Disposition

**Stage 55 design is recorded; full restore is not yet proven.** Next engineering work is a synthetic CI harness for paired database/media manifests and safe archive extraction, followed by isolated PostgreSQL 13 restore verification. Host restore and production recovery remain separate authorization gates.
