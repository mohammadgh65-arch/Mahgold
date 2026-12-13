# Stage API deployment readiness — cPanel Node.js 22.23

Status: source packaging is corrected and CI has validated the lockfile installation. Deployment remains blocked pending actual cPanel runtime compatibility, isolated image processing, live Stage-root/environment inspection, hostname isolation, and a restore-tested recovery path. This document does not authorize deployment.

## Verified host facts from the project handoff

- cPanel Node.js application: `mahgold-api-stage`
- Application root: `/home/mahgoldi/mahgold-api-stage`
- Startup file: `app.js`
- Node.js runtime shown in cPanel: `22.23`
- Stage hostname: `stage.mah-gold.ir`
- API hostname reserved for the project: `api.mah-gold.ir` (do not assume it is isolated from Production without verification)
- PostgreSQL: local host `127.0.0.200:5432`, PostgreSQL 13.23
- Database: `mahgoldi_mahgold_stage`
- Runtime DB role: `mahgoldi_mahgold_api`

These are handoff facts, not a live read of cPanel. The current contents of the host application root and its live environment have not been inspected through an authorized host connector.

## Source package and CI state

- `migration/api-v2` is the API package root and contains its own `package.json`.
- The package includes a local `site-content-bridge.js`; the app serves this packaged copy rather than reaching outside the API directory.
- `package.json` requires Node `>=22.23.0`.
- `package-lock.json` is present, npm lockfileVersion 3, and pins Sharp `0.34.5` plus its optional platform packages.
- CI uses `npm ci --no-audit --no-fund`; the handoff reports the PostgreSQL 13 / Node 22.23 workflow passed.
- A host-only diagnostic command, `npm run diagnose:sharp-host`, has been added. It does not start the API, read environment secrets, connect to PostgreSQL, access the network, or use customer media. It creates a synthetic image in memory, passes it through the real `persistImageStream` pipeline, checks the WebP result and private file permissions, then deletes its temporary directory.

- The diagnostic is also executed in CI from the API package root. GitHub Actions run [584](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47227872663) passed both jobs. Its Ubuntu runner reported Node 22.23.0, Linux x64, glibc 2.43, SSE4.2 present, Sharp 0.34.5, libvips 8.17.3, PNG input and WebP output available; the real media pipeline produced a 96×64 WebP (504 bytes) with mode 0600 and confirmed storage isolation. This proves the package and smoke test work on that CI runner only; it is **not** evidence about the cPanel host.

The lockfile is no longer absent. The earlier statement in this readiness document claiming otherwise was stale and is superseded by this section.

## Sharp / libvips compatibility gate

The pinned Sharp release is `0.34.5`. Its published prebuilt Linux x64 binary requires:
- Linux x64 CPU with SSE4.2.
- glibc 2.28 or newer, or musl 1.2.5 or newer.
- Node-API v9, supported by Node.js 22.23.

The lockfile contains the Linux x64 Sharp and libvips optional packages, but that does not prove that the cPanel host matches the OS, CPU, and libc requirements. The host OS family, architecture, libc family/version, and CPU feature support are currently unknown. Do not infer them from the Node version.

### Required isolated test

After explicit approval for a Stage-only test, install the package in an isolated disposable location that is not the published web root and is not the current production application. Run the package diagnostic command `npm run diagnose:sharp-host` in the cPanel Node 22.23 environment before starting/restarting the Stage API.

A passing result must report:
- Node version, OS platform, architecture, and glibc runtime version when available.
- Sharp and bundled libvips versions.
- PNG input and WebP output codec availability.
- Successful decoding and WebP re-encoding through the actual `persistImageStream` implementation.
- Output dimensions, file size, and mode `0600`.
- Storage outside the synthetic web root, with no leftover temporary files.

The test uses only generated synthetic pixels, temporary directories under the OS temp directory, and no DB, API listener, environment secrets, public hostname, or customer data. A nonzero exit, missing native binding, unsupported libc, missing codec, or any mismatch is a hard stop. Do not attempt a source build or install system packages on shared hosting as an unapproved workaround.

If the host is older than the prebuilt binary baseline, stop and evaluate an explicitly compatible Sharp release or a separately isolated image-processing design. Do not change Sharp version or lockfile speculatively.

## Required deployment layout (not yet installed)

The contents of `migration/api-v2/` must become the contents of:

`/home/mahgoldi/mahgold-api-stage/`

Therefore the resulting application root must contain `app.js`, `package.json`, `package-lock.json`, all route/module files, admin HTML/CSS/JS assets, and the packaged `site-content-bridge.js` at the same directory level. Do not copy the repository root `index.html`, Cloudflare Pages files, migrations, tests, or production storefront assets into this Node application root.

Startup file remains `app.js`. Install dependencies from the package root using the committed lockfile; prefer `npm ci --no-audit --no-fund` where the cPanel environment permits it. Do not upload a local `node_modules` tree from another OS or architecture.

## Blocking items before any restart

1. **Sharp/native runtime not host-verified.** Run the isolated diagnostic described above in the actual cPanel Node 22.23 runtime. CI on a different runner is not host proof.
2. **No live cPanel filesystem inspection.** Confirm the current application root contents before replacing any file. Preserve a copy of the existing Stage app first; never touch Production.
3. **Environment values not verified.** Configure required values only in cPanel's Stage application environment, using the exact role and secret contract in `docs/STAGE_API_HOST_ENVIRONMENT_CONTRACT.md`. Never paste secrets into chat or GitHub.
4. **API hostname isolation not proven.** Do not point Cloudflare Pages Preview or the storefront at `api.mah-gold.ir` until DNS/proxy routing and database isolation are independently confirmed.
5. **Restore path not proven.** The Stage backup has not passed a real restore test. Resolve the phpPgAdmin import limitation or establish and test a separate safe restore path before media migration, Auth/MFA bootstrap, or API cutover.

## Passenger client-IP handling

The API intentionally keeps Express `trust proxy` disabled. Its rate-limit middleware disables only express-rate-limit's diagnostic for the presence of `X-Forwarded-For`; it does not consume that header. Customer/admin OTP and MFA audit metadata and both general/API-media rate-limit keys use `client-ip.js`: by default the direct socket peer, or (only when `MAHGOLD_TRUST_PASSENGER_IP_HEADER=1`) the validated `!~Passenger-Client-Address` header supplied by Passenger. The rate-limit key is normalized by the direct `ipaddr.js` dependency: IPv4-mapped IPv6 addresses collapse to IPv4 and IPv6 addresses are grouped by /56. This avoids depending on an `ipKeyGenerator` export that is not available in the pinned `express-rate-limit` 7.5.1 package. Invalid/multiple header values fall back to the socket peer. The header opt-in must remain off until a Stage-only request confirms Passenger overwrites/supplies it and direct access to the Node listener is not exposed. Never enable `TRUST_PROXY=1` as a workaround.

## Browser E2E evidence (development branch)

- Isolated Chromium workflow run 22 passed 4/4 browser tests for the actual API process and independent admin UI. The test runner uses mocked browser API responses and a deliberately unreachable test DB URL; it is not a cPanel Preview test and does not verify host-specific runtime, real MFA, or real database behavior.
- The same commit's PostgreSQL 13 / Node workflow run 751 passed both jobs. These results validate source/CI behavior only and do not clear any host deployment gate.

## Required checks after a separately approved Stage-only installation

- Start the Stage Node app only after all pre-start gates pass; confirm `/api/health`.
- Confirm DB readiness at `/api/ready`; a 503 is a stop condition.
- Verify runtime DB identity is `mahgoldi_mahgold_api` and it cannot create objects, assume the owner role, or change paid order state.
- Verify administrator login requires username + password + fresh TOTP (or a one-use recovery code); after successful login, the same administrator session grants access to all existing admin modules. Continue to require CSRF and session validation. There is no per-operation MFA step-up endpoint, prompt, scope, or token.
- Confirm payment remains disabled and no customer/order data was imported.
- Run the image normalization smoke test before enabling media storage or public reads.
- Do not change the published store, Production API, main branch, or Cloudflare production routes.

## Current admin authentication policy (2026-12-13)

- Administrator MFA is required only during initial login: username + password + fresh TOTP, with recovery-code fallback.
- The authenticated administrator session is shared across the existing admin dashboard, catalog, orders, customers, site-content, and media workspaces.
- Per-operation MFA step-up has been removed from the active admin API and the inventory/order/shipment operations. Do not reintroduce step-up checks in deployment verification or UI flows.
- Customer email OTP is unchanged. CSRF, session validation, logout, and login MFA remain required.
- Exact source commit `4b9892c35258275a51af0c0cd3312cfd419e25b7` passed PostgreSQL 13 workflow run #1325 (Node tests 302/302) and browser/payment-safety E2E run #751 (10/10). These are CI results, not Stage deployment evidence.
- The `mahgold-stage-deployment` artifact from run #1325 is 91,435 bytes (SHA-256 `db04c59ea7b0d2a75d76a1d36133dbc1007b188778eacd75ce02ee7c2bca597c`). It is a build artifact only and has not been installed on cPanel.

## Current decision

**Do not install, restart, or deploy yet.** The source package and lockfile are present and CI validation is reported successful. Sharp's cPanel compatibility is not proven until the host-specific isolated diagnostic passes. The live application root, environment, hostname isolation, and restore procedure also remain unresolved. No host, database, DNS, Cloudflare, or Production change is authorized by this document.
