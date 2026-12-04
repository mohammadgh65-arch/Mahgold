# Stage 62 — Isolated Package Install and Runtime Rehearsal

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **IMPLEMENTED; ISOLATED CI REHEARSAL PASSED**

## Goal

Exercise the Stage 61 archive as an independently installable package in a fresh temporary directory. The rehearsal builds and extracts the package, checks its manifest and all file digests, installs dependencies from the included lockfile, loads Sharp/libvips, starts the extracted API against disposable CI PostgreSQL, and verifies health/readiness and independent admin static routes.

## Rehearsal flow

1. Build the archive using the Stage 59 manifest allowlist and Stage 61 packager.
2. Enumerate archive members; reject duplicates, unsafe paths, missing entries, or unexpected entries.
3. Recheck the archive SHA-256 before extraction.
4. Extract to a newly created temporary directory with ownership and permission restoration disabled.
5. Compare the embedded manifest exactly and verify every extracted file's regular-file status, size, and SHA-256.
6. Run `npm ci --no-audit --no-fund` inside the extracted directory. No existing project `node_modules` is reused.
7. Load Sharp, confirm its libvips version, and run a synthetic WebP encode through the extracted Sharp/libvips pipeline. The separate Stage 58 host compatibility diagnostic remains a repository-side check because it is not part of the production runtime allowlist.
8. Start the extracted `app.js` on loopback with synthetic Stage-only secrets and the disposable PostgreSQL 13 CI service.
9. Verify `/api/health`, `/api/ready`, the `/admin` redirect, admin HTML and JavaScript asset responses.
10. Stop the child process and delete the temporary extraction and installed dependencies. Preserve the verified archive at the requested output path so the CI artifact-upload step can publish it.

## Safety boundary

- Runs only in the GitHub Actions isolated PostgreSQL 13 service and ephemeral runner filesystem.
- Uses deterministic dummy secrets; does not load GitHub repository secrets, Talasanj credentials, email credentials, production DB URLs, or user data.
- Does not set media storage paths, enable public media reads, enable payment, or run database migrations.
- Does not access cPanel, Passenger, Cloudflare, DNS, Supabase, the published storefront, or Production.
- The readiness check proves only that the extracted process can execute `SELECT 1` against the disposable CI database. It does not prove a real Stage database identity or host network configuration.
- This is not a cPanel installation rehearsal and does not authorize deployment.

## Known scope

The smoke run validates process startup, basic database connectivity, Sharp/libvips loading, and selected admin static routes. It does not create schema objects, authenticate an administrator, send OTP/email, call Talasanj, upload media, exercise customer data, or enable payment. The CI database has only the disposable test schema created by the workflow.

## Exit criteria

CI must show successful clean `npm ci`, archive extraction/integrity checks, Sharp smoke, HTTP liveness/readiness, admin redirect/static asset checks, and clean process shutdown. Any failure blocks the package from being considered install-verified.


## CI findings to date

- A first run caught a package.json trailing literal escape introduced while adding the npm script; corrected and JSON parsing now succeeds.
- The first extracted runtime attempt incorrectly called the repository-only `sharp-host-smoke.js`, which is intentionally excluded from the runtime manifest. Replaced that assumption with a direct synthetic WebP encode through Sharp/libvips loaded from the extracted `node_modules`.
- The next run reached the admin HTML check and exposed a case-sensitive doctype assertion; the actual page correctly begins with lowercase `<!doctype html>`. The rehearsal assertion is being made case-insensitive. These were harness defects, not evidence of a Production or host failure.


A CI run confirmed the install rehearsal itself completed (clean `npm ci`, Sharp/libvips WebP encode, API health/readiness, admin redirect and static assets), but the upload step failed because the rehearsal cleanup also deleted its archive output. The cleanup was corrected to retain only the verified archive for the following artifact-upload step; the temporary extraction and installed dependencies are still removed.


## Verified CI result

PostgreSQL/Node workflow run `47388730028` completed successfully on commit `0fa2a613238c2be4f35f2d76e22a3c6e6381756f`.

- Both workflow jobs succeeded, including the PostgreSQL 13 non-superuser migration job.
- Clean install from the extracted archive: `npm ci` succeeded (94 packages installed).
- Extracted Sharp/libvips: Sharp loaded with libvips `8.17.3`; synthetic WebP encode succeeded.
- Extracted API: liveness 200, database readiness 200 against disposable CI PostgreSQL 13, admin redirect 302, admin HTML 200, admin JS 200.
- Archive: 34 members, 286,720 bytes, SHA-256 `e056036f8e83cd15d794c0b212f5d05f170c11155255a3f8d0689b97664ede32`.
- Artifact `mahgold-stage-deployment` uploaded successfully (66,791 bytes, seven-day retention).
- The rehearsal removed its temporary extracted installation and process. No production or host resource was accessed.

The run proves the packaged app can be clean-installed and started on the GitHub-hosted Linux runner against disposable CI PostgreSQL. It does not prove compatibility with the actual cPanel Passenger runtime or its filesystem, secrets, TLS, proxy, or database configuration.


## Stage 63 — Archive security hardening

The archive builder now parses the USTAR stream before extraction and accepts only regular-file entries. It validates header checksums, USTAR magic, octal sizes, safe relative names, unique paths, empty link targets, complete file payloads and the two-block tar terminator. It rejects symlink, hardlink, device, FIFO, directory, PAX/GNU extension, traversal, duplicate, corrupt and truncated entries. The Stage 62 install rehearsal runs the same preflight immediately before extraction. Unit tests cover representative malicious and malformed archives.

This preflight protects the extraction boundary; it is not a general-purpose parser for arbitrary TAR formats. The deployment builder intentionally emits only its narrow USTAR subset.
