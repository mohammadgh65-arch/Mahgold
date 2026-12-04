# Stage 61 — Reproducible Stage Deployment Archive

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **IMPLEMENTED IN SOURCE; CI VALIDATION PENDING**

## Objective

Turn the Stage 59 runtime allowlist into a reproducible, integrity-checked archive without adding runtime dependencies or touching any host. The artifact is for the isolated Stage app only; it is not a Production deployment package.

## Implementation

- `migration/api-v2/stage-package.js` builds an uncompressed POSIX USTAR archive using the host `tar` utility.
- It obtains the file allowlist and per-file SHA-256/size values from `stage-deploy-manifest.js`; it does not independently discover or broaden the runtime file set.
- Every source entry is checked with `lstat`; symlinks and special files are rejected.
- Files are copied into a fresh private temporary staging directory, rechecked against manifest size and SHA-256, assigned normalized 0644 file mode and epoch timestamps, and accompanied by `mahgold-deployment-manifest.json`.
- Archive entries are enumerated and compared exactly against the sorted allowlist plus manifest; absolute paths, traversal, extra entries, and missing entries fail closed.
- The archive is extracted into a separate temporary verification directory with ownership/permission restoration disabled. The extracted file set and every payload hash/size are verified before atomic rename to the requested output path.
- Output must be outside the source tree and must not already exist. Temporary staging/extraction data is removed on success or failure.
- The archive has deterministic metadata and is validated for reproducibility by building it twice from the same fixture and comparing archive SHA-256.
- No new npm dependency is introduced. Packaging requires a GNU-compatible `tar` executable in the build environment.

## CI integration

The isolated PostgreSQL 13 workflow builds `/tmp/mahgold-stage-deploy.tar` after the Stage manifest check and uploads it as a GitHub Actions artifact named `mahgold-stage-deployment`. This is a CI artifact only; it is not sent to cPanel or any server.

## Safety and limitations

- The manifest's static CommonJS dependency scan remains conservative: unsupported dynamic imports, computed `require`, native addons loaded indirectly, and files not referenced by its recognized patterns may need explicit allowlist support before packaging.
- The package contains source/runtime files and npm metadata, not `node_modules`; Stage installation must run `npm ci` on a verified compatible host from the included lockfile.
- The archive does not include environment variables, secrets, database dumps, media, customer/order/auth data, tests, backups, logs, or the published storefront.
- The packaging tool does not configure Passenger, extract on cPanel, start/restart a process, run migrations, or alter a database.
- cPanel tar implementation/version and actual host extraction support remain unverified. Do not upload or install this artifact until the Stage host has been separately verified and authorized.

## Validation

Tests cover deterministic archive hashes, exact allowlisted entries, extracted file integrity, output path restrictions, and refusal to overwrite an existing archive. CI results must be checked before declaring this stage validated.
