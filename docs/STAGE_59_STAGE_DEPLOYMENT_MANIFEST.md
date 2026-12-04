# Stage 59 — Deterministic Stage Deployment Manifest

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **IMPLEMENTED; INITIAL CI FOUND A TEST-FIXTURE DEFECT, CORRECTED IN STAGE 60; REVALIDATION PENDING**

## Scope

Prepare a reproducible allowlist and integrity manifest for a future isolated cPanel Stage deployment. This stage does not create an archive or perform a transfer.

## Implementation

- Added `migration/api-v2/stage-deploy-manifest.js`.
- Added `migration/api-v2/stage-deploy-manifest.test.js`.
- Added `npm run stage:manifest`.
- Added a CI step to generate the manifest into the runner's temporary directory.
- Added deployment notes to `migration/api-v2/README.md`.

The generator begins at `app.js`, follows local CommonJS runtime dependencies, and includes the static admin UI assets explicitly referenced by the application. It also includes `package.json` and `package-lock.json`. The output is sorted and records each file's byte size and SHA-256 digest.

## Safety checks

- Requires Node engine declaration `>=22.23.0`.
- Requires npm lockfile version 3 and matching package name, dependency map, and Node engine.
- Rejects absolute paths, traversal, backslashes, empty path segments, symlinks and non-regular files.
- Excludes tests, E2E, fixtures, backups, uploads, `.git`, `node_modules`, environment files, logs and unrelated files not reachable from the runtime entrypoint.
- Does not read environment values or secrets.
- Does not copy or upload files and does not create an application archive.

## Important limitation

This is a deterministic file inventory and integrity manifest, not a deployable ZIP/TAR bundle. It does not establish cPanel Passenger configuration, host filesystem permissions, native Sharp compatibility on the actual host, or the identity of any Stage database. The actual Stage host remains uninspected and deployment remains unauthorized.

## Validation

The manifest generator has five Node built-in tests for safe paths, sorted file inventory and SHA-256, engine/lock mismatch, symlink rejection, and traversal rejection. Initial CI run 780 exposed an incomplete synthetic lockfile fixture: its root package entry omitted the required empty dependency map and Node engine metadata, causing three manifest tests to fail before reaching their intended assertions. The fixture was corrected in Stage 60; the next branch CI run must pass before Stage 59 validation can be called green.

## Safety boundary

No main branch, published storefront, Production API, Supabase database, Cloudflare configuration, DNS, cPanel, secrets, customer records, or payment settings were changed or accessed.


## Stage 61 follow-up — archive builder

Stage 61 adds `migration/api-v2/stage-package.js`, which packages exactly the Stage 59 manifest allowlist plus `mahgold-deployment-manifest.json`, rejects symlinks/special files and unsafe paths, verifies every extracted file hash, and emits a deterministic `.tar` archive. The CI workflow now uploads a seven-day `mahgold-stage-deployment` artifact. This does not install or deploy anything to cPanel. See `docs/STAGE_61_REPRODUCIBLE_STAGE_DEPLOYMENT_ARCHIVE.md`.
