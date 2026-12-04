# Stage 60 — cPanel Passenger Operational Readiness Contract

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **SOURCE REVIEW COMPLETE; HOST READINESS UNVERIFIED**

## Objective and boundary

Define a safe, repeatable operational contract for a future isolated cPanel Stage application: Passenger ownership, Node runtime selection, application root and startup entry, filesystem access, private media placement, process restart, and rollback.

This is a repository/source review only. No cPanel account, host filesystem, Passenger configuration, Cloudflare setting, DNS record, environment variable, secret, database, or running process was accessed or changed. The published `mah-gold.ir` store remains out of scope.

## Repository facts verified

- The API package is under `migration/api-v2/`; its package name is `mahgold-independent-api`.
- `package.json` declares `main: app.js`, `start: node app.js`, and Node.js `>=22.23.0`.
- `app.js` obtains its listening port from `process.env.PORT` (fallback 3000 for local development), requires `DATABASE_URL`, and starts an Express server.
- The process handles `SIGTERM` and `SIGINT` with graceful HTTP server close and PostgreSQL pool shutdown; it has a bounded 10-second shutdown fallback.
- Sharp compatibility is gated by the Stage 58 diagnostic; CI success does not establish that the cPanel host has a compatible Node binary, CPU, libc, or libvips.
- Media upload code requires absolute storage and web-root paths, verifies that private storage resolves outside the web root, creates the storage directory with restrictive permissions, and publishes files with mode `0600`. Public media reads are separately disabled unless explicitly enabled.
- `stage:manifest` emits a sorted inventory and SHA-256 values only. It is not a ZIP/TAR archive and does not transfer or install files.
- Repository root inventory contains no checked-in `.htaccess` or Passenger-specific startup configuration. No Passenger directive or cPanel restart path can therefore be asserted from repository evidence.

## Required isolated Stage layout (target contract, not verified host facts)

| Item | Required Stage contract | Actual host status |
|---|---|---|
| cPanel application | Separate application named `mahgold-api-stage` | Unverified |
| Application root | Dedicated directory outside the published storefront document root; never point to `public_html` or the live store root | Unverified |
| Startup file | `app.js` in the API application root | Unverified |
| Node executable | cPanel-selected Node.js `>=22.23.0`; verify the executable used by Passenger, not merely shell default | Unverified |
| Working directory | API application root so relative imports and static admin assets resolve | Unverified |
| Dependencies | Install from the reviewed lockfile with `npm ci --no-audit --no-fund`; do not install into the live app | Unverified |
| Environment | Inject only Stage-specific variables through cPanel's protected app environment; never put values in source, Git, webroot files, logs, or chat | Unverified |
| Database | Empty Stage database and least-privilege Stage runtime role only | Unverified |
| Private media | Dedicated absolute path outside every public document root and outside the live store's media path | Unverified |
| Logs | Provider-managed or dedicated non-public logs; redact secrets, tokens, cookies, OTPs, and customer payloads | Unverified |

Do not copy a sample `.htaccess`, invent Passenger directives, or assume a path such as `/home/<account>/...` until the actual cPanel application interface and hosting-provider instructions establish the correct values. Passenger-managed applications are expected to receive their port from the host; do not hardcode a public port or bind a second listener.

## Passenger and startup verification checklist

Before any Stage-only start, an authorized operator must capture redacted evidence for all of the following:

1. Passenger is enabled for the account and its supported version/configuration is known.
2. The cPanel Node.js application entry identifies the dedicated Stage application root, startup file `app.js`, URL mapping, and selected Node runtime.
3. The Node executable/version reported from the actual Passenger application matches `>=22.23.0`; shell `node -v` alone is insufficient if Passenger uses a different binary.
4. The application's working directory resolves imports and the served admin HTML/CSS/JS assets from `migration/api-v2`.
5. The environment is attached to the Stage app only; no Production database URL, production origin, or reused production secret is present.
6. The app can read its reviewed source and dependencies, write only its designated non-public runtime/temp locations, and cannot write to the storefront document root.
7. The private media directory is outside the web root after canonical-path/symlink resolution, owned by the dedicated account identity, and has restrictive directory/file modes. Verify actual owner, group, ACLs, mount options, quota, and effective umask; source-level requested modes do not prove host enforcement.
8. Sharp/libvips smoke test passes inside the actual Passenger-selected Node runtime and writes only synthetic media into a disposable Stage temp directory.
9. `/api/health` and `/api/ready` are checked only after independently confirming the host and database identities. These endpoints alone do not prove isolation.
10. The exact Preview origin and proxy chain are confirmed before enabling any trusted-proxy or Passenger client-IP header setting.

## Private media and filesystem policy

- Keep application code, dependencies, private media, temporary upload staging, and public document root in distinct paths.
- `MAHGOLD_MEDIA_STORAGE_DIR` must resolve outside `MAHGOLD_WEB_ROOT`; never point either value to the live storefront's directory.
- Keep media public reads disabled until a separately reviewed Stage test explicitly authorizes them.
- Preserve the existing restrictive source behavior (directory mode `0700`, stored object mode `0600`); confirm ownership and effective permissions on the host rather than assuming `chmod` alone is sufficient.
- Do not use symlinks to bridge private media into the public document root.
- Check disk space, inode quota, backup coverage, and cleanup policy before synthetic upload testing. No customer or production media is part of the first rehearsal.

## Restart, stop, and rollback contract

- Preferred restart method: the cPanel Node.js application interface's documented restart action for the **Stage application only**, performed by the authorized owner after a reviewed Stage-only file transfer.
- A Passenger restart marker such as `tmp/restart.txt` is **not authorized or verified** for this host. Do not create it, touch it, or assume its location/semantics until the provider confirms the exact Passenger application root and restart mechanism.
- Do not use broad process-kill commands, restart all Passenger applications, restart Apache, or change account-wide runtime settings.
- Before a Stage restart: record the current Stage package manifest/hash, verify Stage database identity and payment-disabled configuration, and ensure the previous Stage package can be restored.
- After restart: verify the Stage process, health, readiness, database role, exact Preview origin, admin redirect, synthetic catalog, and disabled payment behavior. Stop immediately on any Production identity or customer data.
- Rollback: use cPanel to restore the previous Stage-only package and restart only that Stage application. If isolation is uncertain, stop/disable only the Stage app and remove the Preview-only origin so the Preview proxy fails closed. Never alter the published store, Production API, DNS, or Supabase as a rollback step.

## Deployment artifact limitation

The Stage 59 manifest is a file allowlist/integrity inventory, not a deployable archive. A future packaging step must create a reproducible archive from the reviewed allowlist, exclude secrets, environment files, tests, backups, and customer data, preserve required relative paths, and verify every transferred file against the manifest before install. No such archive or transfer is created by Stage 60.

## Explicitly unverified host facts

- Actual cPanel Passenger version, enablement, directives, and restart semantics.
- Actual Node runtime executable/version used by Passenger.
- Application root, startup file mapping, working directory, URL mapping, and document-root separation.
- Environment-variable injection and protected secret storage.
- Directory owner/group/ACL/mode/umask, symlink behavior, writable temp paths, quotas, and disk/inode capacity.
- Actual private media directory location and proof it is outside the public web root.
- Sharp/libvips compatibility in the actual Passenger process environment.
- Stage database identity, runtime role, connection isolation, proxy/TLS chain, and exact allowed Preview origin.
- Stage-only restart/rollback availability and whether a restart interrupts unrelated applications.

## Exit decision

**NOT READY TO INSTALL OR RESTART ON cPANEL.** The repository now defines the operational contract, but all host-specific checks remain unverified and require separately authorized Stage access. CI and source review cannot substitute for host inspection.

No `main`, published storefront, Production API, Supabase, Cloudflare, DNS, cPanel, secret, live database, customer record, or payment configuration was changed.
