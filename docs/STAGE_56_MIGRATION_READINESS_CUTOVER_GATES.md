# Stage 56 — Migration Readiness and Cutover Gate Assessment

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Disposition: **NOT READY FOR PRODUCTION CUTOVER**

## Executive determination

The independent backend has substantial source-level implementation and isolated CI coverage, including PostgreSQL 13 migration tests, API/browser tests, data reconciliation, and a synthetic paired database/private-media restore rehearsal.

That evidence is not equivalent to a deployed staging acceptance test or a production recovery proof. The independent backend must not replace the live storefront backend, and no DNS, Cloudflare, Supabase, cPanel, secret, or production setting may be changed on the basis of repository CI alone.

## Gate matrix

| Gate | Evidence available | Status |
|---|---|---|
| PostgreSQL 13 schema and migration compatibility | Disposable PG13.23 CI, including non-superuser migration path | CI verified; host not verified |
| API contract and security regression | Automated unit/integration tests and source review | CI/source verified; live assessment open |
| Browser admin/payment-safety regression | Isolated Chromium workflow | CI evidence exists; latest run must be checked for final conclusion |
| Data import/reconciliation | Stage 53 deterministic engine and synthetic tests | Synthetic only; authorized sanitized source export absent |
| Controlled import rehearsal | Stage 54 import protocol and identity/sequence requirements | Design recorded; source-to-target mapping not verified |
| Paired database/private-media restore | Stage 55 synthetic PostgreSQL 13 + temporary filesystem rehearsal | CI synthetic path passed in PostgreSQL run 761; real backup/host restore not proven |
| Private media host storage | Source hardening review and CI Sharp smoke test | cPanel path, permissions, quotas, Sharp/libvips unverified |
| Separate deployed Preview | No verified isolated Preview URL/host | Blocked |
| Customer/admin authentication on deployed host | Source and isolated tests only | Blocked pending isolated host and provider setup |
| TLS, reverse proxy, Passenger and environment provisioning | Requirements inventoried; no live host inspection | Blocked |
| Backup retention, off-host copy, key recovery, RPO/RTO | Existing DB-only backup reviewed; policy not approved | Blocked |
| Production parity of catalog/content/media | No fresh authorized export or full restore | Blocked |
| Payment gateway | Explicitly disabled | Must remain disabled |
| Owner approval for production switch | Not granted in this phase | Required |

## Non-negotiable pre-cutover sequence

1. Provision a separate isolated Stage host and database without pointing it at production or Supabase.
2. Verify Node.js 22.23+, Passenger/app-root routing, local-only PostgreSQL access, TLS/reverse-proxy behavior, environment injection, and health/readiness endpoints.
3. Verify private media storage outside the web root, filesystem ownership/modes, symlink protections, disk/inode headroom, and Sharp/libvips on that Stage host.
4. Approve backup frequency, retention, off-host destination, encryption-key custody/recovery, and measurable RPO/RTO.
5. Produce an authorized sanitized export containing only the five permitted business datasets. Exclude all orders, customers, auth/session/MFA, payment, and reservation data.
6. Verify source-to-target schema mapping, including exact types/defaults/nullability/FKs and identity preservation for `market_quotes`.
7. Perform a real-data rehearsal only in the isolated Stage environment after separate authorization; reconcile all catalog rows and media hashes.
8. Complete a coordinated database + private-media backup and restore on Stage, including elapsed-time evidence and rollback/cleanup.
9. Run deployed Preview browser E2E, API health/read paths, admin workflows, and payment-disabled checks without changing the published storefront.
10. Review the evidence and obtain explicit owner approval for any production connection switch. Production changes must be a separate, reversible change plan.

## Explicitly prohibited during this assessment

- No merge to `main`.
- No edits to the published storefront or its visual design.
- No Supabase export, live DB mutation, or customer/order/auth data access.
- No Cloudflare, DNS, cPanel, secrets, TLS, or production API changes.
- No media transfer from the live store.
- No payment activation or paid-order state transition.

## Exit criteria

Stage 56 is complete as a **readiness assessment**, not as a deployment. The result remains NOT READY until every blocked gate above has fresh, independently verifiable evidence and the owner explicitly approves the separate production change plan.

## Current conclusion

Repository-level engineering and synthetic CI work may continue on `mahgold-independent-backend-migration`. Production cutover remains blocked. The live Mahgold storefront and its current backend must remain untouched.
