# Mahgold Test Registry

Purpose: prevent unnecessary repeated tests. A result is valid only for the code, database version, configuration and environment recorded with it.

## Rules
- Before executing a test, inspect this registry and the last relevant commit.
- Reuse a passing result when its code/dependency/migration and environment fingerprints are unchanged.
- Re-run only when a dependency changed, relevant source/migration changed, environment differs, prior result is inconclusive, or a regression is suspected.
- A CI test is not a host smoke test. A staging test is not a production test.
- Never record "passed" without a run URL/ID, exact commit and test scope.
- Unknown means unknown; do not turn an old conversational report into fresh verification.

## Existing evidence reconstructed on 2026-12-03

| Test ID | Area | Last known evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| CI-PG13 | PostgreSQL 13 migration/integration suite | CI #419 success on pre-tracking HEAD `136929c50d9aeb3577d41756e834be70b1debd19`; earlier runs #317/#326/#327 and #404 also documented in migration README | Pass in CI, staging only | Re-run only after relevant SQL/API/test/dependency changes; do not infer host DB applied |
| SEC-PROXY | Cloudflare/backend proxy fail-closed behavior | Commit `136929c50d9aeb3577d41756e834be70b1debd19`; CI #419 successful | Pass in CI | Re-run if proxy code/config/test changes |
| CORS-CART-PUT | Exact-origin CORS preflight for authenticated cart PUT | `cors-policy.js` + `cors-policy.test.js`; app wiring commit `de34092e5c9e950cafcf9e5bd69c096ce01acd1f`; CI #422 passed | Pass in CI | Re-run if CORS policy, allowed headers/methods, or cart transport changes |
| DB-HOST-V1 | Bia2Host Node v1.5.0 PostgreSQL connectivity | Reported successful in prior session on 2026-11-29 | Historical report; not freshly verified | Reuse as history; verify only if host config/runtime changes or new evidence needed |
| DB-HOST-TABLES | Bia2Host destination table population | Reported 7 public tables present and empty on 2026-12-02 | Historical report | Do not repeat basic audit unless schema/data import occurs |
| API-HOST-V1 | v1.5.0 route coverage | Historical report: health/db-check/db-tables/db-summary/products available; auth/me, auth/login, orders and cart returned 404 | Known limitation in old host version | Do not spend time rechecking v1 if replacing it with v2; compare deployed source/runtime only when access is available |
| MEDIA-45E | image decode/re-encode and WebP sanitization | Documented tests in `migration/api-v2/README.md`; CI/staging | Pass in CI per stage documentation | Host-specific Sharp/libvips compatibility remains untested |
| MEDIA-GALLERY | authenticated gallery lifecycle | Stage 45F/45G and HTTP tests documented; CI/staging | Pass in CI per stage documentation | Re-run after gallery route/schema changes; host storage config remains untested |
| MEDIA-PUBLIC-STOREFRONT-REFERENCES | Public media visibility boundary | Draft migration `039_public_media_storefront_references_pg13_DRAFT.sql`; `pg13-product-gallery-contract.sql`, `pg13-public-media-read.test.js`, and `pg13-media-admin-lifecycle.test.js`; PostgreSQL/Node run `50160839048`, exact SHA `9681f93aa670937823ff8ea46cf42c8e36251c55` | **Passed in PostgreSQL 13.23 CI**; browser E2E rerun attempt 2 pending (`50160838739`) | Both primary and non-superuser migration paths passed. Allows media referenced by active products, published site content, and active category icons; unassigned, inactive-product/category, tombstoned, or gallery-detached assets stay private. Public HTTP delivery still requires `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1`. No Stage migration. |
| CONTENT-API | site-content read/write protection | Stage 46A and PostgreSQL integration tests documented | Pass in CI per stage documentation | Re-run after API/SQL contract changes |
| CONTENT-EDITOR | independent editor UI and route syntax | Stage 46D; CI #404 passed | Pass in CI | Legacy storefront wiring is not covered and remains open |
| TALASANJ-LIVE | live Talasanj provider authentication/sync | Historical prior attempts returned HTTP 401 `bad_key` with old key | Failed historically / current state unknown | Recheck only with valid current secret on isolated staging; never expose key |
| ADMIN-ORDERS-LIST | Administrator order queue/read projection | Stage 47 migration 020 + GET /api/admin/orders + HTTP/PG13 integration; CI #433 passed on 6d31eec7e76b5db170a655b9a6ac3cd8f6b05444 | Pass in CI/staging | Re-run if route validation, SQL projection, schema or workflow changes; host deployment remains unverified |
| STORE-E2E | live storefront + independent API integration | No evidence of completed end-to-end run | Not run / unverified | Must run after frontend integration on isolated staging |
| ADMIN-E2E | independent admin login/MFA/editor/gallery on Bia2Host | No host evidence | Not run / unverified | Run after host deployment and secure env/storage setup |
| DEPLOY-BIA2 | v2 deployment to Bia2Host | README explicitly says not deployed | Not deployed | Requires authorized host deployment and smoke-test evidence |
| BACKUP-RESTORE | destination backup and restore drill | No verified result in current record | Not run / unverified | Required before cutover |

## Required evidence fields for each new test
- Test ID and exact scope
- Commit SHA
- Environment and PostgreSQL/Node versions
- Command or workflow/run ID
- Pass/fail and concise output
- Date
- Whether it ran in CI, isolated staging, Bia2Host, or production
- Next retest trigger


| ADMIN-ORDER-UI | Independent `/admin/orders` UI contract + syntax | CI #440 success, run `47074772513`, commit `856fbe1f71302145b652a40152811e7f4fc3a826` | Pass in CI | Covers route mount, required controls, protected list request, cursor pagination and MFA-scoped status updates; static contract test, not browser E2E. Staging only. |


| PAGES-PREVIEW-ROUTING | Cloudflare Pages preview /api proxy readiness | Read-only smoke test on preview for branch commit c9a71c1410ee513065266aeaf6208487c26f29cc; /api/health returned HTTP 503 because Preview MAHGOLD_API_ORIGIN is absent | Blocked by configuration | Retest only after a verified isolated staging API origin is available and the Preview variable is configured |
| HOST-STAGE-HEALTH | Bia2Host stage API health routing | 2026-12-03 public HTTP check: https://stage.mah-gold.ir/api/health returned storefront HTML, not API JSON | Failed / misrouted | Retest after host Passenger/vhost routing is changed; do not repeat before configuration changes |
| API-PRODUCTION-HEALTH | Existing api.mah-gold.ir public health endpoint | 2026-12-03 public HTTP check returned JSON identifying Mahgold API v2.0.0; /api/products returned 9 product records | Responding; isolation unknown | Do not use as staging origin until database and environment isolation are proven |


## 2026-12-08 audit additions

| Test ID | Area | Latest evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| CI-CURRENT-HEAD | Full Node/PostgreSQL CI on application-code HEAD | No Actions run found for `155aab20a7a69408f73bd156228598abe50c3afe`; parent `b014bf951af5d042f7597b16ffc6c332e1679f51` passed run #863 / `47865968986` | Pending on current HEAD | Run full workflow after latest app-code changes; do not cite parent run as HEAD validation |
| ADMIN-OTP-UI | Independent admin email OTP request/resend UI | Current HEAD changes `admin-site-content.js`; existing test checks form/route strings but not countdown behavior; no current-HEAD CI | Partial source coverage | Add DOM/behavior tests for cooldown, duplicate clicks, server cooldown, error recovery and verification visibility |
| EMAIL-DELIVERY-STAGE | Real SMTP/Resend OTP delivery | Adapter and protocol test code exist; no successful real Stage delivery evidence | Not verified | Only test after isolated Stage environment and approved provider settings are confirmed; never expose secrets |
| STORE-INDEPENDENT-API | Storefront calls independent API instead of Supabase | `index.html` still uses Supabase Auth/PostgREST/Storage; V102 bridge only adapts site-content GET | Blocked / not integrated | Add route/field contract matrix and tests before switching each domain |
| BOT-INTEGRATION | Bot/Telegram workflow | No bot router/worker found in inspected `migration/api-v2` source inventory or app mounts | Not implemented / no evidence | Implement only if a concrete bot requirement and platform are confirmed |
| HOST-STAGE-ISOLATION | Stage hostname/database/private media isolation | Historical host observations exist; current host app root, env values, DB identity and media canonical path not freshly verified | Not verified | Recheck only through authorized Stage access; do not use `api.mah-gold.ir` as Stage without isolation proof |
| BACKUP-RESTORE | Isolated Stage backup/restore | Prior export reported; no verified restore drill | Not run / unverified | Must pass before migration/cutover |

Latest parent-commit evidence:
- Browser E2E run #163: `47865968975`, success.
- PostgreSQL 13/API run #863: `47865968986`, success.
- Both belong to parent `b014bf951af5d042f7597b16ffc6c332e1679f51`, not current application-code HEAD `155aab20a7a69408f73bd156228598abe50c3afe`.



| STORE-CONTRACT-MATRIX | Legacy storefront/API route, field and auth contract parity | Read-only comparison completed 2026-12-08; mismatches documented in `docs/PROJECT_AUDIT_2026-12-08.md` | Audit complete; implementation not started | Add adapter contract tests for arrays/wrapped responses, field normalization, quote symbol, OTP/session cookies, CSRF, cart and media; keep checkout disabled |
| ADMIN-FEATURE-PARITY | Independent admin product/category/quote operations | API mutation routes exist, but matching independent UI was not found; legacy embedded admin still uses Supabase | Gap confirmed | Add independent UI and browser tests before removing legacy admin access or handing over |



| CHECKOUT-LEGACY-RPC-SAFETY | Avoid creating orders during migration tests | Source inspection confirms `index.html:1582-1598` invokes Supabase `create_customer_order` RPC and can reserve stock if connected | Source risk confirmed; no request executed | Never run checkout handler against connected DB; use mocks only; keep checkout disabled pending explicit approval |
| PRICE-PARITY-CONTRACT | Preserve storefront auto-price calculation | `computedPrice()` requires `pricing_mode`, quote base, weight, karat and markup; API public catalog omits `pricing_mode`, public settings omit markup; admin settings only saves store name | P0 contract gap | Design canonical server-authoritative pricing and protected markup contract; test manual/auto rounding, stale/missing quote and permissions before switching catalog |
| STOREFRONT-LEGACY-CALLSITE-MAP | Map all legacy Auth/PostgREST/Storage calls to API | Matrix recorded in `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`; exact source lines and API route mismatches listed | Audit complete; no integration tests yet | Add pure normalizer tests then browser integration tests; do not globally replace origin |



| AUTO-PRICE-PARITY | Match legacy and independent automatic pricing | Legacy UI formula differs from SQL 023 formula; SQL 012 rejects auto product writes; SQL 005/006 reject auto checkout; API omits pricing_mode and public markup | P0 blocker confirmed | Reconcile authoritative legacy formula/data; test all formula modes/rounding and stored-price provenance before enabling auto-price |
| MIGRATION-023-025-DEPENDENCIES | Ensure API quote actions have required DB functions | Installer 900 contains 001–021 only; API manual quote route depends on 024, provider handoff on 025; 023 repricing explicitly not deployed | Dependency gap in reviewed installer; live Stage schema unverified | Do not assume functions exist; perform read-only Stage schema verification after approval; review/test migrations separately |
| APPROVED-CATEGORY-ALLOWLIST | Enforce only four approved storefront categories | Draft schema 001 and product mutation SQL 012 allow wider categories than rings, necklaces, bracelets, bangles | Contract mismatch confirmed | Add tests and separately reviewed Stage-only migration; do not expose other categories |



| PRICING-SOURCE-RECOVERY | Recover historical pricing formula and numeric metadata | Historical SQL/function bodies and encrypted-backup schema/function metadata documented in `migration/PRICING_SOURCE_RECOVERY_AND_PARITY_AUDIT_DRAFT.md`; no live DB query | Evidence recovered; full parity not certified | Reuse existing evidence; do not repeat source discovery or query Production |
| PRICING-PG13-TYPmod-PARITY | Compare BigInt calculator with recovered PostgreSQL expressions | Run #47326551510 passed 4/4 typmod-aware arithmetic vectors | Passed for covered vectors only | Retest only when calculator/formula changes; does not prove trigger wiring |
| PRICING-TRIGGER-RUNTIME | Verify recovered backup trigger behavior on synthetic PostgreSQL | Run #47328632560 passed in a clean synthetic PG13 database | Passed for reproduced backup snapshot behavior | Preserve documented source-vs-backup trigger event discrepancy; do not copy trigger wiring blindly |
| PRICING-API-INTEGRATION | Wire calculator, quote ingestion, product mutation and checkout atomically | `pricing.js` remains pure; SQL 023 absent from installer 900; API save/checkout fail closed for auto products | Not integrated / release blocker | Design and test a server-authoritative transaction and migration sequence; do not enable auto pricing yet |



| PRICING-CONTRACT-DESIGN | Server-authoritative pricing contract and migration/test plan | `docs/PRICING_CONTRACT_DECISION_2026-12-08.md`, commit `031e58e28a9f22df8c58ed123495988b7967d6d7`; reviewed current catalog/admin/pricing source and recovered PG13 artifacts | Design baseline complete; no new tests executed | Next: add public projection/private admin schema tests; synthetic PG13 atomic quote/product transaction, source/is_live event, rollback, concurrency, rounding and audit tests. Reuse arithmetic run #47326551510 (4/4 covered vectors) and trigger run #47328632560; do not claim full parity from them. Auto pricing and checkout remain fail-closed. |

| PRICING-PUBLIC-CATALOG-CONTRACT | Public catalog price status, safe field projection and four-category allow-list | `catalog.js` + `catalog.test.js`; GitHub Actions #873 / `47930521131` | Passed; Node suite 257/257; PG13.23 main + non-superuser jobs passed | Keep auto/unknown pricing unverified; do not infer checkout eligibility from `pricing_verified`. Add provenance projection only after the migration and trigger tests pass. |
| PRICING-PRIVATE-CONFIG-SCHEMA | Exact future admin-only financial configuration shape and NUMERIC typmods | `pricing-contract.js` + `pricing-contract.test.js`; run #873 | Passed; validator is pure and not mounted as an HTTP endpoint | Add session + CSRF + scoped MFA + audit-backed DB function only after migration review; never accept legacy markup aliases. |
| ADMIN-MANUAL-ONLY-PRICE-WRITES | Explicit pricing mode and approved category validation | `admin-business.js` + `admin-business.test.js`; run #873 | Passed; automatic writes rejected before DB mutation | Preserve manual-only write behavior until automatic pricing parity and protected financial configuration are certified. |

| PRICING-ADMIN-BROWSER-SAFETY | Browser regression for administrator and payment safety surfaces | Chromium workflow #214 / `47930521177`, tested code commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca` | Passed 4/4; CI only | No storefront visual changes; this does not prove deployment or real OTP delivery. |


## 2026-12-08 pricing mutation-boundary review

| Test ID | Area | Latest evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| PRICING-MUTATION-ACL | Ensure runtime API cannot directly mutate market_quotes and must use approved SECURITY DEFINER functions | Source review of draft 003/023/024/025 recorded in `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` | Design/source review only; NOT executed | Add disposable PG13 role-privilege assertions after the exact installer/dependency sequence is defined |
| PRICING-QUOTE-FIELD-COVERAGE | Repricing/eligibility after independent price_toman, observed_at, source and is_live changes | Source review: 023 Talasanj ingestion and 024 manual quote function both write source/live flags and explicitly call shared repricer; 025 only authorizes handoff | Source path understood; runtime behavior NOT tested | Add function-level PG13 tests for each field through supported mutation functions; do not test direct UPDATE as an authorized path |
| PRICING-CATEGORY-SCOPE | Separate internal historical repricing eligibility from public storefront category allow-list | Historical source and 023 use 11 internal categories; catalog/admin contract uses four approved categories | Decision documented; tests pending | Synthetic PG13 fixtures must cover all 11 internal categories and public contract tests must continue to enforce four |
| PRICING-ATOMIC-ROLLBACK-CONCURRENCY | Quote/history/product/provenance/audit atomic rollback and concurrent writer serialization | Draft source review only; no new CI run | Not tested in this checkpoint | Add disposable PG13 failure injection and concurrent Talasanj/manual transaction tests before migration approval |


## 2026-12-08 — Quote mutation privilege regression

| Test ID | Area | Implementation | Latest result |
|---|---|---|---|
| PRICING-MUTATION-ACL | Ensure runtime API cannot directly INSERT/UPDATE/DELETE `public.market_quotes`; only approved SECURITY DEFINER quote functions are executable | Added `migration/tests/pg13-quote-mutation-privileges.test.js`; wired immediately after migrations 022–025 in `.github/workflows/mahgold-pg13-staging-tests.yml` | GitHub Actions run 47980193990: dedicated test step **success** on disposable PostgreSQL 13.23; non-superuser migration job **success**. Overall workflow was still finalizing when recorded. |
| PRICING-QUOTE-FIELD-COVERAGE | Validate price/observed_at/source/is_live mutation semantics through supported operations | Existing Stage 43C/43I/43J tests already cover provider ingestion, manual source with `is_live=false`, provider handoff to `source=talasanj,is_live=true`, and repricing. | Existing tests remain in the same PG13 workflow; new ACL test closes the direct-table-write boundary gap. |

## 2026-12-08 — Provider handoff rollback coverage extension

| Test ID | Area | Code checkpoint | Status | Retest trigger / note |
|---|---|---|---|---|
| PG13-HANDOFF-ROLLBACK | Stage 43J provider handoff audit-failure atomicity | Corrected test commit `039b03e0433188190f553b63fc28968863c6659a`; owner-role snapshots + API-role ingestion | Retest pending: first attempt #48036328736 failed because snapshot SELECTs used the API role; corrected run #48036677220 is in progress | Verify completed run #48036677220 on exact SHA; disposable PG13.23 only. Keep API role without private table SELECT grants |

## 2026-12-08 — Historical repricing vs public/admin category boundary

| Test ID | Area | Code checkpoint | Status | Retest trigger / note |
|---|---|---|---|---|
| CATEGORY-BOUNDARY-11v4 | 11 historical internal repricing categories vs 4 approved storefront/admin categories | Admin allow-list/test `03ba2c7db2989bbac41683b305bc65b62e304816`; 11-category fixture + complete cleanup `3eddc78cd16988d8220e558636f261fc9ef97b16` | **Pass in disposable PG13.23 CI** — run #48038229051 completed success on exact SHA `3eddc78cd16988d8220e558636f261fc9ef97b16`; both `pg13-and-node-tests` and `pg13-non-superuser-migration` passed. Stage 43C and Stage 42A category regression steps passed | Re-run only if migrations 013/023, category contract, repricing function, fixture or workflow changes. No real DB execution implied |

## 2026-12-08 — Product admin four-category allow-list

| Test ID | Area | Code checkpoint | Status | Retest trigger / note |
|---|---|---|---|---|
| PRODUCT-CATEGORY-4 | Admin product create/update category validation | Migration 012 `bbafaabb0d08ddb1f1b58e50dc61328cdf23f65b`; PG13 test `f1c3a2da73418c45f449a06dc834a77c9a05a279` | **Pass in disposable PG13.23 CI** — run #48038718198 success on exact SHA; both PG13 jobs passed | Re-run only if migration 012, product admin validation or test/workflow changes. Exact-SHA browser E2E was cancelled and is not claimed |


## 2026-12-08 — Category canonical slug and OpenAPI boundary

| Test ID | Area | Evidence | Status | Notes |
|---|---|---|---|---|
| CATEGORY-CANONICAL-SLUG-DB | Ensure runtime DB function cannot create allowed category with a noncanonical slug | Migration 013 + `pg13-admin-category-mutations.test.js`; run #886 / `48042208432`, exact SHA `b3c5695731c8b379486ce9fb9c3657e56d3b9a67` | Passed | Tested under `mahgoldi_mahgold_api`; mismatch rejected with SQLSTATE 22023. |
| CATEGORY-OPENAPI-ENUM | Keep OpenAPI aligned with four public/admin category names and canonical slugs | `openapi.yaml` + `openapi-contract.test.js`; run #886 | Passed | Product write requires explicit `manual` pricing mode. |
| CATEGORY-API-BOUNDARY-AUDIT | No alternate public/customer/guest category mutation path; API role cannot directly write catalog tables | `app.js`, routers, migrations 003/012/013, API inventory; PG13 run #886 | Passed for inspected mounted routes and DB grants | No admin GET product/category list route is currently mounted; this remains a frontend integration prerequisite, not a passing feature. |
| CATEGORY-PUBLIC-FOUR-VS-INTERNAL-ELEVEN | Preserve four storefront/admin categories and 11 internal repricing categories | PG13 run `48038229051` + run #886 | Passed | 11-category internal repricing remains unchanged and is not public/admin-visible. |

- Chromium admin/payment-safety E2E run #271 / `48042208378` passed on exact SHA `b3c5695731c8b379486ce9fb9c3657e56d3b9a67`.


## 2026-12-08 — Admin catalog read projection

| Test ID | Area | Evidence | Status | Notes |
|---|---|---|---|---|
| ADMIN-PRODUCT-LIST | Protected admin product listing | `admin-business.js` + tests; exact SHA `4da499cb7b05b9257519abe88bcee39a6484748f`, PG13 run `48045123530` | Passed | Admin session + CSRF; four-category filter; active state; bounded pagination; sensitive columns excluded. |
| ADMIN-CATEGORY-LIST | Protected admin category listing | Same exact SHA and PG13 run | Passed | Includes inactive rows on request; four-category boundary; bounded pagination. |
| ADMIN-CATALOG-OPENAPI | OpenAPI covers admin product/category GET routes | `openapi.yaml` + contract tests; same exact SHA | Passed | `GET /api/admin/products` and `GET /api/admin/categories` are documented. |
| ADMIN-CATALOG-E2E | Browser/admin/payment-safety regression | E2E run `48045123455` on exact SHA | Passed | Payment safety remains unchanged. |



## 2026-12-08 — Admin catalog category edit browser verification

- Exact code/test SHA: `0e6489d2654e20e1115bb4868ccbc69b7d57650e`.
- Added a Chromium E2E test for editing an existing approved category through the independent admin workspace.
- The test verifies the `PATCH /api/admin/categories/:categoryId` request, canonical `گردنبند/necklaces` pair, CSRF token, scoped `category.catalog` MFA proof, and submitted description/icon/sort/active fields.
- Browser workflow run `48074189767` passed on the exact SHA: **7/7 Chromium tests passed**, including catalog product creation and category editing. An earlier test attempt exposed a race in the test assertion; it was corrected to await the completed PATCH response. No application write was made to any live database.
- The PostgreSQL/Node workflow run `48073952555` also passed on the preceding test-only SHA `bb96c79e20e554fa7d58fe063edcf529f8773d8f`; no SQL or migration files changed after that run.
- This remains source + isolated CI evidence only. No cPanel deployment, Stage/Production database, DNS, Cloudflare settings, Supabase, payments, checkout, customer/order data, or approved storefront visuals were changed.
- Next: add equivalent browser coverage for product editing and category creation, then audit the end-to-end catalog UI contract and regenerate the Stage artifact only after the code checkpoint is stable. Keep all live deployment and configuration changes blocked pending explicit approval and a verified Stage-only API origin.


## 2026-12-13 — Stage Doctor API boundary checks

| Test ID | Area | Evidence | Status | Notes |
|---|---|---|---|---|
| STAGE-DOCTOR-API | Local API liveness/readiness and anonymous admin-route authorization boundaries | `stage-doctor.js` + `stage-doctor.test.js`; PG13/Node run #1326 (`49126665890`), exact SHA `61dfd038a541ddfec87ed2107e485db5abd87f4f` | **Passed in CI** | Node suite 305/305; loopback-only origin enforcement; only unauthenticated GETs. Browser E2E #755 (`49126665867`) passed 10/10. Live cPanel execution of the new HTTP checks is still pending; no deployment is implied. |


## 2026-12-18 — Admin dashboard visual refresh
| Test ID | Area | Last known evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| ADMIN-DASHBOARD-UI | Independent admin dashboard RTL layout, dark theme, existing metric slots and login shell | Chromium E2E run `50249046732`, exact tested code commit `58750dae977eaa26c27136766c0a7e43cbd1cfdb`; PostgreSQL/Node workflow `50249046757` also succeeded | **Passed in CI** | Browser E2E asserts RTL, dark computed colors, seven existing live metric slots, login controls and navigation. No Stage deployment. Re-run after dashboard HTML/CSS/JS or shared navigation changes. |


## 2026-12-18 — Visual site-content editor browser regression
| Test ID | Area | Last known evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| ADMIN-SITE-CONTENT-EDITOR-E2E | Visual site-content editor save flow, PATCH payload, CSRF and step-up boundary | Chromium admin/payment-safety E2E run `50255102789`, exact code SHA `93f84f49edf46fda4601b7cd24d08ef81318023d` | **Passed in CI** | Test targets the current `#storeName` field and “ذخیره محتوای فروشگاه” control; verifies PATCH body and headers. Re-run after editor HTML/JS or session/CSRF contract changes. No Stage deployment is implied. |
| CI-PG13-EXACT-HEAD | PostgreSQL 13.23/Node suite and non-superuser migration path on current editor-test commit | Run `50255102987`, exact head SHA `93f84f49edf46fda4601b7cd24d08ef81318023d`; jobs `pg13-and-node-tests` and `pg13-non-superuser-migration` | **Passed in CI** | This commit changed only browser test code; no SQL/runtime migration was introduced. Re-run after relevant SQL/API/dependency changes. CI success does not prove Stage DB state. |


## 2026-12-18 — Live Stage visual editor smoke
| Test ID | Area | Last known evidence | Status | Retest trigger / note |
|---|---|---|---|---|
| STAGE-SITE-CONTENT-VISUAL-EDITOR | Live Stage editor HTML contract and editor/theme/session assets | Browser workflow run `50257142079`, workflow commit `6435af51799b7a08ee47af97da5d550812e89066` | **Failed — Stage mismatch** | Stage `/admin/site-content-editor` returned HTML without expected `id="storeName"`; API/database readiness passed. Asset checks after the DOM assertion were not reached. Do not relax the assertion; reconcile Stage files and rerun after Stage-only deployment. |
