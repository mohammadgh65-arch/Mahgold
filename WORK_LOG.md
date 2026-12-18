# Mahgold Work Log

This is an append-only operational record. Record only actions supported by repository/CI/host evidence. Never infer deployment from a passing test.

## 2026-12-03 — Baseline reconstructed from repository and prior verified project history

- Read branch `mahgold-independent-backend-migration`; its pre-log HEAD was `136929c50d9aeb3577d41756e834be70b1debd19`.
- Last commit at baseline: `test(cloudflare): verify backend proxy fails closed`.
- Last known GitHub Actions run #419 was successful on the development branch. This is CI evidence only.
- Read `migration/README.md` and `migration/api-v2/README.md`. Both explicitly state staging/planning only and no production deployment.
- Confirmed the repository has no root `PROJECT_STATE.md`, `WORK_LOG.md`, or `TEST_REGISTRY.md` before this tracking system was added.
- Confirmed detailed implementation history exists in `migration/api-v2/README.md`; preserve it as the stage-by-stage technical record rather than copying and fragmenting it.
- Reconfirmed hard boundary: Bia2Host is the intended host; the earlier v1.5.0 host app is distinct from the v2 repository scaffold; cPanel access is not available through the currently connected tools.
- Added root project tracking documents in the development branch only:
  - `PROJECT_STATE.md` — current state, fixed constraints, blockers and chat handoff.
  - `WORK_LOG.md` — this evidence-based activity log.
  - `TEST_REGISTRY.md` — test IDs, existing evidence and retest triggers.
  - `CHAT_HANDOFF.md` — short instructions for a new conversation.
- Initial tracking commit for `PROJECT_STATE.md`: `05f2cd1b7f8cdd5838e24c9ac01284f0f056a4a5`.
- No application code, production branch, live storefront, Supabase project, host configuration, DNS or production data was changed.

## Historical implementation evidence (summarized from migration/api-v2/README.md)

- Stages 37–39: reservation expiry/release worker, administrator cancellation release, terminal-state semantics and PostgreSQL 13 lifecycle regression tests are documented as staging/CI work.
- Stage 45A: secure media intake validation core.
- Stages 45C–45E: authenticated streaming multipart upload, audited media delivery controls, decode/re-encode to WebP using Sharp, metadata stripping and dimension/size constraints.
- Stages 45F/45G: authenticated gallery listing/detail/delete lifecycle with audit and reference checks.
- Stages 46A/46B: protected site-content API and limited public settings projection.
- Stage 46D: independent site-content editor UI.
- The same technical README states media storage paths are not configured on the live host, public media reads remain gated, and legacy 6 MB storefront rendering is not wired to the independent content API.
- Do not mark any of these as production deployed without new host evidence.

## Required entry format for future work

### YYYY-MM-DD — concise action title
- Scope/files:
- Change:
- Tests and exact result:
- Commit:
- CI run/link:
- Host/deployment evidence:
- Remaining work:
- Retest trigger (if any):


## 2026-12-03 — Tracking system commit reconciliation

- Created `PROJECT_STATE.md`: commit `05f2cd1b7f8cdd5838e24c9ac01284f0f056a4a5`; later checkpoint update: `e2bf3831d423ee92ae6b99a38e917cc3daeffa2e`.
- Created this `WORK_LOG.md`: commit `6f8e3247b5c538a83a11b8e1af5bcc563442ee50`.
- Created `TEST_REGISTRY.md`: commit `e11a397aebfd800e0be70955c711c571c8d59091`.
- Created `CHAT_HANDOFF.md`: commit `355ebf07d012a7196fa2619f47e2b754ca595671`.
- Verified all four files can be fetched from the development branch after creation.
- Latest branch HEAD observed before this log update: `e2bf3831d423ee92ae6b99a38e917cc3daeffa2e`.
- Latest known CI remains #419 (success) on application commit `136929c50d9aeb3577d41756e834be70b1debd19`. No new CI result is claimed for the documentation-only tracking commits.
- No application code, host, production data, main branch or live storefront changed.

## 2026-12-03 — API route audit, CORS correction and documentation reconciliation

- Re-fetched the live branch state and reviewed `app.js`, customer/guest/admin routers, auth routers, catalog, media routers, Talasanj sync and PostgreSQL schema.
- Corrected a real browser integration defect: the exact-origin CORS policy omitted `PUT`, although authenticated cart updates use `PUT /api/cart/:productId`. Browsers would reject the cross-origin preflight before the cart mutation reached the API.
- Extracted the CORS policy to `migration/api-v2/cors-policy.js`; added `cors-policy.test.js` covering allowed PUT preflight, credentials/CSRF headers, exact-origin rejection, and same-origin requests.
- Wired the shared policy into `app.js`. No wildcard origin was added; the configured exact-origin allow-list remains mandatory.
- CI runs #420, #421 and #422 all completed successfully. Run #422 validates the app wiring commit `de34092e5c9e950cafcf9e5bd69c096ce01acd1f`; URL: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47071411892.
- Audited route inventory and found the old README "Remaining work" paragraph was stale: customer cart, customer order history, checkout, admin product/category mutations, site content, inventory reconciliation, guest checkout and media routes are present in source. Updated `migration/api-v2/README.md` with the actual route inventory and remaining gaps.
- Identified a genuine admin UI/API gap: there is no administrator order-list/read endpoint, even though the status-update endpoint exists. Added it to `TEST_REGISTRY.md` and `PROJECT_STATE.md` as the next implementation item.
- Updated `PROJECT_STATE.md` and `TEST_REGISTRY.md`; no host, production database, Supabase, DNS, main branch or published storefront was changed.
- README documentation reconciliation commit: `d69a9e0ec4fe8789bc93ccc7b581cecb382d4720`; its CI run #423 was in progress at the time of this log entry.
- Tracking update commits: project state `1ac10add7f5f6365c74303a4dc6f9e633641fda3`; test registry `f13f40d31b00af0763df7aa66314a0eceb1d4619`.
- Next action: implement a paginated, least-privilege admin order-list projection with independent PostgreSQL 13 tests; do not repeat CORS tests unless its policy changes.
- Deployment remains unverified; this work is source/CI only.

- Follow-up verification: CI run #423 completed successfully for README route-inventory reconciliation: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47071580457.
- All audit-era CI runs #420–#423 are green; #422 is the relevant code/test result for the CORS change, while #423 covers documentation-only changes.
- Updated `PROJECT_STATE.md` to record #423 and clarify the next open code task; update commit: `c2538fc4207e946dfbf363b5079500ab29e6724f`.
- Branch HEAD observed immediately before this work-log update: `c2538fc4207e946dfbf363b5079500ab29e6724f`. Fetch the live HEAD at the start of the next task.


## 2026-12-03 — Stage 47 administrator order queue implementation
- Scope/files: `migration/020_admin_order_list_pg13_DRAFT.sql`, `migration/api-v2/admin-business.js`, `migration/api-v2/admin-business.order-list.test.js`, `migration/tests/pg13-admin-order-list.test.js`, and `.github/workflows/mahgold-pg13-staging-tests.yml`.
- Change: added authenticated, CSRF-protected `GET /api/admin/orders`; DB revalidates admin session and membership in a SECURITY DEFINER read projection; output is least-privilege and includes fulfillment details plus item snapshots; archived/deleted rows excluded; status filter allow-listed; cursor pagination on (created_at,id), limit 1–100.
- Tests: PostgreSQL 13 migration application and re-application succeeded in CI run #428 before Node tests. Initial HTTP test run found the escaped digit class in limit validation; corrected in commit `23980de790ea67ad77ac94309f0092f551d1a376`. CI #429 is the corrective full run and must be checked before marking pass.
- Commits: migration `3c8d97e66adff8892ac0006521b7ed606a8c92dd`; PG test `a00e12dec10fdb1d1748562698d7bf516b91d8ea`; API test `5999e9b18ea903adbc36e113ce44dd41af3c97a5`; route `fa07a8eacbea2057c32f82f7645bab3991cedd83`; workflow `c228ad57def936444878cd7e96e57c75a356d2fa`; regex correction `23980de790ea67ad77ac94309f0092f551d1a376`.
- CI: #424–#428 were triggered during sequential commits; #428 failed at Node HTTP validation before the correction. #429 corrective run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47073285622 (pending at log update).
- Host/deployment evidence: none. Bia2Host and production remain untouched.
- Remaining work: verify CI #429; connect the admin order UI to this endpoint; deployment remains gated.
- Retest trigger: any change to route validation, SQL projection, order schema, or migration/workflow.


### Stage 47 verification follow-up — 2026-12-03
- CI #433 passed on commit `6d31eec7e76b5db170a655b9a6ac3cd8f6b05444`: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47073805145.
- Full workflow passed, including Node test suite (167 tests), PostgreSQL 13 migration application/re-application, and Stage 47 PostgreSQL order-list regression.
- Stage 47 test fixtures now honor the database invariant that new orders start as pending and only use an allowed pending-to-awaiting_payment transition. SQL result alias uses a non-reserved identifier.
- The API HTTP tests cover authenticated session + CSRF, invalid limit/status/cursor, bounded parameter binding and opaque cursor generation.
- Stage 47 is complete in CI/staging source. No deployment to Bia2Host or production has occurred.
- Next implementation task: connect the independent admin interface to the new read endpoint, then verify its order queue UI against isolated staging. Preserve main and the approved storefront.

## 2026-12-03 — Stage 47 administrator order queue UI integration

- Verified GitHub Actions run #433 (`47073805145`) completed successfully for application commit `6d31eec7e76b5db170a655b9a6ac3cd8f6b05444`; all 56 job steps succeeded, including Stage 47 PostgreSQL integration and API tests.
- Reconciled active branch HEAD `b5c48edad9090182fcfed81b9314c3df909b7c91`; commits after the CI-tested application commit were documentation-only.
- Added staging-only `/admin/orders` page with independent admin email OTP + TOTP login, protected `GET /api/admin/orders` integration, status filtering, keyset pagination, order line-item/customer/shipping details, and MFA-gated status transitions using the existing `orders.status` scope. No paid status mutation is exposed.
- Mounted page assets in `migration/api-v2/app.js`; added UI contract tests and CI syntax checks. No changes to `main`, production Supabase, live storefront, production data, or Bia2Host were made.
- New UI implementation awaits CI verification. This is source-level staging work only; not deployed and not production-ready.

## 2026-12-03 — Stage 47 order queue UI CI verified

- GitHub Actions run #440 (`47074772513`) completed with `success` on `mahgold-independent-backend-migration`, exact tested commit `856fbe1f71302145b652a40152811e7f4fc3a826`.
- The workflow's `pg13-and-node-tests` job passed, including Node test suite, API/UI syntax checks, Stage 47 PostgreSQL migration/regression, and all prior migration/integration steps.
- The new UI contract test is included in `npm test`; the added order-page JavaScript and test file both passed `node --check`.
- The active branch subsequently advanced through documentation-only commits; latest HEAD must be fetched live. The new UI remains a staging implementation and has not undergone browser-based end-to-end testing or Bia2Host deployment.


## 2026-12-03 — Cloudflare Pages preview and public API routing audit
- Scope: read-only audit of branch mahgold-independent-backend-migration, Pages project mahgold-production, its preview deployment/configuration, and public staging/API health endpoints.
- Branch HEAD observed: c9a71c1410ee513065266aeaf6208487c26f29cc. Pages preview deployment mahgold-independent-backend.mahgold-production.pages.dev deployed successfully from this commit.
- Confirmed: Pages Preview environment lacks MAHGOLD_API_ORIGIN; functions/_middleware.js therefore deliberately returns 503 for API/admin/media routes. Preview /api/health returned 503. This is a Pages preview environment configuration gap.
- Confirmed: stage.mah-gold.ir/api/health returns storefront HTML and cannot currently serve as the upstream API. api.mah-gold.ir/api/health returns JSON identifying a running Mahgold API v2.0.0; its product endpoint returns live product records. It was not configured as the preview upstream because its database/environment isolation is unproven and it may be production-connected.
- Source review: independent API has GET /api/health and GET /api/ready; route definitions exist. The Cloudflare Pages middleware proxies only when MAHGOLD_API_ORIGIN is set and intentionally fails closed otherwise. The root index.html does not embed the content bridge directly; Pages middleware injects it at response time.
- Change: updated PROJECT_STATE.md with confirmed findings and safe next step (commit 323de4cd7b3f97b5d6ce22acdf93d93eb11d81e4). No application code changed.
- Tests/evidence: public HTTP smoke checks; Cloudflare Pages project/config read; current preview /api/health returned HTTP 503; staging /api/health returned storefront HTML; live API /api/health returned JSON. No database or authenticated mutation performed.
- Host/deployment evidence: Pages preview deployment is successful, but backend proxy is not configured. Bia2Host Node app remains unverified from cPanel. No DNS, Cloudflare configuration, production Pages environment, production API, Supabase, or customer data changed.
- Remaining work: obtain a verified isolated staging API origin, then set only the Pages Preview MAHGOLD_API_ORIGIN and smoke-test /api/health, /api/ready, and admin static routes. Do not use api.mah-gold.ir until isolation is established.


## 2026-12-04 — API bootstrap role reconciliation
- Reviewed `migration/api-v2/app.js`, API environment contract, and administrator bootstrap scripts after Stage backup/restore rehearsal was blocked by the available phpPgAdmin UI.
- Found a concrete deployment blocker: both `bootstrap-admin-identity.js` and `bootstrap-admin-password.js` attempted `SET ROLE mahgold_owner`, but the actual cPanel Stage owner role is `mahgoldi_mahgold_stage` (NOLOGIN); runtime role is `mahgoldi_mahgold_api`.
- Updated both bootstrap scripts to use and verify the actual Stage owner role. Updated `migration/api-v2/README.md` to specify that the privileged bootstrap connection must authenticate as `mahgoldi` (or another explicitly authorized owner member) and then assume `mahgoldi_mahgold_stage`.
- Commits: `be459c533f6c334e5baf65739d05610e8ee5dc2a` (identity bootstrap), `b4a17bd26914581e1adc4925b309f4aca03bb208` (password bootstrap), `25a73a6d655b6d274c0e699e2a9df1a3cf61673e` (API README).
- No database, host process, cPanel setting, production resource, or live storefront was changed. No bootstrap script was executed. CI status for these commits remains to be checked.
- Next: verify CI for the updated branch; then continue read-only API/host configuration reconciliation. Do not deploy until the restore limitation and isolated host runtime are resolved.

- CI verification completed: GitHub Actions run #570, ID `47223699237`, commit `25a73a6d655b6d274c0e699e2a9df1a3cf61673e`, conclusion **success**. Both `pg13-and-node-tests` and `pg13-non-superuser-migration` jobs passed, including syntax checks for the two changed bootstrap scripts and the full Node/PostgreSQL 13 suite. Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47223699237. This is CI evidence only; no real bootstrap or host deployment was performed.


## 2026-12-04 — Stage API host environment contract
- Added `docs/STAGE_API_HOST_ENVIRONMENT_CONTRACT.md` from source inspection of `migration/api-v2/app.js`, auth/MFA bootstrap, CORS, Talasanj, guest-scope and media modules.
- Documented startup-required variables, optional feature gates, one-time bootstrap inputs, exact cPanel role mapping, and the requirement that Pages Preview `MAHGOLD_API_ORIGIN` must not point at the potentially production-connected API origin.
- No environment variable values or secrets were added. No cPanel setting, database, app process, Cloudflare setting, production resource, or storefront was changed.
- Commit: `d25b7c79c36bae1c58ab7538fae3f9bc6bbab223`.


## 2026-12-04 — Stage API packaging and runtime alignment
- Reviewed API package root `migration/api-v2`, cPanel handoff facts (Node 22.23, root `/home/mahgoldi/mahgold-api-stage`, startup `app.js`), entrypoint imports and host environment contract.
- Found that `app.js` served `site-content-bridge.js` from two directories above the API package, which would break if the package directory contents were copied into the cPanel application root. Added a packaged copy at `migration/api-v2/site-content-bridge.js` and changed the route to serve the local copy. Added a CI byte-for-byte comparison against the canonical root bridge.
- Tightened `package.json` Node engine requirement to `>=22.23.0`.
- Found CI was testing Node 20 despite the cPanel app using Node 22.23. Updated workflow to Node 22.23.0. CI run #575 (ID `47224603772`, commit `216d15a`) is in progress at handoff; previous package/bridge commits #571-#574 all passed.
- Added `docs/STAGE_API_DEPLOYMENT_READINESS.md` describing the exact flat package layout for `/home/mahgoldi/mahgold-api-stage`, host facts, no-deploy gates and verification steps.
- Confirmed no `package-lock.json` exists in `migration/api-v2`. This is a release blocker: dependency resolution is currently not reproducible and deployment must not proceed until a lockfile is generated/reviewed and install is switched to `npm ci`.
- Sharp native dependency has not been verified on cPanel. No host files, cPanel settings, processes, database, Cloudflare routes, Production, main branch or published storefront were changed.
- Commits: bridge copy `2c38782`; app path `54a2240`; Node engine `96b860c`; CI package test `bc129e6`; Node 22 CI `216d15a`; deployment readiness doc `9cb560e`.

- CI run #575 completed successfully: ID `47224603772`, commit `216d15afe4c872217444a89ceee164fdd4d41d38`. Both PostgreSQL 13 and Node test jobs passed on the updated Node 22.23.0 workflow; packaged bridge parity check, npm dependency installation, and Node unit tests all passed. Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47224603772.


## 2026-12-04 — API dependency lockfile
- Generated `migration/api-v2/package-lock.json` with npm under Node 22.23.0 in GitHub Actions; committed by the workflow to the migration branch (branch head at verification: `b84a1c8451b8be7d08d962ae678a4846295e0580`).
- Lockfile is npm lockfileVersion 3, 55,176 bytes, with 117 package entries. It pins Sharp 0.34.5 and its optional platform packages.
- CI now installs using `npm ci --no-audit --no-fund`; this step completed successfully in run #576, proving lockfile consistency and dependency resolution in Ubuntu CI.
- Run #576 (ID `47226016516`) overall failed because `media-read-router.test.js` emitted an asynchronous post-test `EBADF: Closing file descriptor ... on garbage collection failed`; Node test summary: 177 passed, 1 failed. PostgreSQL non-superuser migration job passed. This is a test cleanup failure, not a dependency install/lockfile error; rerun validation on the lockfile commit.
- The lockfile includes linux x64 and linuxmusl variants for Sharp, but actual cPanel OS/libc/architecture and Sharp image processing remain unverified. Do not deploy until the host-specific smoke test passes.
- No host, cPanel, database, Cloudflare route, Production, main branch or published storefront was changed.
- Run #576: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47226016516


## 2026-12-04 — Lockfile validation and media stream ownership fix
- API dependency lockfile is present at `migration/api-v2/package-lock.json`, npm lockfileVersion 3, 117 package entries. Generated under Node 22.23.0; CI now uses `npm ci --no-audit --no-fund`.
- First lockfile CI run #576 confirmed npm ci worked but exposed an existing Node test cleanup failure: FileHandle passed as a raw fd to `fs.createReadStream({autoClose:true})` was then closed again by FileHandle finalization, causing `EBADF`.
- Corrected `media-read-router.js` to use `handle.createReadStream({autoClose:true})`, transferring file-handle ownership to the stream. Also made rejected-response tests cancel their bodies explicitly.
- Latest CI run #579: ID `47226493960`, commit `1356b32aa7c2579f2f0302d2fabacce010087b69`, result **success**. Both jobs passed: `pg13-and-node-tests` and `pg13-non-superuser-migration`. The `npm ci`, packaged bridge parity check, Node unit tests, syntax checks, and full PostgreSQL regression suite passed.
- CI: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47226493960
- Remaining deployment gate: actual cPanel Stage host compatibility for Sharp/native libvips and image normalization is not yet verified. No host files, cPanel settings, database, Cloudflare routes, Production, main branch or published storefront were changed. Do not deploy/restart until a Stage-only backup/restore strategy and host package verification are in place.


## 2026-12-06 — SMTP implicit-TLS protocol test coverage

- Located the active SMTP implementation under \`migration/api-v2/smtp-email.js\`; the previous inspection missed the nested API directory.
- Existing \`smtp-email.test.js\` covered configuration validation, invalid OTP/SMS requests and sanitized transport failures, but did not exercise the SMTP command/reply state machine.
- Added \`smtp-email.protocol.test.js\` using an injected in-memory Duplex TLS-socket fixture. Coverage includes greeting, multiline EHLO, AUTH PLAIN, MAIL FROM, RCPT TO/251, DATA, message headers/body, QUIT, recipient rejection, missing AUTH PLAIN capability and malformed multiline replies.
- Hardened response parsing to reject inconsistent multiline reply codes and require advertised AUTH PLAIN capability before sending credentials.
- Commits on \`mahgold-independent-backend-migration\`: \`047adf27\` (initial test file), \`a13e2b44\` (fixture framing correction), \`30389fa9\` (SMTP protocol hardening), \`f6048625\` (negative protocol cases).
- GitHub Actions run #825 / ID \`47685944910\` tested the initial fixture and failed at Node test loading due to an incorrectly escaped regex in that first test-file revision; existing Node tests otherwise reported 239 passing, 1 failing. The fixture was corrected after that run. A new full Node/PostgreSQL CI result for the corrected HEAD is still required; do not mark SMTP protocol tests passed yet.
- Browser E2E run #122 / ID \`47685986016\` completed successfully; it is not evidence for SMTP protocol correctness.
- All test credentials and recipients are synthetic. The test injects a fake socket and makes no external SMTP connection. No real email was sent. No cPanel configuration, host, production, database, payment, DNS or storefront change was made.


## 2026-12-08 — Consolidated storefront/backend audit

- Scope: read-only audit of branch `mahgold-independent-backend-migration`, application-code HEAD `155aab20a7a69408f73bd156228598abe50c3afe`, root `index.html`, API entrypoint/router modules, V102 bridge, Cloudflare Pages middleware, deployment contracts, test registry and Actions history.
- Confirmed latest application-code commit changes only `migration/api-v2/admin-site-content.js` (57 additions, 9 deletions). It improves email OTP request feedback and adds a 60-second client-side resend countdown.
- Confirmed no Actions run exists for current application-code HEAD. Parent `b014bf951af5d042f7597b16ffc6c332e1679f51` passed isolated browser E2E run #163 (ID `47865968975`) and PostgreSQL 13/API workflow #863 (ID `47865968986`). No CI result is attributed to the newer code commit.
- Found the principal release blocker: `index.html` remains coupled to Supabase Auth, PostgREST and Storage for products, store settings, market quotes, orders, admin/customer authentication and image upload. No direct `/api/` calls were found in the storefront source.
- Verified V102 bridge scope: GET-only adaptation for `/rest/v1/site_content` to `/api/site-content`. All writes and all other Supabase paths pass through unchanged.
- Verified independent API router inventory includes catalog, customer cart/orders/checkout, guest scope, admin business, media and auth routes. Source presence/CI does not establish storefront integration or Bia2Host deployment.
- Email: SMTP/Resend adapters exist but actual Stage delivery is unverified. Latest OTP UI change lacks current-HEAD CI and behavioral cooldown tests. Bot/Telegram integration was not found in the inspected API source inventory.
- Host gates remain: current cPanel app/root/environment not inspected; private media path must be proven outside web root; Stage hostname/database isolation and backup restore remain unverified. Historical reports of Stage readiness/Sharp smoke tests are not upgraded to fresh evidence.
- Added detailed report: `docs/PROJECT_AUDIT_2026-12-08.md` (commit `6f385daeba338340b490b909216a43b99dd9b6ec`).
- Updated `PROJECT_STATE.md` with the latest verified state, evidence boundaries and first actionable task.
- No application code, CI workflow, host, cPanel, database, Cloudflare, DNS, production service, main branch, Supabase production, customer/order/payment data or live storefront was changed.
- Next: map every legacy storefront call to the independent API contract, identify missing route/field/behavior parity, and add tests before switching any frontend call.



### 2026-12-08 — Storefront/API contract mismatch inspection

- Compared the actual legacy request patterns in `index.html` with route mounts and request/response behavior in `catalog.js`, `customer-business.js`, `admin-business.js`, `auth.js`, `media-router.js` and the independent admin pages.
- Confirmed contract mismatches: raw PostgREST arrays vs wrapped API objects; public store settings intentionally omit financial markup; legacy quote symbol `gold18` vs API query `gold_18k`; password/JWT customer auth vs OTP/cookie sessions; cart CSRF requirements; checkout idempotency requirements; Supabase Storage upload vs protected multipart media endpoint.
- Found an admin capability gap: no independent product/category/quote management UI was present in the inspected route/page inventory. The old embedded admin still uses Supabase, while `/admin` redirects to the independent content editor.
- Expanded `docs/PROJECT_AUDIT_2026-12-08.md` with the contract matrix and safe implementation order. Update commit: `eccefcfa1e2e23e90a2f8a20871213561e18fb5b`.
- No application code or live service was changed. Next code task remains a pure contract/normalization layer and tests before switching frontend calls.



## 2026-12-08 — Detailed storefront-to-API contract mapping

- Re-fetched current branch and exact `index.html` blob (`5e25dc9e27bd67200393393e794a15418d307cea`, 992,511 bytes, 2,575 lines) and inspected all major legacy Auth/PostgREST/Storage call sites, the Cloudflare Pages middleware/bridge, API routers and independent admin clients.
- Added `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`; recorded exact call-site lines and route/body/response/auth differences.
- Confirmed the V102 bridge adapts only GET site-content; product/quote/settings/auth/cart/orders/checkout/admin/media remain on legacy Supabase paths in root storefront.
- Confirmed public API catalog omits `pricing_mode`; public settings omit `default_markup_percent`; inspected admin settings PATCH only supports `store_name`. Storefront `computedPrice()` requires those fields for auto-priced items. Price parity is a P0 blocker.
- **Checkout safety correction:** `index.html:1582-1598` capture-phase listener calls Supabase RPC `create_customer_order` and stops the local-demo handler. It can create orders/reserve stock if deployed with a working legacy RPC. No request was executed; never run it against a connected DB during migration tests.
- Customer cart/history helpers still call legacy PostgREST with browser-supplied user/customer IDs and JWT bearer tokens; independent API uses HttpOnly cookie sessions, CSRF and session-derived ownership.
- Updated project state and audit docs with the correction. No application source, deployment, database, Cloudflare config, DNS, production service, order/customer/payment data or live store was changed.
- Next: design canonical server-authoritative price/markup contract, then implement pure normalizers and unit tests before any storefront integration.



## 2026-12-08 — Pricing engine and migration-set dependency review

- Read draft SQL migrations 001, 005, 006, 012, 014, 023, 024, 025; reviewed guarded installer 900, post-install verification 901, current API catalog/admin/customer routes and pricing regression SQL.
- Confirmed legacy storefront auto-price formula is not the independent SQL 023 formula. Legacy uses gold quote × weight × karat/18 × (1 + markup/100); SQL 023 calculates gold value + labor + seller profit + commission + VAT, rounds once, and requires product markup 0 / VAT 10.
- Confirmed API product mutation SQL 012 rejects auto mode; customer and guest checkout SQL 005/006 reject auto products. API catalog omits `pricing_mode`; public settings omit markup; admin settings API only writes store name.
- Confirmed installer 900 contains migrations 001–021, not 023–025. Migration 023 is explicitly not deployed; 024 defines the manual quote function called by the current API route; 025 defines the provider handoff function called by the current API route. A Stage DB with only 001–021 would lack those dependencies; actual cPanel DB schema remains unverified.
- Confirmed schema/admin product allow-list is broader than approved four categories; store must remain rings, necklaces, bracelets and bangles.
- Updated `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`, `docs/PROJECT_AUDIT_2026-12-08.md`, and `PROJECT_STATE.md`.
- No SQL executed; no code, database, Stage host, Production, Cloudflare, DNS, orders, customer records or payment configuration changed.
- Next: make the pricing source-of-truth decision from verified legacy data/formula, then design contract and migration sequence. Do not execute 023–025 or checkout without explicit isolated-Stage authorization.



## 2026-12-08 — Reconcile pricing audit with existing recovered-source evidence

- Read the existing pricing evidence documents instead of repeating source discovery: `migration/PRICING_SOURCE_RECOVERY_AND_PARITY_AUDIT_DRAFT.md`, `migration/PRICING_STAGE22_PARITY_DECISION_DRAFT.md`, `migration/api-v2/pricing.js`, pricing tests and the PostgreSQL 13 parity workflow.
- Clarified an important distinction: `index.html:1321` is the current browser-side price display helper, not proof of the authoritative historical database calculation. Historical SQL and function bodies were recovered from branch history and an existing encrypted backup restored only in disposable CI; the database formula includes gold base, labor, seller profit, commission and VAT.
- Existing evidence: typmod-aware PostgreSQL 13 arithmetic parity run #47326551510 passed 4/4 vectors; synthetic runtime trigger test #47328632560 passed. These do not certify all trigger event semantics or end-to-end API transaction parity.
- Confirmed the source backup's trigger event declarations differ from the historical committed migration; this discrepancy is explicitly documented and must not be copied blindly.
- Existing `pricing.js` is a pure calculator, not wired into the current complete product-save/quote-ingestion/checkout flow. Migration 023 attempts atomic repricing but is not in installer 900 and is explicitly not deployed.
- Updated the contract matrix and audit/state wording to avoid conflating the browser preview helper with the recovered database formula. No existing pricing tests were rerun because no code changed and prior recorded tests remain applicable to their narrow scope.
- Next: use the recovered source evidence as the basis for a reviewed server-authoritative price/transaction contract; preserve fail-closed behavior until trigger/transaction cases are covered.



## 2026-12-08 — Server-authoritative pricing contract decision

- Scope: source review and documentation only on `mahgold-independent-backend-migration`.
- Re-fetched active branch HEAD `7cb45b99a9d3993e5de4d3c853636f3289d7b2f2`; no intervening branch movement detected before writing.
- Reviewed `catalog.js`, `admin-business.js`, `pricing.js`, `decimal.js`, catalog/pricing tests, SQL migrations 012/023/024/025, guarded installer 900, pricing source recovery and parity decision docs.
- Decision artifact: `docs/PRICING_CONTRACT_DECISION_2026-12-08.md`, commit `031e58e28a9f22df8c58ed123495988b7967d6d7`.
- Contract baseline: persisted `products.price_toman` is canonical; public catalog may expose only non-sensitive price state/provenance; financial inputs remain private; PostgreSQL transaction/trigger path is authoritative; quote changes including source/is_live require explicit tested handling; admin financial changes require session + CSRF + scoped MFA + audit.
- Preserved unresolved mapping: legacy `default_markup_percent` is not automatically equivalent to historical `seller_profit_percent`. No price conversion or defaulting was performed.
- Test evidence reused, not rerun: PG13 numeric parity run #47326551510 (4/4 covered vectors); synthetic trigger runtime run #47328632560 (snapshot behavior). Full transaction/trigger parity remains open.
- No application code/tests/migrations were changed or executed. No CI run is claimed for this documentation commit. No host/Stage/Production/Cloudflare/DNS/Supabase/database changes; no checkout or payment action.
- Next: define and test exact public catalog projection and private admin pricing-configuration contract; then add synthetic PG13 atomic quote/product repricing and concurrency/rollback tests before enabling any automatic-price write.
\n- Follow-up cross-link commits: audit `4fe14be10566482a0661d5855308a6e49a432d1b` and contract matrix `f6fce6b8a5ea42f176054327a33a915f3ed9b536`; final observed branch HEAD `f6fce6b8a5ea42f176054327a33a915f3ed9b536`. Documentation-only; no CI run or application test is claimed.\n

## 2026-12-08 — Pricing contract implementation increment 1

- Implemented strict public catalog product projection in `migration/api-v2/catalog.js`: explicit `pricing_mode`, `pricing_status`, and `pricing_verified`; allow-listed public fields; private financial columns never selected or serialized. Automatic/unknown modes are unverified. A manual row is price-verified only when its persisted whole-Toman price is positive. This flag does not enable checkout or order creation.
- Public category list and product query/filter are constrained to the four approved names: انگشتر، گردنبند، دستبند، النگو.
- Admin product writes now require explicit `pricing_mode: manual` and an approved category. Automatic writes are rejected before database mutation. Admin category writes enforce the four approved names and their canonical slugs.
- Added pure `pricing-contract.js` validator for the future private financial configuration: exact fields, decimal-string-only NUMERIC typmods, three labor modes, VAT fixed at 10 for formula version 1. It is not mounted as a route and cannot change data. No legacy markup alias is accepted.
- Added route/unit tests for public field allow-list, auto/unknown fail-closed projection, zero-price manual products, category allow-list, manual-only product mutation, and private config schema/typmod constraints.
- GitHub Actions run #873, ID `47930521131`, commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`: **success**. Node suite: 257/257 passed; PostgreSQL 13.23 main job and non-superuser migration job both passed. The workflow used disposable CI PostgreSQL only.
- An intermediate assertion-regex failure was corrected before the final passing run. The final tested commit is the one above.
- No live/Stage database, cPanel host, Cloudflare, DNS, production/Supabase data, payment, checkout, or storefront visual code was changed. No draft migration was executed outside disposable CI.
- Remaining: provenance-backed automatic price verification, a protected MFA/CSRF/audited private-config HTTP/DB contract, trigger event semantics for `source` and `is_live`, atomic rollback/concurrency tests, and reconciliation of migration 023's wider legacy category eligibility before any execution.

- Additional browser verification: workflow #214, run ID `47930521177`, same tested code commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`, completed successfully; Chromium admin/payment-safety E2E 4/4 passed. This is CI browser evidence only, not a live-host deployment.


## 2026-12-08 — Pricing mutation-boundary and category-scope review

- Scope: read-only review of `migration/003_runtime_privileges_pg13_DRAFT.sql`, `022_talasanj_observation_dedup_pg13_DRAFT.sql`, `023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`, `024_admin_manual_quote_pg13_DRAFT.sql`, `025_admin_talasanj_handoff_pg13_DRAFT.sql`, the recovered historical pricing audit, and the pricing contract decision.
- Finding: the intended runtime privilege matrix grants the API role SELECT-only access to `market_quotes`; quote writes are routed through SECURITY DEFINER functions. Both Talasanj ingestion (023) and MFA-gated manual quote mutation (024) explicitly invoke the shared repricer in their transaction. The 025 handoff function only creates a one-use authorization; the next Talasanj ingestion consumes it while mutating the quote. Thus a generic UPDATE trigger is not required for these supported write paths, provided migration 003's ACLs are applied and no other writer bypasses the functions.
- Category decision: retain the historical 11-category internal repricing allow-list for already-stored auto products; keep public catalog and new admin category/product writes restricted to the four owner-approved storefront categories. These are separate scopes. Narrowing internal repricing to four without a legacy-data policy could leave hidden historical auto products stale.
- Recorded the decision and the exact PostgreSQL 13 test gates in `docs/PRICING_CONTRACT_DECISION_2026-12-08.md`.
- Tests: no application or SQL test was run in this review-only checkpoint. No migration was executed.
- Commit: pricing decision update `a9b74871255378d4628fb677a6ac11b79b3e89fc`.
- Host/deployment: none; Stage and Production were not accessed.
- Remaining: implement disposable PG13 tests for ACL enforcement, all four quote fields through supported mutation functions, atomic rollback, one-use authorization rollback, and concurrency/lock ordering. Do not execute migrations 023–025 on any real database.


## 2026-12-08 — Runtime quote-write ACL regression added and executed

- Reused existing Stage 43C/43I/43J integration coverage rather than duplicating it: atomic provider repricing/rollback, manual quote mutation with `source='manual', is_live=false`, explicit handoff, provider reactivation, and concurrent provider/manual serialization are already exercised in the PostgreSQL 13 workflow.
- Added `migration/tests/pg13-quote-mutation-privileges.test.js`. It asserts the runtime API role has SELECT but no INSERT/UPDATE/DELETE on `public.market_quotes`; has EXECUTE only on the approved provider-ingest, MFA manual-quote and handoff-authorization functions; cannot execute the internal repricing helper; does not inherit the owner role; and receives SQLSTATE 42501 for direct DML attempts.
- Wired the regression after migrations 022–025 in `.github/workflows/mahgold-pg13-staging-tests.yml`.
- GitHub Actions PG13 run `47980193990`: the new dedicated privilege-test step completed **successfully** on the disposable PostgreSQL 13.23 service. The non-superuser migration job also completed **successfully**. The overall run was still in finalization at the time of this log entry; do not describe the entire workflow as completed.
- Code/test commit: `3d0730c08bf3dbcb1ec535d0393f62af8f142766`; workflow wiring commit: `e319414b97df3828ca1c97be1d448e955dc2b953`; test registry update: `ad489f8297821854fd9542625b6838996d787f60`.
- No migration was executed outside disposable CI. No Stage/Production database, customer/order/payment data, secrets, DNS, Cloudflare, Supabase or storefront was changed.

## 2026-12-08 — Full provider handoff rollback assertions

- Scope: `migration/tests/pg13-provider-handoff.test.js` only; the existing Stage 43J regression was extended rather than creating a duplicate test.
- Change: before injected provider-handoff audit failure, snapshot quote, quote-history count, repricing-batch audit count, fixture product price and product provenance count. After expected SQLSTATE `23514`, assert all remain unchanged and the one-use authorization remains unconsumed with no handoff audit row.
- Commit: `1013b9ad334d98092fbf651e294da0cbf7f53bb8`.
- CI: no run associated with this commit was returned by the Actions API at checkpoint time; this change is **not yet CI-verified**. Do not mark the test passed until the PG13 workflow completes on this exact SHA.
- Environment: the existing PG13 workflow runs this regression against its disposable PostgreSQL 13.23 service. No real Stage/production database was used.
- Remaining: obtain a completed PG13 run for this commit; then update the test registry with exact run evidence. Continue with 11 internal repricing category fixture vs 4 public/admin category boundary.

## 2026-12-08 — PG13 permission-boundary correction

- First PG13 attempt #48036328736 on `1013b9ad334d98092fbf651e294da0cbf7f53bb8` failed at Stage 43J because the new snapshot SELECTs ran under `mahgoldi_mahgold_api`; PostgreSQL correctly denied access to `mahgold_private.market_quote_history`. The non-superuser migration job passed.
- Corrected `migration/tests/pg13-provider-handoff.test.js` at `039b03e0433188190f553b63fc28968863c6659a`: read-only snapshots/assertions now run as `mahgoldi_mahgold_stage`, while the provider ingestion under test still runs as `mahgoldi_mahgold_api`. This preserves least privilege rather than granting the API extra table access.
- Retest: PG13 workflow #48036677220 is running on exact SHA `039b03e0433188190f553b63fc28968863c6659a`; outcome pending at this log update. Do not mark pass until both jobs complete successfully.

## 2026-12-08 — Separate internal repricing categories from the public/admin allow-list

- Audit finding: `migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql` intentionally contains 11 historical repricing categories, while public catalog already filters to four. `migration/013_admin_category_mutations_pg13_DRAFT.sql` still allowed 12 category names (including historical-only values and `نیم ست`), contradicting the approved four-category admin boundary.
- Fix: restricted `admin_save_category` in draft migration 013 to exactly `انگشتر`, `گردنبند`, `دستبند`, `النگو`. Extended `pg13-admin-category-mutations.test.js` to reject all seven historical-only repricing categories plus `نیم ست`.
- Coverage: extended `pg13-atomic-talasanj-repricing.test.js` with synthetic fixtures for all 11 historical categories. The atomic repricing test now asserts all 11 receive repricing and per-product provenance while a non-jewelry unsupported category and manual-priced product remain unchanged.
- Commits: migration/admin allow-list + test `03ba2c7db2989bbac41683b305bc65b62e304816`; full 11-category repricing fixture `2a494d409e4cf08514799af1b6420926dabd2c16`.
- CI: PostgreSQL 13 run #48037618457 and isolated browser E2E #48037618466 were in progress when recorded. This change is **pending CI** until completed results are verified on the exact code SHA. Workflow explicitly applies migration 013 and 023 and invokes both updated tests.
- Safety: migrations remain drafts; workflow uses disposable PostgreSQL 13 CI only. No Stage/production DB, live store, category data, or deployment was changed.

## 2026-12-08 — Historical fixture cleanup correction

- PG13 run #48037618457 initially failed in Stage 43C because the expanded fixture expected two provenance rows instead of 13; this was corrected at `288ef592fffeb0c073c91d3240cf454b268fcc82`.
- On that retest, Stage 43C passed with all 11 historical categories, but Stage 43D then failed because the Stage 43C test cleanup omitted the 11 new product IDs when deleting their provenance. The leftover synthetic provenance/history caused the next test's clean-state seed quote to be rejected as out-of-order.
- Corrected cleanup at `3eddc78cd16988d8220e558636f261fc9ef97b16` to delete provenance for all baseline and historical fixture product IDs before deleting quote history/products. This is test-only cleanup; no application migration logic changed.
- Fresh PG13 run #48038229051 is running on exact SHA `3eddc78cd16988d8220e558636f261fc9ef97b16`; do not mark the suite passed until it completes. Browser E2E for the prior code checkpoint #48037910910 completed successfully, but is supplemental and not a substitute for PG13 SQL evidence.

## 2026-12-08 — Category boundary and 11-category fixture verified

- Final code checkpoint: `3eddc78cd16988d8220e558636f261fc9ef97b16`.
- PostgreSQL 13 run #48038229051 completed **successfully** on that exact SHA. Both jobs passed: `pg13-and-node-tests` and `pg13-non-superuser-migration`.
- The complete PG13 job executed migration 013, the admin category rejection regression, migration 023, and the atomic repricing regression. The Stage 43C test explicitly reported PASS with all eleven historical categories repriced internally; the category admin test passed with historical-only categories rejected.
- This confirms the four-category admin allow-list and 11-category internal repricing separation in disposable PostgreSQL 13.23 CI. It does not authorize or imply execution of draft migrations on the real Stage database.
- Browser E2E on preceding code checkpoint #48037910910 completed successfully; the E2E run for exact cleanup-only SHA #48038229228 was cancelled by a newer push and is not claimed as a pass for that SHA.

## 2026-12-08 — Product admin category boundary audit

- Follow-up audit after category-admin verification found the same legacy allow-list in `migration/012_admin_product_mutations_pg13_DRAFT.sql`: product creation/update still accepted 12 historic category values even though public catalog and owner-approved admin categories are limited to four.
- Restricted migration 012 product writes to exactly `انگشتر`, `گردنبند`, `دستبند`, `النگو`; added PG13 regression assertions rejecting seven historical-only repricing categories plus `نیم ست`.
- Code commits: migration `bbafaabb0d08ddb1f1b58e50dc61328cdf23f65b`; test `f1c3a2da73418c45f449a06dc834a77c9a05a279`.
- CI: PG13 run #48038718198 and browser E2E #48038718196 were started on the updated code; outcome pending at this checkpoint. The prior 11-category/internal-vs-four-category test result remains valid for its unchanged code; this new product-admin contract requires its own PG13 pass.
- No draft migration was applied to any real database. Only the branch and disposable CI are in scope.

## 2026-12-08 — Product admin category boundary verified

- PG13 run #48038718198 completed **successfully** on exact code/test SHA `f1c3a2da73418c45f449a06dc834a77c9a05a279`; both `pg13-and-node-tests` and `pg13-non-superuser-migration` passed.
- The updated Stage 41 product mutation regression executed after applying draft migration 012 and passed, including rejection of historical-only category values. Migration 012 and migration 013 now both enforce the four-category admin allow-list; public catalog already did so. The 11-category internal repricing allow-list remains unchanged and verified by PG13 run #48038229051.
- Browser E2E run #48038718196 was cancelled by a newer push; no exact-SHA E2E pass is claimed. This category contract is verified by PG13 integration tests.
- No real Stage/production database was changed; all draft migrations were applied only in disposable PG13.23 CI.


## 2026-12-08 — Stage 65 category API boundary audit and canonical slug hardening

- Reviewed `app.js`, `catalog.js`, `admin-business.js`, customer/guest business routers, migrations 001/003/012/013, category/product PG13 tests, API inventory and OpenAPI contract.
- Confirmed only public category/product read routes are `GET /api/categories` and `GET /api/products`; both filter to the four approved names. Cart/checkout and guest checkout routes do not accept category writes; they resolve products by ID. The API catch-all remains 501 for unimplemented routes.
- Confirmed admin catalog writes are only `POST/PATCH /api/admin/products` and `POST/PATCH /api/admin/categories`. They require admin session, CSRF, scoped MFA proof; product writes require `pricing_mode=manual`. Runtime API role has no direct DML on products/categories; only SECURITY DEFINER mutation functions are executable.
- Found DB-level category slug mismatch gap: SQL function checked allowed names and slug syntax but did not enforce canonical name-to-slug mapping. Hardened migration 013 with explicit pairs and added PG13 regression that calls the function as `mahgoldi_mahgold_api` and rejects `انگشتر/ring-products`. Adjusted rename regression to use canonical `گردنبند/necklaces`.
- Updated OpenAPI schemas: four-category enums for admin product/category names and public product category filter; slug enum; product write requires explicit manual mode.
- Exact validation: PG13 run #886 / `48042208432` succeeded on SHA `b3c5695731c8b379486ce9fb9c3657e56d3b9a67`, both PostgreSQL jobs passed; browser E2E #271 / `48042208378` succeeded on same SHA. Prior all-11 historical repricing evidence remains run `48038229051`.
- Intermediate CI attempts caught malformed SQL during iterative editing; rebuilt migration 013 cleanly from its pre-change branch version and reran the full exact-SHA workflow. Final SHA above is the passing result. No draft SQL ran outside disposable PG13 CI.
- Gap retained explicitly: no admin GET list endpoints for products/categories are mounted. OpenAPI and router inventory currently cover write operations only. The next task is to design/test a protected admin read projection before frontend catalog integration.
- No live/Stage database, deployment, DNS, Supabase, Cloudflare, Production, payment, checkout, or visual changes.


## 2026-12-08 — Admin catalog read API implementation

- Added `GET /api/admin/products` and `GET /api/admin/categories` to the independent admin business router. Both require admin session and CSRF validation.
- Added active filter (`all|active|inactive`), category filter on products, strict query allow-lists, page size 1–100, offset 0–10000, and deterministic ordering.
- Product/category SQL and JSON responses explicitly project allowed columns only; sensitive financial internals and customer/order/audit fields are excluded.
- Added API tests for auth/CSRF, malformed query rejection, inactive visibility, approved category boundary and response field exclusion; updated OpenAPI route coverage.
- First CI attempt correctly caught the missing OpenAPI GET operations before the spec update landed. The final exact-SHA run passed both PostgreSQL/Node jobs and browser E2E on `4da499cb7b05b9257519abe88bcee39a6484748f`: PG13 `48045123530`, E2E `48045123455`.
- No production or real Stage resources were touched. No payments, checkout, customer/order data, DNS, Supabase, Cloudflare or storefront visuals were changed.


## 2026-12-08 — Admin catalog category edit browser verification

- Exact code/test SHA: `0e6489d2654e20e1115bb4868ccbc69b7d57650e`.
- Added a Chromium E2E test for editing an existing approved category through the independent admin workspace.
- The test verifies the `PATCH /api/admin/categories/:categoryId` request, canonical `گردنبند/necklaces` pair, CSRF token, scoped `category.catalog` MFA proof, and submitted description/icon/sort/active fields.
- Browser workflow run `48074189767` passed on the exact SHA: **7/7 Chromium tests passed**, including catalog product creation and category editing. An earlier test attempt exposed a race in the test assertion; it was corrected to await the completed PATCH response. No application write was made to any live database.
- The PostgreSQL/Node workflow run `48073952555` also passed on the preceding test-only SHA `bb96c79e20e554fa7d58fe063edcf529f8773d8f`; no SQL or migration files changed after that run.
- This remains source + isolated CI evidence only. No cPanel deployment, Stage/Production database, DNS, Cloudflare settings, Supabase, payments, checkout, customer/order data, or approved storefront visuals were changed.
- Next: add equivalent browser coverage for product editing and category creation, then audit the end-to-end catalog UI contract and regenerate the Stage artifact only after the code checkpoint is stable. Keep all live deployment and configuration changes blocked pending explicit approval and a verified Stage-only API origin.


## 2026-12-11 — Stage 44: MFA-gated inventory adjustment ledger

- Added `migration/026_admin_inventory_adjustments_pg13_DRAFT.sql`.
- Added private `mahgold_private.inventory_adjustment_audit` with administrator, product, one-use MFA proof, signed unit delta, before/after stock, required reason, and timestamp.
- Added SECURITY DEFINER function `mahgold_private.admin_adjust_inventory`; validates the active administrator session, locks the product row with `FOR UPDATE`, consumes a proof scoped to `inventory.adjust` in the same transaction, rejects zero/out-of-range/negative resulting stock, updates stock and appends the audit record atomically.
- Runtime API role receives EXECUTE on the function only; direct DML/SELECT on the audit ledger and direct product UPDATE remain denied.
- Added `POST /api/admin/inventory/adjust` with administrator session, CSRF, one-time step-up proof and strict payload validation.
- Registered the `inventory.adjust` MFA scope.
- Added inventory adjustment tab/form to the admin catalog UI. It loads products, accepts increase/decrease quantities and a reason, requests fresh MFA, and displays the saved before/after values and audit ID.
- Added PostgreSQL integration/concurrency regression, HTTP/CSRF route test, OpenAPI 3.1 request schema/path, and API route inventory documentation.
- CI workflow now applies the draft migration in disposable PostgreSQL 13, includes it in re-run and non-superuser migration checks, and executes the regression.
- Verification: PostgreSQL 13 + Node workflow run `48838906593` SUCCESS; non-superuser migration job SUCCESS; Node suite `287/287` passed; Stage 44 database regression passed; HTTP router tests `3/3` passed; OpenAPI contract passed; browser admin/payment-safety E2E run `48838906273` SUCCESS (`9/9`).
- Final code commit at verification: `49ca582702f361da90bade283236030142268c30`.
- No Stage or Production deployment; no live database, DNS, Cloudflare Production, Supabase, customer/order data, or payment configuration changed. The new migration remains draft-only and was applied only to disposable PostgreSQL 13 CI.
- Visual matching of the admin UI against the live approved storefront reference remains a separate review item; the public storefront was not changed.


## 2026-12-11 — Storefront-aligned admin visual system (reference screenshot)

- Used the user-provided current Mahgold storefront screenshot as the visual source of truth; did not change storefront/public CSS or assets.
- Added shared `migration/api-v2/admin-store-theme.css` with warm ivory/off-white surfaces, restrained gold accents, dusty-rose highlights, dark charcoal text, fine warm borders, compact RTL navigation and Shabnam typography.
- Reused the visible crescent/calligraphy Mahgold mark from the supplied storefront screenshot as a transparent, compact PNG data asset embedded in the shared stylesheet; it is a screenshot-derived crop, not a replacement for the original high-resolution source logo.
- Applied the shared stylesheet and matching brand header to admin dashboard, catalog, orders, site-content editor and media gallery.
- Added `GET /admin/store-theme.css` route in `migration/api-v2/app.js`; the stage deployment manifest's static-asset closure should include the new CSS because the route uses `path.join(__dirname, 'admin-store-theme.css')`.
- Extended dashboard/catalog UI tests to assert the shared theme route, file, logo hook and visual tokens.
- No deployment was performed. No Stage/Production site, database, DNS, Cloudflare Production, Supabase, customer/order records or payment configuration changed.
- CI status for this visual-only change: no workflow run was returned for the latest commit at the time of this log update; do not treat these UI changes as CI-verified until the workflow is observed passing.
- Follow-up: compare a rendered Stage admin screenshot with the supplied storefront reference after an explicitly authorized Stage deployment; replace the screenshot-derived logo crop with the original high-resolution transparent logo asset if it can be obtained from the approved storefront source.


## 2026-12-11 — Stage 45: read-only inventory adjustment history

- Added draft migration `migration/027_admin_inventory_history_pg13_DRAFT.sql`.
- Added private SECURITY DEFINER function `mahgold_private.admin_list_inventory_adjustments`; validates the active administrator session, returns only bounded paginated history, supports optional product filtering, and does not grant the API role direct access to the private ledger.
- Added authenticated read-only endpoint `GET /api/admin/inventory/adjustments` with strict product/limit/offset allow-list and bounded pagination.
- Added catalog workspace tab for inventory history: product filter, timestamp, product, direction, quantity delta, before/after stock, administrator email and reason. Values are rendered with textContent; no history mutation controls are exposed.
- Added PostgreSQL history filtering/pagination/bounds regression, HTTP route test, UI contract test, OpenAPI 3.1 path and API contract documentation.
- CI workflow applies migration 027 after migration 026 in the disposable PostgreSQL 13 run and in the non-superuser migration pass.
- First CI run `48841759349` identified issues in the new test-source formatting and missing OpenAPI path; both were corrected in subsequent branch commits. Do not treat Stage 45 as CI-verified until a fresh run on the corrected branch passes.
- No deployment to Stage or Production; no live database, DNS, Cloudflare Production, Supabase, customer/order data or payment settings changed.


## 2026-12-12 — Stage 68: shared admin navigation verification

- Added shared navigation links through `migration/api-v2/admin-session.js` in commit `775a1b9a4c942c6ada0933c90a8eae80f4c48a9d`; links are loaded by the independent admin pages, not by the public storefront entry.
- PostgreSQL 13 CI run `49001624918`: SUCCESS.
- Browser E2E run `49001625004`: 9/10 passed. The sole failure was a stale selector in the dashboard test: it counted both the new navigation link and the existing dashboard module card for `/admin/catalog`; the module card itself was not missing or duplicated. Corrected the test to scope the card to `.module-grid` and separately assert exactly one navigation link.
- Source review confirms admin API authorization checks the HttpOnly `mahgold_session` cookie against an unrevoked, unexpired session joined to an active user with role `admin` and a `store_admins` membership. CSRF is independently validated on protected writes. Public admin HTML shells are not a grant of data/API access.
- The correction is a test-only change; it does not change application UI, authentication, MFA, database schema/data, pricing, payments, storefront assets, or deployment configuration. Await CI on the corrected commit.
- No cPanel deployment, Stage database mutation, Production/Supabase/Cloudflare/DNS change, customer/order mutation, or payment activation was performed.


## 2026-12-12 — Stage 68 follow-up: unauthenticated admin shell separation

- Updated the shared admin navigation to remain hidden while the page's administrator login panel is visible; it appears when the page transitions to an authenticated workspace and disappears again on logout. This is a presentation safeguard only; server-side authorization remains authoritative.
- Browser E2E now verifies the navigation is hidden before login and visible after a successful mocked admin login, and distinguishes the dashboard module card from the same destination in the shared navigation.
- Source review of the public storefront entry `index.html` confirms it does not reference `admin-session.js`, the shared admin navigation class, or any `/admin` href. The public storefront therefore does not load or render the admin navigation.
- Server-side authorization review confirms protected admin API requests require an unrevoked, unexpired `mahgold_session` joined to an active user with role `admin` and a `store_admins` membership; protected writes also validate CSRF. This source review is not a substitute for an authenticated live-host test.
- This change does not alter authentication protocol, TOTP/recovery factors, session cookie policy, admin routes, visual palette/logo/font, customer UI, database, pricing, payments, or deployment configuration.
- Awaiting CI for the updated source and E2E assertions. No Stage deployment or live data mutation was performed.


## 2026-12-12 — Stage 68 follow-up: deterministic admin navigation visibility

- Latest browser CI `49002421244` failed two assertions: the dashboard customer label was counted both in navigation and the module grid; and the navigation remained hidden in the content-editor E2E after the login mock completed.
- Replaced CSS relational-selector visibility inference with explicit synchronization: the shared navigation's `hidden` state follows the administrator login panel's `hidden` attribute through a MutationObserver. This covers login, bootstrap restoration, and logout without changing authentication/session logic.
- Scoped the dashboard customer assertion to the module grid and removed an accidentally duplicated navigation assertion.
- PostgreSQL 13 CI `49002413526` and `49002408783` completed successfully. New browser CI is pending for this correction.
- No UI palette, logo, font, page structure, login protocol, MFA factor, API authorization, database, pricing, payments, production, or deployment changes.


## 2026-12-12 — Stage 69: shared administrator login transport

- Added a single `MahgoldAdminSession.login({username,password,factor})` implementation in `admin-session.js`. It normalizes the username, sends username/password plus either 6-digit TOTP or recovery code to the password-login endpoint using same-origin credentials, and requires a returned CSRF token.
- Rewired all six admin workspaces (dashboard, catalog, orders, customers, site content, media gallery) to use the shared login transport. Each retains its existing page-specific success/error messaging and data loading. Session bootstrap remains shared; navigation visibility is explicitly synchronized on login, restored session, and logout.
- Added `admin-session.login.test.js` to assert that all six admin workspaces use the shared login and shared session bootstrap. Updated dashboard, order and content-editor tests to assert the shared contract.
- Latest PostgreSQL 13 + Node test run `49003940878` completed SUCCESS, including 301 unit/integration checks, Stage deployment manifest generation, clean archive rehearsal, and non-superuser migration job. The generated Stage deployment artifact exists (91,963 bytes) alongside separate Doctor and one-time bootstrap artifacts.
- Latest browser E2E run `49003940932` remains pending with no job allocated at report time; browser validation of the shared-login change is therefore not yet confirmed.
- The shared login change does not alter admin credentials, TOTP/recovery semantics, cookie/session policy, admin API authorization, page layouts, routes, approved palette/logo/font, customer login, database, pricing, payments, or production configuration.
- No cPanel deployment, Stage DB mutation, Production/Supabase/Cloudflare/DNS change, customer/order mutation, or payment activation was performed. The deployment archive is a CI artifact only and has not been installed on Stage.


## 2026-12-12 — Stage 69 verification complete

- Browser E2E run `49004493205`: SUCCESS on commit `2b10e858d69a4831568441893328fbf218623e3e`. All 10 browser E2E tests passed. The test wait for the intentionally hidden pre-login navigation was corrected from default-visible to attached-state; the product behavior remained unchanged.
- PostgreSQL 13 + Node suite run `49004493176`: SUCCESS on the same commit; both PostgreSQL jobs passed, including non-superuser migration rehearsal and Node tests.
- The same browser workflow's live Stage read-only checks succeeded: `/api/ready` reported API and database ready; public health, category/product response contracts, admin catalog shell/assets, media gallery shell/assets and anonymous 401 boundaries for private media passed.
- Important live Stage data finding: public category rows = 0 and public product rows returned = 0. Stage API is reachable and healthy, but Stage catalog is empty; it is not ready for customer-facing operational cutover until authorized data import and content verification are completed.
- CI generated the Stage deployment archive (`mahgold-stage-deployment`, 91,963 bytes), separate read-only Doctor, and separate one-time MFA/password bootstrap artifacts. These are build artifacts only; none was deployed to cPanel.
- Shared admin login is now centralized in `admin-session.js`; all six admin workspaces use the same login transport and shared session bootstrap, with TOTP/recovery code handling and CSRF token requirement. Browser and Node tests verify the shared contract.
- No production deployment, cPanel upload/restart, Stage database write/migration, live Supabase/Cloudflare/DNS change, customer/order mutation, pricing activation, or payment activation was performed.


## 2026-12-13 — Admin single-login authorization

- User decision supersedes prior step-up policy: administrator TOTP is required only during initial login; once authenticated, the same administrator session grants access to all existing admin modules. Customer email OTP is unchanged.
- The independent dashboard, shared navigation, and cookie-backed administrator session already existed on this branch. Existing modules remain reachable through the shared panel navigation: catalog/inventory, orders, customers, site content, and media gallery. No new feature, page, route, or visual redesign was added.
- Removed the per-operation `/api/admin-auth/mfa/step-up` endpoint, `requireStepUp` middleware, scope registry, and export from `admin-auth.js`. Login TOTP, recovery codes, session validation, CSRF, logout, and enrollment/recovery setup remain.
- Removed mandatory per-operation MFA from the active inventory adjustment, order status, and shipment database functions. Removed their proof arguments and `step_up_id` audit columns; administrator session validation, transaction boundaries, inventory ledger, shipment record, order-state machine, CSRF, and runtime-role restrictions remain.
- Updated the API function calls and PostgreSQL/API regression tests to use the single administrator session. Manual quote and provider-handoff endpoints remain blocked by the existing pricing reconciliation gate; no pricing behavior was enabled.
- Branch commits: `5170a607` (admin auth), `5109f9d2` and `85bfa1a4` (admin API), `78ed9312` (inventory SQL), `5a0e0c27` (order/shipment SQL), with corresponding regression-test commits through `6c56136d`.
- PostgreSQL 13 and browser E2E CI runs #1318 and #743 are in progress at this checkpoint. No Stage deployment, real database migration, production resource, DNS, payment, customer/order data, or storefront appearance was changed.


### Follow-up verification — 2026-12-13

- Corrected the forward-only inventory/order authorization migrations (029 and 031) to remove the obsolete proof columns/arguments and preserve the audit link to the authenticated session.
- Exact final code SHA: `4b9892c35258275a51af0c0cd3312cfd419e25b7`.
- PostgreSQL 13 workflow run #1325: **SUCCESS**. Non-superuser migration job passed; Node suite **302/302** passed; session-only inventory adjustment, order status and shipment regressions passed.
- Browser admin/payment-safety E2E run #751: **SUCCESS**, **10/10** tests passed.
- The initial CI attempt exposed the migration 029/031 forward-migration mismatch and stale API contract/test expectations; those were corrected before the successful exact-SHA runs.
- These results are isolated CI evidence only. No Stage files were deployed and no real Stage database migration was executed.


## 2026-12-13 — Stage readiness documentation aligned with single-login admin MFA

- Updated `docs/STAGE_API_DEPLOYMENT_READINESS.md` to match the user's final administrator authentication decision: username + password + TOTP/recovery code at login only; the same session covers all existing admin workspaces; no per-operation step-up prompt, token, endpoint, or scope.
- Preserved CSRF, session validation, customer email OTP, and all existing deployment gates.
- Recorded exact CI evidence for source commit `4b9892c35258275a51af0c0cd3312cfd419e25b7`: PostgreSQL 13 / Node run #1325 passed (302/302 Node tests); browser/payment-safety E2E run #751 passed (10/10).
- Confirmed the Stage deployment artifact exists from run #1325: 91,435 bytes, SHA-256 `db04c59ea7b0d2a75d76a1d36133dbc1007b188778eacd75ce02ee7c2bca597c`. It has not been installed on cPanel.
- No application code, host files, cPanel settings, database, migrations, DNS, Cloudflare, Production, payment, customer/order data, or storefront appearance changed.
- Remaining hard gates: host-specific Sharp diagnostic, live Stage app-root/environment inspection, API hostname/database isolation proof, and a successful PostgreSQL 13 backup restore. No restart/deploy is authorized until these are resolved.


## 2026-12-13 — Stage Doctor read-only local API verification

- Extended `migration/api-v2/stage-doctor.js` with eight live HTTP checks: local API liveness/readiness plus anonymous-access denial for the admin session, products, categories, orders, customers and dashboard endpoints.
- The Doctor sends unauthenticated GET requests only. Its origin resolver accepts loopback HTTP hosts only and rejects public domains/remote IPs before network access. No login credentials, cookies, mutations, migrations or restart operations are used.
- Added `stage-doctor.test.js`; exact commit `61dfd038a541ddfec87ed2107e485db5abd87f4f`. PostgreSQL/Node workflow #1326 / run ID `49126665890`: **SUCCESS**; Node suite **305/305** passed and the non-superuser PostgreSQL migration job passed. Browser/payment-safety E2E #755 / run ID `49126665867`: **SUCCESS**, **10/10** passed.
- Separate Stage Doctor artifact: `mahgold-stage-doctor`, artifact ID `16681696759`, 5,314 bytes. It is generated but **not installed on cPanel**. The previous Stage Doctor output (12 checks) remains the only live-host Doctor evidence; the new HTTP checks have not yet been run on cPanel.
- Corrected the API README's active authorization summary to reflect the final owner decision: TOTP/recovery code only at login; existing admin modules use the same one-hour session plus CSRF; no per-operation step-up. Older stage-history notes are explicitly superseded.
- No Stage upload, cPanel change, app restart, database migration/write, Production/main/Cloudflare/DNS/Supabase change, payment activation, customer/order mutation or storefront visual change occurred.


## 2026-12-15 — Storefront/API contract foundation increment 1

- Scope: added `migration/api-v2/storefront-api-normalizers.js` and `storefront-api-normalizers.test.js` on the active development branch.
- Change: pure response normalizers for products, approved categories, public store settings, live 18k quote and site content. They unwrap the independent API envelopes, reject malformed/unsupported records, preserve server-supplied price fields without calculating or defaulting prices, and exclude private settings from the normalized public projection.
- Commits: implementation `3f0bfaa65f10f6fbeaa821e485c71a4ebe60d078`; tests `3409325e925bc7652b1ca82122f7ad2785fed87b`.
- Tests: source tests added, but no GitHub Actions workflow run is currently returned for exact commit `3409325e925bc7652b1ca82122f7ad2785fed87b`; do not claim CI pass.
- Host/deployment: no Stage or Production deployment, storefront UI change, API routing change, database operation, product/order/customer mutation, pricing calculation, payment activation, DNS, Cloudflare setting or Supabase change.
- Remaining: verify tests on exact commit; then wire the read-only public storefront domains one at a time. Price display remains blocked until the canonical auto/manual price contract is resolved. Customer auth/cart/order and checkout are not changed; checkout remains disabled.


## 2026-12-15 — Correct storefront API numeric normalizer

- Scope: `migration/api-v2/storefront-api-normalizers.js` only; no storefront integration or UI change.
- Source review found both numeric-string regular expressions were double-escaped in JavaScript regex literals. Valid integer product prices and decimal 18k quote strings were therefore rejected.
- Corrected the product price pattern to accept digit-only strings and the quote pattern to accept positive decimal-form strings; the existing normalizer tests already include representative valid product/quote values and malformed-value rejection.
- Previous exact code SHA `3409325e925bc7652b1ca82122f7ad2785fed87b` had PG13/Node workflow #1333 (run `49589948147`) fail at the Node test step; the exact failure output was not retrieved, so the regex defect is source-confirmed but is not claimed as the sole CI failure cause.
- Fix commit: `24434ef217d372c70ea4e2dfb4b488488a93db91`.
- Post-fix workflow lookup returned no run yet; fix verification is **pending**, not passed.
- Additional source audit: catalog API is already mounted at `/api`; it returns only four approved categories and marks auto/unknown prices unverified. Independent admin product writes remain manual-only. Legacy storefront still depends on Supabase and local demo/localStorage behavior. Public settings omit financial markup. Automatic-price parity and category/data reconciliation remain blockers before catalog cutover.
- No database, product, quote, order, customer, payment, media, UI, Stage host, Production, main, DNS, Cloudflare or Supabase changes occurred.
- Next: verify CI for fix SHA; then design the catalog adapter only after authoritative product/category and server-side price contracts are resolved.

- Verification progress update: PG13/Node workflow #1334, run `49592012114`, exact fix SHA `24434ef217d372c70ea4e2dfb4b488488a93db91`. The Node unit-test step (including the storefront normalizer tests) passed; the PostgreSQL 13 non-superuser migration job passed. The overall workflow was still reported `in_progress` at the last poll while the main job finalized; overall conclusion is not yet claimed.


## 2026-12-15 — Pricing parity evidence gate

- Confirmed exact fix SHA `24434ef217d372c70ea4e2dfb4b488488a93db91`: PostgreSQL 13/Node workflow #1334 / run `49592012114` completed **SUCCESS**. Node unit tests passed, including storefront normalizer tests; PostgreSQL 13 non-superuser migration job passed. Browser E2E #766 was cancelled and is not claimed.
- Re-read the historical pricing audit. It documents recovered historical SQL and unresolved parity points: source numeric typmods, intermediate decimal scale behavior, markup/VAT guards, source normalization, category differences and transaction/trigger semantics. Automatic pricing must remain unverified and disabled.
- Repeated offline Library search and inspected the historical `mahgold-independent-react` Git tree for source schema artifacts. No authoritative historical schema-only export was found. The known `zarin_stage2_supabase_schema.sql` is an earlier scaffold lacking the later pricing columns and must not be used to infer source typmods.
- Decision: stop pricing parity implementation until an existing owner-approved non-production schema-only export (no customer/order rows) is available. Do not query live/Production Supabase or assume target draft typmods match source.
- No code, database, Stage, Production, storefront, product, quote, order, customer, payment, media, DNS, Cloudflare or deployment changes in this evidence-gate step.
- Next: if an authoritative offline schema-only export already exists, inspect its exact `products` and `market_quotes` definitions; otherwise leave parity gate closed and continue only with independent non-mutating work that does not depend on unknown source typmods.


## 2026-12-15 — Storefront/API alignment contract map

- Performed a source-only audit of the legacy storefront content consumer, current Pages bridge/middleware, independent catalog/settings/quote routes, and independent content editor.
- Corrected the working assumption: site content is generic validated JSON; there is no enforced `slides` / `tiles` / `special_offers` schema. The old storefront expects its existing `storeName`, `slogan`, `top1`, `top2`, `phone`, `address`, `footer`, `categories`, `categoryImages`, `heroImages`, and `specials` keys.
- Confirmed current bridge only adapts legacy public site-content GET. Independent admin writes use `PATCH /api/admin/site-content`; the bridge does not adapt writes or other legacy Supabase domains.
- Catalog API scope is four approved categories; legacy category presentation is wider. Public store-settings API omits private markup. Gold quote API provides one validated live `gold_18k` quote and fails closed. These contracts are not safe for broad cutover without category, pricing and consumer mapping.
- Updated `PROJECT_STATE.md` with exact source findings and a staged, no-UI-change integration sequence. No runtime code, data, Stage host or production configuration changed.
- Next implementation increment: formalize/test the legacy site-content JSON contract against the independent API before switching additional storefront reads.


## 2026-12-15 — Executable site-content bridge contract tests

- Expanded `migration/api-v2/test/site-content-bridge.test.js` from source-text assertions to runtime tests using Node VM/Fetch primitives.
- Verified exact legacy response envelope and timestamp preservation, same-origin no-store GET behavior, write and unrelated-route pass-through, fail-closed 503 behavior for unavailable/malformed API responses, and coalescing of concurrent reads.
- CI exact commit `1ddd6a7909a83131167092ceed3a69a490b86696`: PostgreSQL 13/Node workflow #1335 run `49594850895` SUCCESS; isolated Node test step, non-superuser PostgreSQL job, bridge package parity and clean-install rehearsal passed. Browser E2E workflow #775 run `49594850501` SUCCESS, including read-only Stage readiness and public API/admin-shell contract checks.
- No runtime code, storefront/admin UI, database, business data, Stage config or Production changes; no deployment.
- Next: first read-only storefront content GET integration after confirming Stage Pages points to the Stage API origin and independent Stage content is populated. No live Supabase query/data transfer; no legacy writes or other Supabase endpoints changed.

## 2026-12-15 — Formalize the admin/storefront site-content contract

- Base HEAD: `ae26d539306d6b07f6cb2d0d8dd012d7509a9a7d`; the exact Cloudflare Pages Preview deployment for this branch commit completed successfully.
- Read-only Cloudflare configuration review confirmed Preview `MAHGOLD_API_ORIGIN=https://stage.mah-gold.ir`; no Cloudflare configuration was modified.
- Corrected the independent content editor's guidance to match the actual V102 storefront keys: `storeName`, `slogan`, `top1`, `top2`, `phone`, `address`, `footer`, `categories`, `categoryImages`, `heroImages`, and `specials`. Removed the incorrect `slides` / `tiles` / `special_offers` contract claims.
- Added an isolated route-level PATCH-to-GET round-trip test, expanded bridge and normalizer fixtures to the complete legacy shape, and added an editor-guidance contract assertion.
- No live Stage write, deployment, database migration, customer/product/order/quote/payment mutation, Production/main/DNS/Cloudflare setting change, or storefront visual change occurred.
- Live Stage content GET and the browser acceptance test (save a harmless test string in the admin editor, then refresh the public Stage storefront) remain pending. CI result will be recorded after completion.

## 2026-12-15 — Correct site-content guidance assertion

- Workflow #1337 / run `49598083122` on `b8a8893fa8ee9d983a4a75c50376994d9e394406`: PostgreSQL 13 non-superuser migration job passed; Node suite reported 318/319.
- The only failure was the newly added static assertion rejecting the unsupported key names even inside the explanatory warning. This was a false-positive test, not a runtime/editor contract failure.
- Narrowed the test to ensure unsupported keys are not presented as list-item contract fields, while preserving the explicit warning that they are not consumed by the storefront.
- Corrective exact-SHA CI is pending. No live Stage writes, deployment, host or database changes, Production/main/DNS/Cloudflare configuration changes, or customer/product/order/quote/payment mutations occurred.

## 2026-12-15 — Narrow unsupported-key assertion

- Re-read the test at commit `d11ca1b82905c9e1b2a9ba398b0e297fa786a40a` and found the first correction attempt had not changed the original assertion line.
- Replaced it with literal checks that `slides`, `tiles`, and `special_offers` are not presented as contract list items; their presence in the warning is allowed.
- Prior workflow #1337 / run `49598083122`: PostgreSQL 13 non-superuser job passed; Node suite had 318/319 due solely to the broad assertion.
- New exact-SHA CI remains pending. No live Stage or business-data mutation occurred.

## 2026-12-15 — Fix false-positive content guidance test

- Previous exact-SHA CI #1337 / run `49598083122`: PostgreSQL 13 non-superuser job passed; Node suite 318/319 due solely to a static assertion that rejected unsupported field names even in the warning text.
- The assertion is now a literal list-item check. It rejects `slides`, `tiles`, and `special_offers` only if they are documented as supported contract fields.
- The exact old assertion was verified absent from the changed file before creating this commit. New CI result is pending.
- No live Stage write, deployment to Production, host/database change, or business-data mutation occurred.

## 2026-12-15 — Extend read-only Stage site-content acceptance checks

- Exact code/test commit `575f27f3cd80e26f0e9530d2d5a22a635b8b7582`: PG13/Node workflow #1340 run `49598615008` **SUCCESS** (Node 319/319, PostgreSQL 13 non-superuser job success); browser E2E #782 run `49598614963` **SUCCESS** (10/10).
- Live Stage `/api/ready` succeeded. The optional Stage public/admin smoke step exposed an outdated assertion: `GET /admin` returns the direct HTML admin shell (HTTP 200), not the Pages middleware's 302 redirect. The step is best-effort and marked continue-on-error; this did not fail the overall E2E run.
- Updated the smoke test to accept either valid admin-shell response and to read-only verify `/api/site-content`, Stage root HTML, and the served `site-content-bridge.js` asset/target.
- No Stage writes, host changes, DNS changes, Production/main changes, DB migrations or customer/product/order/quote/payment mutations. Exact-SHA CI pending.

## 2026-12-15 — Load the content bridge directly from the storefront

- Browser E2E workflow #783 / run `49599080559`: local browser tests passed and live Stage `/api/ready` passed. The best-effort Stage smoke confirmed `GET /api/site-content` returned a valid object, the Stage root returned HTML, and `/site-content-bridge.js` was served with the correct independent API target; the smoke then failed because the live Stage root HTML did not reference the bridge.
- Root cause: the existing Pages middleware injected the bridge only on Pages-hosted HTML. The live Stage storefront host does not run that middleware.
- Added a synchronous `<script src="/site-content-bridge.js"></script>` to the storefront head before legacy inline logic. Removed only the HTMLRewriter injection from Pages middleware; its API/admin/media proxying and redirects remain. Updated source tests to assert direct script ordering and no duplicate middleware injection.
- Expanded the best-effort live Stage smoke logs to record whether the Stage root references the bridge and the number of public content keys without logging content values.
- No UI/layout/style change, no live Stage content write, no cPanel deployment, no DB migration, no Production/main/DNS/Cloudflare configuration change, and no business-data mutation. Exact-SHA CI and live Stage check remain pending.

## 2026-12-15 — Stage bridge source and packaging boundary

- Browser E2E workflow #784 / run `49599619754`: local browser tests passed; live Stage readiness passed. Read-only Stage checks confirmed `/api/site-content` returns a valid object with 0 keys, the root returns HTML, and `/site-content-bridge.js` is served correctly. The root HTML does not yet load the bridge.
- PostgreSQL workflow #1341 / run `49599619710`: non-superuser migration job passed; Node job failed only at the canonical/package bridge parity guard because the mirrored API package copy had not been synchronized with the updated root bridge comment/source.
- Synchronize `migration/api-v2/site-content-bridge.js` byte-for-byte with `site-content-bridge.js`; re-run exact-SHA CI.
- Live Stage content was not modified. No cPanel deployment, database migration, Production/main/DNS/Cloudflare configuration change, or customer/product/order/quote/payment mutation occurred.
- Remaining deployment gate: deliver the updated root `index.html` to the Stage storefront document root so the already-served bridge asset is loaded before legacy storefront scripts. Do not deploy to Production.

## 2026-12-15 — Align middleware regression test with direct bridge loading

- Workflow #1342 / run `49599995978`: PostgreSQL 13 non-superuser job passed; Node suite 318/319 because the old middleware test still expected HTMLRewriter injection.
- Updated only the obsolete test: assert API proxy configuration and no HTMLRewriter/element.prepend; direct bridge loading is independently asserted in the storefront bridge test.
- Current browser workflow #785 / run `49599995924` was in progress at inspection; result pending.
- No runtime behavior, UI appearance, Stage content, host, database, Production/main, DNS, or business data changed. Exact-SHA CI pending.

## 2026-12-15 — Correct middleware test assertion syntax

- Workflow #1343 / run `49600359553`: PG13 non-superuser migration job passed; Node test file failed to parse because the replacement regex was over-escaped.
- Replaced those regexes with direct string-presence/absence assertions. This changes only test code.
- Browser workflow #786 / run `49600359599` pending result; new exact-SHA workflows pending.
- No runtime, Stage, database, host, Production/main, DNS, Cloudflare config, or business-data changes.


## 2026-12-18 — Restrict public media delivery to active product assets
- Scope/files: `migration/039_public_media_active_product_only_pg13_DRAFT.sql`, `migration/tests/pg13-product-gallery-contract.sql`, `.github/workflows/mahgold-pg13-staging-tests.yml`.
- Change: public media metadata is now returned only for media linked to an active product through its primary `image_url` or ordered `product_media` gallery relation. Unassigned uploads, media linked only to inactive products, and media removed from a gallery remain private. The public route still requires the separate `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` Stage gate.
- Tests: extended the PostgreSQL 13 product-gallery contract regression to check active, unassigned, inactive, and cleared-gallery media visibility. Workflow applies migration 039 after 036–038 and runs the regression in its disposable database. Exact-HEAD workflow result is pending; no pass is claimed.
- Commits: migration `c76d01826eff1eb915e1c2ec190c0d08250bd069`; test `54ff461379a3e46331d91194667e3f369e2bdace`; workflow `78ff96870756e03f8718531d1b286dc77d1c8972`.
- Host/deployment evidence: none. No Stage migration, environment change, upload, restart, or deployment. No old media was deleted.
- Remaining work: verify exact-HEAD PostgreSQL 13 and Chromium E2E; after success, prepare a Stage-only rollout plan and request explicit approval for migrations 036–039 plus the public-read environment gate.
- Retest trigger: any change to migration 039, media metadata projection, product gallery schema, or test workflow.


## 2026-12-18 — Correct public-media integration test ordering
- Scope/files: `.github/workflows/mahgold-pg13-staging-tests.yml`, `migration/tests/pg13-public-media-read.test.js`.
- Change: applied migration 039 before the product-gallery regression in both the primary and non-superuser migration paths. Updated the runtime-role public-media integration test to link its fixture image to an active product and verify a separately uploaded unlinked image remains private.
- Test evidence: initial PG13 run `50160239962` failed because the product-gallery regression was accidentally invoked before gallery migrations. The workflow was corrected; exact-HEAD PG13 run `50160530571` and Chromium E2E `50160530603` are in progress. No success is claimed yet.
- Commits: runtime integration test `255fe584e04baeed0c4b7ec666ce5545c98ce9c0`; final workflow correction `3ad7d6a53e7ee450b5d48662fa1362a61f428902`.
- Host/deployment evidence: none. No Stage migration, env change, upload, restart or deployment. No old media was deleted.
- Remaining work: inspect corrected PG13 and Chromium results, then prepare a Stage-only rollout for explicit approval.


## 2026-12-18 — Preserve all published storefront media references
- Scope/files: `migration/039_public_media_storefront_references_pg13_DRAFT.sql`, `migration/api-v2/media-read-router.js` (unchanged), existing PostgreSQL media lifecycle regressions.
- Change: the initial active-product-only projection was too narrow: existing public behavior also serves images referenced by published site content and active category icons. The final migration preserves those public references while keeping unassigned uploads, inactive product/category assets, and gallery-detached media private. The migration was renamed to reflect the full storefront-reference policy.
- Tests: existing `pg13-media-admin-lifecycle.test.js` covers site-content and category references plus primary/secondary product gallery links; `pg13-public-media-read.test.js` covers runtime-role access for an active product image and denial for an unlinked upload; `pg13-product-gallery-contract.sql` covers inactive/cleared gallery privacy. Exact-HEAD PG13 run `50160839048` and Chromium E2E `50160838739` are pending.
- Correction history: PG13 run `50160530571` exposed the site-content/category reference regression; broadened the metadata predicate and reran.
- Host/deployment evidence: none. No Stage migration, env change, upload, restart or deployment. No old media was deleted.


## 2026-12-18 — Public media visibility PostgreSQL CI passed
- Exact tested code/workflow SHA: `9681f93aa670937823ff8ea46cf42c8e36251c55`.
- PostgreSQL 13.23/Node workflow run `50160839048`: **SUCCESS**. Both primary and non-superuser migration jobs passed. The run includes migration 039, product-gallery visibility contract, public-media runtime-role integration, media admin lifecycle (published site-content/category references and primary/secondary product gallery references), full Node suite, Sharp smoke test, deployment manifest and isolated Stage archive rehearsal.
- Browser E2E run `50160838739` was cancelled by subsequent documentation-only pushes. Its existing Chromium job was manually re-queued as attempt 2; browser result remains pending.
- No Stage deployment, database migration, environment change, upload, restart, Production/main/Supabase/DNS/Cloudflare change, or business-data mutation occurred.


## 2026-12-18 — Public media visibility gate: final CI verification
- PostgreSQL 13.23/Node workflow run `50160839048`: **SUCCESS**. Jobs `pg13-and-node-tests` and `pg13-non-superuser-migration` both passed.
- Chromium admin/payment-safety E2E run `50160838739`, attempt 3: **SUCCESS**.
- Both workflows tested code/workflow SHA `9681f93aa670937823ff8ea46cf42c8e36251c55`. The branch HEAD subsequently advanced through documentation-only updates; no application or migration source changed after the tested SHA.
- Migrations 036–039 remain draft-only. No Stage database migration, deployment, environment change, upload, cPanel restart, Production/main/DNS/Cloudflare/Supabase change, or customer/order/payment data mutation occurred. No old media was deleted.
- Next: verify current Stage migration/function state and deployment artifact contents, then present the exact Stage-only rollout for explicit approval.


## 2026-12-18 — Independent admin dashboard visual refinement
- Scope/files: `migration/api-v2/admin-dashboard.html`, `migration/api-v2/admin-dashboard.css`, `migration/api-v2/e2e/browser-admin.cjs`, `PROJECT_STATE.md`, `WORK_LOG.md`, `TEST_REGISTRY.md`.
- Change: Reworked only the independent admin dashboard page presentation. Preserved existing JS-consumed element IDs, endpoints, routes, navigation/session mechanism, current feature set, logo asset, and Shabnam-first font stack. Applied dashboard-specific dark black/gold styling after the shared theme without changing the shared theme or other admin pages. No mock sales data, chart, or new feature added.
- Tests and exact result: Chromium admin/payment-safety E2E run `50249046732` **SUCCESS**; PostgreSQL 13.23/Node run `50249046757` **SUCCESS**, including non-superuser migration job. The first browser attempt failed only on a stale login-button label assertion; corrected it and the exact final commit passed.
- Commit: HTML `65d3eec6f4ddac449ca54cd17a35f2695a05281a`; CSS `43e9420b10e4b1cca34067fbebe319dc0c95e745`; E2E `1aa5ebab2a9d71420025a3c97d4592ecb0086030`; E2E correction `58750dae977eaa26c27136766c0a7e43cbd1cfdb`; status documentation `d6905449eafe4dcf77cff1717515f60cd5ecbb54`.
- CI run/link: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/50249046732 ; https://github.com/mohammadgh65-arch/Mahgold/actions/runs/50249046757
- Host/deployment evidence: No Stage upload, cPanel restart, DB change, environment change, or Production change. Branch source only.
- Remaining work: User review; separate approval required before Stage packaging/deployment.
- Retest trigger (if any): Re-run browser E2E after dashboard markup/style/script changes; no database retest needed for dashboard-only CSS/HTML unless API/schema changes.



## 2026-12-18 — Visual site-content editor E2E correction and exact-HEAD CI
- Scope: corrected only `migration/api-v2/e2e/browser-admin.cjs` so the site-content editor test targets the current visual editor controls instead of the removed legacy `#contentJson` textarea.
- Browser assertions now exercise `#storeName` and the “ذخیره محتوای فروشگاه” button, then verify the PATCH request, CSRF header, no `x-admin-step-up` header, and expected `content` payload shape.
- Commit: `93f84f49edf46fda4601b7cd24d08ef81318023d` (`test(admin): align site content E2E with visual editor`).
- Exact-HEAD Chromium admin/payment-safety E2E run `50255102789`: **SUCCESS**; job `Chromium admin and payment-safety E2E` completed successfully.
- Exact-HEAD PostgreSQL 13.23/Node run `50255102987`: **SUCCESS**; jobs `pg13-and-node-tests` and `pg13-non-superuser-migration` completed successfully.
- PostgreSQL workflow emitted Stage deployment/bootstrap artifacts. Their presence does not establish that the package is safe/current for Stage or authorize deployment; contents still require inspection.
- No application/runtime source, SQL migration, package manifest, Stage file, cPanel setting, database, Production/main/DNS/Cloudflare Production/Supabase, customer/order/payment data, or live deployment was changed.
- Next: read-only inspect the exact deployment artifact and compare its manifest/files against current Stage state; obtain separate explicit approval before any Stage write or restart.


## 2026-12-18 — Stage visual content editor mismatch detected
- Added live Stage read-only checks for `/admin/site-content-editor`, its expected visual editor DOM markers, editor CSS/JS, shared admin theme and session asset. Commit: `6435af51799b7a08ee47af97da5d550812e89066`.
- Workflow run `50257142079` completed **FAILURE**. Isolated Chromium suite passed 10/10; live Stage `/api/ready` confirmed API and PostgreSQL readiness.
- Stage editor endpoint returned HTML, but it lacked expected current visual-editor marker `id="storeName"`. The read-only smoke correctly stopped; remaining editor asset checks did not execute. Treat Stage editor as stale/different from branch source until reconciled.
- Do not weaken the assertion. No server write, upload, restart, DB mutation, environment change or Production change occurred.
- Next: compare actual Stage files with the verified branch package and deploy only after a supported Stage-only server execution path is available.
- Evidence: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/50257142079
