# Stage 64 — Final Migration Readiness and Evidence Summary

Date: 2026-12-04
Branch: `mahgold-independent-backend-migration`
Verified code commit: `e70ce2ea74f390f900b9752c3fa85238d2c3f30a`

## Disposition

**Repository engineering and isolated CI validation through Stage 63: PASS.**
**Production cutover: NOT READY.**

This stage consolidates verified evidence and records the remaining external prerequisites. It does not deploy or authorize a Production switch.

## Verified evidence

### Package construction and extraction
- Stage 61 produced an allowlist-only deterministic USTAR archive with a SHA-256 manifest and extraction integrity checks.
- Stage 62 CI run `47388730028` passed both PostgreSQL/Node jobs.
- Clean install from the extracted archive installed 94 npm packages.
- Sharp/libvips 8.17.3 loaded from the extracted installation and completed a synthetic WebP encode.
- API liveness and readiness returned HTTP 200 against disposable CI PostgreSQL 13.
- Admin route checks: `/admin` HTTP 302; admin HTML and JavaScript HTTP 200.
- Archive had 34 members, 286,720 bytes; artifact `mahgold-stage-deployment` was uploaded with seven-day retention. Artifact availability is time-limited and must not be assumed after expiry.

### Stage 63 security checks
- USTAR header validation occurs before extraction and fails closed on unsupported member types, unsafe paths, duplicate names, invalid checksums, malformed sizes, incomplete payloads and missing terminators.
- Unit tests cover symlink, hardlink, device, traversal, duplicate entries, corrupt checksum and truncation.
- Manifest validates literal CommonJS external dependencies against `package.json` and scans included runtime files for selected high-confidence credential patterns.
- Node test suite: 236 passed, 0 failed.
- PostgreSQL 13 non-superuser migration job: success.
- CI run `47390211935`: success on the verified code commit.
- Chromium browser E2E run `47390211793`: 4/4 passed. Coverage includes admin entry redirect, failed login/MFA-gated content save, and payment endpoint remaining unimplemented/disabled.

## Scope and interpretation

These results prove the repository's synthetic CI workflow on its GitHub-hosted Linux runner. They do not prove compatibility with the actual cPanel Passenger installation or production infrastructure.

The credential scanner is heuristic and pattern-based, not a general-purpose secret detector. It will not identify every possible credential format or encoded secret. The dependency closure parser recognizes literal CommonJS `require()` calls and literal `path.join(__dirname,...)` references; computed/dynamic module loading, runtime-generated paths, or other asset-loading patterns require explicit review and allowlist coverage.

The USTAR validator intentionally supports the narrow format emitted by the project package builder; it is not intended as a general TAR extraction library. Extraction is still performed only in the disposable CI rehearsal.

## Outstanding cutover gates

1. Provision and independently verify a separate Preview hostname and isolated Stage API origin. Do not use `mah-gold.ir` as Preview.
2. Verify actual cPanel Node.js >=22.23.0, Passenger configuration, app root/startup file, environment injection, process lifecycle and restart/rollback method.
3. Verify Stage PostgreSQL endpoint and non-owner runtime role identity, privileges, connection limits and network isolation.
4. Verify private media storage outside the web root, ownership, permissions, quotas, Sharp/libvips compatibility and backup coverage.
5. Produce an authorized sanitized export of only the five approved datasets: categories, products, market_quotes, store_settings and site_content. Exclude all orders, customer/auth records, payment records and reservation/audit history.
6. Complete real-data import and exact reconciliation in isolated Stage, with stable IDs, constraints, sequences, and media object SHA-256/size checks.
7. Complete paired database + private-media backup and restore, including off-host encrypted retention, key recovery, and measured RPO/RTO.
8. Run deployed Preview browser E2E and API checks against the actual isolated host. GitHub-hosted CI is not a substitute.
9. Obtain explicit owner approval for a separately documented, reversible Production cutover plan.

## Explicit non-actions

No changes were made to `main`, the published storefront, Production database, Supabase project, Cloudflare production configuration, DNS, cPanel, host secrets, TLS, customer/order/auth data, or payment settings. No Production migration or switch was performed.

## Final recommendation

Treat the independent backend as **CI-validated and package-ready for a separately provisioned Preview**, not Production-ready. The next valid operational step is verification/provisioning of the isolated Stage host through an authorized hosting workflow. Do not install the package on the live application or repoint the published store.
