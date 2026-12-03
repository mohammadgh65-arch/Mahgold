# Stage API deployment readiness — cPanel Node.js 22.23

Status: source packaging corrections prepared; deployment is still blocked pending reproducible dependency installation and host-side verification. This document does not authorize deployment.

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

These are handoff facts, not a live read of cPanel. The current contents of the host application root have not been inspected through an authorized host connector.

## Source package corrections on the migration branch

- `migration/api-v2` is the API package root and contains its own `package.json`.
- The API previously served `site-content-bridge.js` from two directories above `__dirname`, which would break if only the API directory were copied into the cPanel application root.
- A branch-local copy of the canonical root bridge is now included at `migration/api-v2/site-content-bridge.js`; `app.js` serves the local packaged copy.
- CI compares the packaged bridge byte-for-byte with the canonical repository-root copy.
- `package.json` now requires Node `>=22.23.0`.
- The workflow's Node runtime was changed from Node 20 to Node 22.23.0 to match cPanel's stated runtime. The corresponding CI run must pass before packaging is considered validated.

## Required deployment layout (not yet installed)

The contents of `migration/api-v2/` must be the contents of:

`/home/mahgoldi/mahgold-api-stage/`

Therefore the resulting application root must contain `app.js`, `package.json`, all route/module files, admin HTML/CSS/JS assets, and the packaged `site-content-bridge.js` at the same directory level. Do not copy the repository root `index.html`, Cloudflare Pages files, migrations, tests, or any production storefront assets into this Node application root.

Startup command: `npm start` (cPanel's configured startup file remains `app.js`).

## Blocking items before any restart

1. **Dependency lockfile is absent from the branch.** No `package-lock.json` exists in `migration/api-v2/`. The current CI runs `npm install`, which resolves dependency ranges at run time; this is not a reproducible release artifact. Generate and review a lockfile using Node 22.23/npm on the target-compatible environment, then switch deployment/CI installation to `npm ci`.
2. **Native Sharp compatibility is not host-verified.** CI dependency installation is not proof that the cPanel host has a compatible prebuilt Sharp binary or required OS libraries. Verify installation and image processing in the isolated Stage app before enabling media routes.
3. **No live cPanel filesystem inspection is available.** Confirm that the current application root contains only the intended Stage API package before replacing any file. Preserve a copy of the existing Stage app first; never touch Production.
4. **No Stage API environment values have been verified or changed.** Configure required values only in cPanel's Stage application environment, using the exact role and secret contract in `docs/STAGE_API_HOST_ENVIRONMENT_CONTRACT.md`. Never paste secrets into chat or GitHub.
5. **No isolated Stage hostname has been proven for the new process.** Do not point Cloudflare Pages Preview or the storefront at `api.mah-gold.ir` until DNS/proxy routing and database isolation are independently confirmed.

## Required pre-cutover checks

After a separately approved Stage-only installation:
- Start the Stage Node app and confirm process liveness at `/api/health`.
- Confirm DB readiness at `/api/ready`; a 503 means stop and inspect logs privately.
- Verify the runtime DB identity is `mahgoldi_mahgold_api` and that it cannot create objects, assume the owner role, or change paid order state.
- Verify admin routes require password + fresh TOTP, CSRF, and scoped MFA step-up where applicable.
- Confirm payment remains disabled and no customer/order data was imported.
- Run a real image normalization smoke test before enabling media storage or public reads.
- Do not change the published store, Production API, main branch, or Cloudflare production routes.

## Current decision

**Do not restart or deploy yet.** The source package path issue is fixed, Node 22.23 CI passed, and the lockfile is committed and validated with `npm ci`. However, Sharp/native libvips compatibility and image normalization remain unverified on the actual cPanel host; the exact Stage application root and environment have not been inspected live. The independent backup/restore limitation also remains open. These host and recovery gates must be resolved before installation is safe.
