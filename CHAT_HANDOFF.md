# Mahgold — New Chat Handoff

## For the user
If this chat reaches its limit, open a new chat **inside the same Mahgold project** and paste this exact message:

> ادامه پروژه مه‌گلد را از روی فایل‌های مرجع GitHub ادامه بده. ابتدا شاخه `mahgold-independent-backend-migration` را بررسی کن و به‌ترتیب `PROJECT_STATE.md`، `WORK_LOG.md`، `TEST_REGISTRY.md` و `migration/api-v2/README.md` را بخوان. آخرین Commit و CI را تازه بررسی کن. کارهای ثبت‌شده و تست‌های موفق را بی‌دلیل تکرار نکن. مستقیم از اولین کار باز و قابل‌اجرا ادامه بده. فقط روی شاخه توسعه کار کن؛ به `main`، نسخه منتشرشده فروشگاه، Supabase و داده‌های مشتریان دست نزن. مقصد استقرار Bia2Host است و درگاه پرداخت باید غیرفعال بماند.

No need to re-explain the hosting, database, project history or constraints.

## For the assistant
1. Read `PROJECT_STATE.md` first, then `WORK_LOG.md`, `TEST_REGISTRY.md`, and the detailed `migration/api-v2/README.md`.
2. Fetch the current branch HEAD and latest relevant CI. Do not rely on the SHA recorded in an older chat.
3. Read `docs/PROJECT_AUDIT_2026-12-08.md` and `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md` for exact legacy call sites, route/body/response differences, checkout safety, pricing formula mismatch and migration 023–025 dependencies.
4. Check recent commits and the actual tree before modifying anything.
5. Choose the first genuinely open item in `PROJECT_STATE.md`; do not rerun completed tests unless their recorded retest trigger applies.
6. Keep all work on `mahgold-independent-backend-migration`.
7. Append a truthful entry to `WORK_LOG.md`, update `TEST_REGISTRY.md` only with evidence, and update `PROJECT_STATE.md` after each meaningful checkpoint.
8. Do not claim Bia2Host deployment, live DB changes, or production readiness without direct evidence. Current connected tools do not provide cPanel/File Manager access.


## Critical current blockers recorded 2026-12-08

- Root `index.html` still uses Supabase Auth/PostgREST/Storage. V102 only bridges site-content GET.
- The storefront capture-phase checkout calls legacy Supabase RPC `create_customer_order`; never test against a connected DB.
- Legacy browser auto-price formula differs from independent SQL 023 formula. API product writes and checkout reject auto mode; public catalog omits `pricing_mode`, public settings omit markup.
- Installer 900 includes migrations 001–021, not 023–025. API manual quote/provider handoff routes depend on 024/025 functions; actual Stage DB schema is unverified.
- Only four approved categories: rings, necklaces, bracelets, bangles. Do not broaden.
- Next task: decide authoritative price formula/model from verified source data before coding adapters. Do not guess, execute 023–025, run checkout, or change live systems.


## Pricing evidence — do not repeat discovery

- Historical pricing SQL and function bodies were recovered from branch history and an existing encrypted backup restored only in disposable CI. Read `migration/PRICING_SOURCE_RECOVERY_AND_PARITY_AUDIT_DRAFT.md` and `migration/PRICING_STAGE22_PARITY_DECISION_DRAFT.md`.
- PG13 typmod-aware arithmetic parity run #47326551510 passed 4/4; synthetic trigger-runtime run #47328632560 passed. Full trigger/transaction parity remains uncertified because the backup snapshot and historical migration have different trigger event declarations.
- `migration/api-v2/pricing.js` is a pure calculator, not integrated into a complete API write/quote/checkout transaction. Migration 023 is absent from installer 900 and marked not deployed.
- Preserve fail-closed behavior. Do not query Production, run checkout, or execute migrations 023–025.


## Latest continuation point — 2026-12-08

- Latest known branch HEAD at the end of this work sequence must be fetched live; the pricing contract design document commit is `031e58e28a9f22df8c58ed123495988b7967d6d7`.
- Read `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` before coding. It is the current design baseline for pricing.
- The next task is to implement tests that freeze the public catalog projection and private admin financial-configuration contract, then synthetic PostgreSQL 13 transaction tests for quote/product atomic repricing, source/is_live changes, rollback and concurrency.
- Do not equate `default_markup_percent` with `seller_profit_percent`; the mapping is unresolved and must not be guessed.
- Keep automatic pricing writes and checkout fail-closed. Never run checkout against a connected DB. Payment remains disabled.
- Do not execute migrations 023–025 or append them to installer 900 without separate review and disposable PG13 validation.
- Preserve all boundaries: active branch only; no main/Production/Cloudflare/DNS/Supabase/live DB/host change; no test-order migration; no storefront visual redesign; no secrets in chat; no TinyFish.
\n- Follow-up cross-link commits: audit `4fe14be10566482a0661d5855308a6e49a432d1b` and contract matrix `f6fce6b8a5ea42f176054327a33a915f3ed9b536`; final observed branch HEAD `f6fce6b8a5ea42f176054327a33a915f3ed9b536`. Documentation-only; no CI run or application test is claimed.\n
## Latest continuation point — 2026-12-08 pricing contract increment 1

- Latest application/test commit: `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`; branch HEAD must be fetched live before any further work.
- Read `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` and latest section in `PROJECT_STATE.md`.
- Public catalog now projects a strict safe allow-list, `pricing_mode`, `pricing_status`, and `pricing_verified`; it does not expose internal financial fields. Automatic/unknown price remains unverified. Do not treat `pricing_verified` as checkout permission.
- Public categories/product filter and admin category/product writes enforce only انگشتر، گردنبند، دستبند، النگو. Admin product writes explicitly require manual mode; no default is inferred.
- Pure future private financial config validator exists, but no HTTP route or DB mutation exists for it. It rejects markup/default-markup aliases.
- CI run #873 (`47930521131`) passed on commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`: Node 257/257, PG13.23 main and non-superuser migration jobs passed. CI DB is disposable only.
- Next: synthetic PG13 tests for quote update fields independently, atomic rollback and concurrency/lock ordering; then review provenance and migration 023 category eligibility. Keep automatic pricing and checkout fail-closed. No live DB/Stage/cPanel/Cloudflare/Production changes.

- Additional browser verification: workflow #214, run ID `47930521177`, same tested code commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`, completed successfully; Chromium admin/payment-safety E2E 4/4 passed. This is CI browser evidence only, not a live-host deployment.


## Pricing transaction review — 2026-12-08

- Read section 8 of `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` before further pricing work.
- The intended quote write boundary is function-only: migration 003 grants runtime API SELECT-only access to `market_quotes`; 023 Talasanj ingestion and 024 MFA-gated manual quote mutation both invoke the shared repricer in their transaction; 025 creates a one-observation handoff authorization but does not mutate the quote. Do not add a generic quote trigger without a demonstrated authorized write path that bypasses these functions.
- Keep the 11 historical internal repricing categories separate from the four approved public/admin storefront categories. Never expose the extra legacy categories.
- Next: build disposable PostgreSQL 13.23 tests for runtime quote-table ACLs, independent changes to price/observation/source/live fields via supported functions, atomic rollback of quote/history/products/provenance/audit/authorization, and concurrent lock ordering. No migrations 023–025 on real databases.
- Latest tracking checkpoint includes decision commit `a9b74871255378d4628fb677a6ac11b79b3e89fc`, work log `e17e994f0a0cbc1ebda3965b26d3ca436ee3409d`, test registry `2835a15028381b71f43a3c710adda07337251eec`, and project state `18ba6d146f7f8dbc488742135fbf58292bab5e4d`. Fetch current branch HEAD before continuing.


## Quote mutation ACL test — 2026-12-08

- New test: `migration/tests/pg13-quote-mutation-privileges.test.js`.
- Workflow wiring: `.github/workflows/mahgold-pg13-staging-tests.yml`, after draft migrations 022–025.
- Test passed in PG13 workflow run `47980193990`; non-superuser migration job also passed. The full run and Chromium E2E were still in progress at the last check; refresh Actions before claiming full-suite success.
- Existing Stage 43C/43I/43J tests already cover provider/manual/handoff source and live-status transitions, atomic repricing rollback, and concurrency. Avoid duplicating those tests.
- Code commit `3d0730c08bf3dbcb1ec535d0393f62af8f142766`; workflow commit `e319414b97df3828ca1c97be1d448e955dc2b953`; TEST_REGISTRY `ad489f8297821854fd9542625b6838996d787f60`; WORK_LOG `1305f3e158231e0a3f4eecb48e9ac3782c63ebd6`; PROJECT_STATE `76750113954733777380f7a78d621b97b9692460`.
- Next: refresh GitHub Actions status for run `47980193990` and browser E2E `47980194000`. If both pass, the next engineering gap is explicit rollback proof for one-use provider-handoff authorization consumption and fixtures for the full historical 11-category internal repricing allow-list.
- Keep all SQL tests on disposable PG13 only. Never run draft 023–025 on real Stage/Production. No production, DNS, Supabase, Cloudflare, payment, checkout, or storefront changes.

## 2026-12-08 continuation checkpoint — category boundary

- Last category-boundary code commit: `2a494d409e4cf08514799af1b6420926dabd2c16`.
- Draft migration 013 now limits admin category creation/update to exactly four approved categories. Its PG13 test rejects all historical-only names from migration 023 and `نیم ست`.
- Existing atomic repricing test now seeds all 11 historical categories and asserts all 11 are repriced and receive provenance. Unsupported non-jewelry and manual-priced fixtures remain unchanged.
- PG13 run #48037618457 and browser E2E #48037618466 were pending when this checkpoint was authored. Verify exact SHA before marking tests passed.
- Continue with branch `mahgold-independent-backend-migration` only. Do not execute migrations 013/023 on a real DB or deploy. Production, Stage data, DNS, secrets, payments, customer/order records and approved storefront design remain untouched.
- Source of truth: `WORK_LOG.md`, `PROJECT_STATE.md`, `TEST_REGISTRY.md`, and this handoff.

## 2026-12-08 update — fixture cleanup retest

- Expanded Stage 43C test now passed on run #48037910794 after the provenance assertion was corrected to expect 13 rows; all 11 historic category rows were repriced and provenance created.
- That run then failed at Stage 43D because the test cleanup had not deleted provenance for the 11 new fixture IDs. Corrected cleanup in commit `3eddc78cd16988d8220e558636f261fc9ef97b16`.
- Fresh PG13 run #48038229051 is pending on exact code SHA `3eddc78cd16988d8220e558636f261fc9ef97b16`. Verify completion before claiming pass.

## 2026-12-08 — Category boundary verification result

- PG13 run #48038229051 completed successfully on exact code SHA `3eddc78cd16988d8220e558636f261fc9ef97b16`; both jobs passed.
- Verified: migration 013 admin category write allow-list is exactly four approved categories; category regression rejects historic-only categories; migration 023 reprices synthetic fixtures in all 11 historic categories and records provenance; cleanup removes every synthetic fixture.
- E2E run #48037910910 passed on the preceding code checkpoint; exact cleanup-only E2E run #48038229228 was cancelled, so do not claim exact-SHA E2E success.
- Next engineering step: continue from latest branch HEAD, audit the next pricing-contract risk and add only non-duplicative CI coverage. Do not execute draft migrations against actual Stage/production or deploy.

## 2026-12-08 — Product admin allow-list verified

- Follow-up audit found draft migration 012 product create/update accepted historical categories beyond the approved four. It now restricts product writes to `انگشتر`, `گردنبند`, `دستبند`, `النگو`; PG13 test rejects historical-only values.
- PG13 run #48038718198 completed success on exact test SHA `f1c3a2da73418c45f449a06dc834a77c9a05a279`; both jobs passed. Browser E2E run #48038718196 was cancelled and is not claimed.
- Together with PG13 run #48038229051, this verifies public catalog + admin category + admin product boundary of four categories, while repricing still processes all 11 historic internal categories.
- Continue from latest branch HEAD; next audit should inspect API/admin category response contracts and any alternate category mutation paths before frontend integration. No production/Stage migration or deployment.


## Latest continuation point — 2026-12-08 Stage 65 category API boundary

- Latest code/test SHA: `b3c5695731c8b379486ce9fb9c3657e56d3b9a67` before this documentation-only checkpoint; fetch branch HEAD before the next change.
- Category slug validation is now enforced in both Express and SQL function: انگشتر/rings, گردنبند/necklaces, دستبند/bracelets, النگو/bangles. Regression calls SECURITY DEFINER function as runtime API role and rejects mismatched slug.
- OpenAPI now constrains product/category request schemas and public product category filter to the four approved categories. Product write requires explicit manual mode.
- Exact PG13 run #886 / `48042208432` passed both jobs; exact-SHA browser E2E #271 / `48042208378` passed.
- Public GET category/product endpoints constrain results to four approved categories. Admin POST/PATCH product/category writes require session + CSRF + scoped MFA; API role has no direct catalog DML.
- Important uncovered gap: no `GET /api/admin/products` or `GET /api/admin/categories` routes are mounted. Admin catalog read/list workflow is not complete; do not claim product/category admin UI is ready. Next: define protected admin read projection and tests, then frontend contract.
- Historical 11-category internal repricing remains separate and verified in PG13 run `48038229051`.
- No real database/migration, Stage host, Production, DNS, Supabase, Cloudflare, payments, checkout, or storefront visuals were changed. No live secrets used. Keep checkout/payment disabled and automatic pricing fail-closed.


## Latest continuation point — 2026-12-08 Admin catalog read API

- Current implementation checkpoint: `4da499cb7b05b9257519abe88bcee39a6484748f` on `mahgold-independent-backend-migration`.
- Added protected GET admin product/category lists with session + CSRF, active-state filtering, bounded pagination and deterministic ordering.
- Product and category results are explicit safe projections; product financial internals, customer/order data and audit payloads are not selected or returned.
- OpenAPI updated and exact-SHA validation passed: PG13/Node run `48045123530` success; Chromium admin/payment-safety E2E run `48045123455` success.
- Previous Stage 65 note about missing admin GET list endpoints is superseded by this checkpoint. The browse/edit frontend UI is still not implemented/wired.
- Next: build the independent admin product/category UI on these endpoints and existing MFA/CSRF contracts. Preserve approved store visuals; manual pricing only; no payment/checkout activation.
- Continue only on this branch. No main/production/Cloudflare/DNS/live DB/Supabase/host changes; no real migrations; no customer/order/payment data modifications; no TinyFish.


## 2026-12-08 — Admin catalog category edit browser verification

- Exact code/test SHA: `0e6489d2654e20e1115bb4868ccbc69b7d57650e`.
- Added a Chromium E2E test for editing an existing approved category through the independent admin workspace.
- The test verifies the `PATCH /api/admin/categories/:categoryId` request, canonical `گردنبند/necklaces` pair, CSRF token, scoped `category.catalog` MFA proof, and submitted description/icon/sort/active fields.
- Browser workflow run `48074189767` passed on the exact SHA: **7/7 Chromium tests passed**, including catalog product creation and category editing. An earlier test attempt exposed a race in the test assertion; it was corrected to await the completed PATCH response. No application write was made to any live database.
- The PostgreSQL/Node workflow run `48073952555` also passed on the preceding test-only SHA `bb96c79e20e554fa7d58fe063edcf529f8773d8f`; no SQL or migration files changed after that run.
- This remains source + isolated CI evidence only. No cPanel deployment, Stage/Production database, DNS, Cloudflare settings, Supabase, payments, checkout, customer/order data, or approved storefront visuals were changed.
- Next: add equivalent browser coverage for product editing and category creation, then audit the end-to-end catalog UI contract and regenerate the Stage artifact only after the code checkpoint is stable. Keep all live deployment and configuration changes blocked pending explicit approval and a verified Stage-only API origin.
