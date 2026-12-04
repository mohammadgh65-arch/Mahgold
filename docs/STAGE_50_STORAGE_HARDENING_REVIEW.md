# Stage 50 — media storage hardening source review

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Scope: read-only source review; no host, database, Cloudflare, DNS, secrets, or production changes.

## Reviewed implementation

- `migration/api-v2/media-upload.js`
- `migration/api-v2/media-upload.test.js`
- `migration/api-v2/media-router.js`
- `migration/api-v2/media-read-router.js`
- `migration/api-v2/media-admin-router.js`
- `migration/api-v2/package.json`

## Controls verified in source

1. Upload accepts only JPEG, PNG, and WebP signatures; SVG, GIF, HTML, and unknown formats are rejected.
2. Default input limits are 8 MiB, 6000×6000 dimensions, and 24 million pixels. The upload route also enforces an 8 MiB Busboy file limit.
3. Image data is decoded and re-encoded through Sharp as a single-frame WebP derivative, constrained to 2400×2400 without enlargement. EXIF/XMP/IPTC metadata is not copied.
4. Client filenames are not used as object paths. Object keys are generated with a server-side UUID and a fixed `.webp` extension.
5. The storage path and web root must be absolute; storage must be outside the web root. The implementation rejects a symlink at the storage directory itself, resolves real paths, and applies directory mode 0700.
6. Temporary upload/normalized files are created with exclusive creation and mode 0600. Published media objects are mode 0600. Failure paths attempt to remove temporary and partially published files.
7. Public media reads require a database-approved public metadata record, a strict UUID/WebP key, matching file size, and a no-follow file open where supported. Responses set `nosniff`, a restrictive CSP, immutable caching, and no byte ranges.
8. Admin upload requires an authenticated administrator, CSRF validation, and scoped MFA step-up. Admin delete requires authenticated admin, CSRF, and a step-up proof. Database tombstoning blocks public reads before filesystem unlink; failed unlink is surfaced as cleanup pending.
9. Upload audit metadata is recorded through a database function. If that operation fails after the file has been written, the route attempts to remove the saved object.
10. The package has a dedicated `diagnose:sharp-host` smoke test. The documented CI run 584 validated the pipeline on its GitHub runner only, not on cPanel.

## Existing automated coverage observed

The media upload tests cover format/signature validation, malformed headers, byte/pixel limits, random object names, required storage configuration, private file permissions, cleanup of incomplete uploads, storage/web-root separation, file-based validation, and re-encoding that strips metadata and trailing payload.

The media read and admin route test files are present. This review did not execute a new CI run; previously recorded CI results remain limited to their documented commit and runner.

## Remaining risks and external gates

- **Host filesystem is unverified:** cPanel ownership, directory permissions, symlink/parent-directory controls, disk and inode quotas, filesystem semantics, and actual storage path still require an isolated Stage host inspection.
- **Sharp/libvips is not host-certified:** run `npm run diagnose:sharp-host` in the actual isolated cPanel Node 22.23 Stage app before enabling uploads. CI is not a substitute.
- **Backup/restore is not proven:** media files and their database metadata must be included in a consistent backup/restore procedure. A successful DB-only backup is insufficient.
- **Orphan reconciliation needs an operational policy:** interrupted uploads, failed metadata writes, and failed deletes can leave private files. Define and test a conservative reconciliation/cleanup process before production media migration; never delete files based only on age without checking database references.
- **Capacity and retention are unverified:** establish safe disk/inode thresholds, monitoring, backup retention, and restore capacity on the host.
- **Public media caching is immutable:** if an object is replaced, use a new UUID key; do not overwrite an existing key.

## Stage 50 disposition

**Source-side controls reviewed; host-side hardening remains open.** No deployment, migration, database execution, or production switch is authorized by this report. Next safe work is to prepare and test the backup/restore and media-reconciliation design against disposable PostgreSQL 13 and temporary filesystem fixtures. Actual host validation remains gated on authorized isolated Stage access.
