# Stage 58 — Stage Host Runtime Compatibility Gate

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **IMPLEMENTED IN SOURCE; CI VALIDATION PENDING**

## Finding

The host Sharp diagnostic previously accepted any Node.js major version 20 or newer, while the Stage API package declares `node >=22.23.0`. It also allowed Linux x64 CPU feature detection to remain unknown when `/proc/cpuinfo` could not be read. An unknown libc family was already rejected, but the Node and CPU gates were not aligned with the actual deployment contract.

## Changes

- Added `migration/api-v2/host-runtime-compat.js` as a pure compatibility gate.
- Updated `sharp-host-smoke.js` to call the shared gate before attempting image processing.
- Added `migration/api-v2/host-runtime-compat.test.js` with seven Node built-in tests.
- Enforced Node.js 22.23.0 or newer, matching `package.json`.
- On Linux x64, require positively detected SSE4.2 support.
- On Linux x64, require glibc >= 2.28 or musl >= 1.2.5; reject unknown libc family/version.
- Accept both two-part and three-part libc version strings because runtime diagnostics may report either form.
- Preserve the existing synthetic Sharp pipeline test, private output mode check, and temporary directory cleanup.

## Validation scope

The new tests cover:
1. Minimum accepted Node/glibc/SSE4.2 baseline.
2. Rejection of Node versions below 22.23.0.
3. Rejection of malformed or unknown Node version.
4. Rejection of absent or unknown SSE4.2.
5. glibc minimum and newer version acceptance.
6. musl minimum and below-minimum rejection.
7. Unknown Linux x64 libc rejection and non-Linux-x64 behavior.

The changes are committed to the development branch. PostgreSQL 13 CI run 769 and browser E2E run 49 were started for the current head; their final conclusions must be recorded after completion. No test result is claimed here before CI finishes.

## Safety boundary

This improves the diagnostic's ability to reject an incompatible cPanel host. It does not establish the actual cPanel OS, architecture, libc, CPU flags, installed native modules, or filesystem behavior. The diagnostic must still be run in the actual isolated Stage cPanel environment after explicit Stage-only authorization.

No cPanel application was installed/restarted. No DNS, Cloudflare, secrets, database, production route, published storefront, or customer data was changed or accessed.
