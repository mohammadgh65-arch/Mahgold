## Latest checkpoint — 2026-12-20 (reference homepage integrated into storefront-v2; verification pending)

- User instructed to continue integrating the supplied Mah Gold HTML reference into the isolated `storefront-v2` public storefront.
- Updated only `storefront-v2/index.html`, `storefront-v2/storefront.css`, and `storefront-v2/storefront.js` on `mahgold-independent-backend-migration`.
- Integrated the reference hero composition (floating labels, center brand band, title/CTA), marquee, atelier process cards, visual style configurator, testimonial, contact section, footer links, and selectable theme skins. Existing logo asset remains `/grok_1797455465675.jpg`; existing Vazirmatn font and storefront color baseline remain the default.
- Preserved existing dynamic product/category/gold-rate loading from `/api/products`, `/api/categories`, and `/api/market-quotes/gold-18k`; no API, backend, database, admin, authentication, payment, cart/order, route, or deployment changes.
- The configurator is explicitly presentation-only; it does not calculate prices or submit orders. Unverified contact details, fixed product prices, and unsupported atelier claims from the supplied sample were not copied as facts.
- Commits: HTML `7ebde744f3e0fd5d9ce8fd7d0c7d07d18571d6af`; CSS `0dbc2b04d878e6d1cbbbef69dbd6d8687a4fc1e0`; JS/final code HEAD `b7240caac702b2bec810ac970187ed242ff92160`.
- Verification pending: run exact-HEAD build and Chromium checks for desktop/mobile, dynamic API sections, theme switcher, configurator controls, navigation, and reduced-motion behavior. No Stage/Production deployment or live host modification.
- Next: execute exact-HEAD CI/build and inspect the isolated Cloudflare branch preview before requesting visual acceptance.

## Latest checkpoint — 2026-12-20 (hero parallax and magnetic button motion)

- Added lightweight scroll parallax to the existing storefront-v2 hero background, capped to a subtle offset and limited to non-touch pointer environments.
- Added magnetic pointer response to existing `.btn` elements on fine-pointer devices; hover lift remains intact and transforms reset on pointer leave/blur.
- Both effects are disabled when `prefers-reduced-motion: reduce` is active. No new dependency, asset, HTML element, route, API, backend, database, admin, logo, font, or palette change.
- Source changes are committed on the development branch; exact commit SHAs are available in branch history.
- Verification pending: run exact-HEAD build and Chromium checks for desktop/mouse, mobile/touch, and reduced-motion behavior. No Stage or Production deployment/action.
- Next: inspect the exact-HEAD workflow result and fix only any regression attributable to these two motion additions.

## Latest checkpoint — 2026-12-20 (new storefront V1 home implemented; preview pending)

- User requested accelerating replacement storefront delivery. Scope remains public storefront only; existing storefront, admin panel, Node/PostgreSQL backend, APIs, authentication, and existing product/order data are preserved.
- Added isolated frontend files under `storefront-v2/`: `index.html`, `storefront.css`, and `storefront.js`. The new home uses the approved existing logo asset `/grok_1797455465675.jpg`; no replacement logo was invented.
- Added the isolated page to the existing Cloudflare Pages build output at `dist/new-store/` through `scripts/build-pages.js`; added the `/new-store` rewrite in `_redirects`. Existing root storefront build and routes remain intact.
- Home page sections: premium hero, value/trust ticker, 18K gold quote panel, dynamic active-category tiles, active product cards, editorial/about section, and responsive navigation.
- Frontend reads `GET /api/categories`, `GET /api/products?limit=8`, and `GET /api/market-quotes/gold-18k`; category selection filters products via the existing `category` query parameter. No new backend endpoint or database change.
- Commits for this delivery: `9809edc7454ba8620662c1a924497bd9f9765ac7`, `44e48e01b91542bcac89773b42aa0d492a2c88e7`, `7cab3e3b1444ded8e8bfaacf360461cd2ee9bec4`, `235d77ab2ea02ffedf9c3f667eb927607555ca77`, `f10797103b481920e71c476e493020cca6d4429a`, `489915ad878bd88f03844fbbbbbf5275927c6fb0`, `8986d8ec0c4dca8aacde3dbfdb4312e4618a964d`, `5bca8a166289da276a35d6a8d3f5a02962f3eb59`, `89789ae48d4257137b2ab3df10c847b00849ad03`, `cca6abc92d1c88669b1e7a072093971f1fc57732`.
- A browser E2E workflow started for an earlier commit but was cancelled during Chromium installation; no successful build/browser validation is claimed yet. Must run/confirm build and browser checks on current HEAD before visual acceptance.
- No Stage deployment/restart, Production/main/DNS/Cloudflare Production/Supabase changes, database migration/write, payment, or customer/order mutation occurred. Cloudflare Preview deployment for the new commit has not been verified.
- Next: verify current HEAD build and isolated home route in Preview; then implement the dedicated shop/catalog page as the next single task.

## Latest checkpoint — 2026-12-19 (V113 motion regression and CI fully passed)

- Added focused Chromium regression assertions to `migration/api-v2/scripts/storefront-header-browser-check.mjs` on the development branch: V113 motion initialization, home section reveal registration, hero entrance animation, dynamically inserted category reveal, and `prefers-reduced-motion` fallback.
- Test commits: `6854a7759bd51a63001a2046c9ccfbfc6cdd5dec` (motion/dynamic-category checks) and `ffcdcade7354816955f1befc32db19ddd17cb582` (reduced-motion checks).
- Workflow run `50523127570` on exact HEAD `ffcdcade7354816955f1befc32db19ddd17cb582`: **SUCCESS**. Browser build/header/motion test passed at desktop and mobile; dynamic category observation passed; reduced-motion test passed (hero animation disabled, category immediately visible).
- Storefront browser checks: desktop and mobile each passed logo load, category route/direct load, product route, cart route/direct load, and recorded 0 uncaught page errors.
- Isolated browser E2E: **16/16 passed, 0 failed, 0 skipped**.
- Read-only Stage checks: API/PostgreSQL readiness passed; public health, categories/products response contracts, site-content API and storefront bridge, admin shell/editor/assets, media gallery, and anonymous private-media authorization boundaries all passed. Observed Stage public catalog count remains 1 category and 0 products; no data was written or changed.
- CI emitted a Node.js DEP0169 deprecation warning for `url.parse()`; it did not fail tests and is unrelated to V113. No changes were made to runtime storefront code, visuals, API, database, admin, or dependencies in these test commits.
- No Stage upload/restart or Production/main/DNS/Cloudflare Production/Supabase changes occurred. No database migration/write or customer/order/payment mutation occurred.
- Next: visual acceptance of V113 on a preview surface before considering deployment. Stage rollout requires separate explicit user approval.

## Latest checkpoint — 2026-12-19 (Veyrelle-inspired storefront motion layer v113; CI passed)

- User explicitly approved implementation and GitHub commits on `mahgold-independent-backend-migration`; scope is the public storefront only.
- Added `mahgold-storefront-motion-v113.css` and `mahgold-storefront-motion-v113.js`. The CSS provides restrained section/card reveal transitions and a hero-copy entrance; the JS uses IntersectionObserver, observes dynamically rendered category tiles, and falls back to immediately visible content when reduced motion is requested or the API is unavailable.
- Linked both assets from the root `index.html`; updated `scripts/build-pages.js` required asset list so the files are copied to `dist/`.
- Preserved existing logo artwork/header effects, hero slideshow behavior, colors, fonts, layout, navigation, product/cart logic, admin UI, API, database and all runtime dependencies. No React/Tailwind/shadcn setup or new dependency was introduced.
- Commits: CSS `b40ac1946c775426748480b468dde39092087c0b`; JS `11a196ccd5359a3a42f39d2746c421be12436db3`; index integration `fd76e01c1496a4b18049350475a11af8b404fb2d`; build manifest `044be0f399efcf1a7a18da71f748cf4e33eab91d`; status update `f2a07e2c6f749975c1710c0eab3c32784ae6c844`.
- Exact-HEAD workflow run `50522642129`, attempt 2, on code commit `044be0f399efcf1a7a18da71f748cf4e33eab91d`: **SUCCESS**. Chromium storefront header checks passed at desktop (1425px) and mobile (375px), logo loaded, category/product/cart routes and direct loads passed, and browser page errors were zero.
- Isolated admin/payment-safety browser E2E: **16/16 passed, 0 failed**. Read-only Stage checks passed: API/PostgreSQL readiness, health, public categories/products contract, site-content API and bridge, admin shell/assets, and anonymous denial for private media routes. Stage smoke returned 1 category and 0 public products; this is not a CI failure but should be reviewed as a content/catalog state before any visual acceptance.
- Static review of V113 CSS/JS and asset wiring found the intended home-page scope, reduced-motion handling, dynamic category observation, and no new dependencies. Important limitation: CI's Chromium desktop/mobile viewport checks verify the header and existing routes; they do not yet constitute a dedicated visual assertion of the V113 reveal/hero animations. No screenshot artifacts were produced.
- No Stage upload/restart, Production/main/DNS/Cloudflare Production/Supabase changes, database migration/write, or customer/order/payment mutation occurred. The Stage checks above were read-only.
- Next: add/execute a focused browser regression for V113 reveal behavior (including reduced-motion and dynamically rendered categories), then perform visual preview review before considering Stage rollout. Stage rollout requires separate explicit approval.

## Latest checkpoint — 2026-12-18 (approved storefront header logo integration)

- User approved the second black/gold responsive header concept and instructed that the original logo artwork remain exact while its white image background is adapted to the dark header.
- Updated only the storefront root `index.html` on development branch `mahgold-independent-backend-migration` (commit `edbef6342a34b942ab849858b5d314fdb3860cfe`). Existing header v73 structure, controls, navigation, breakpoints, and page layout were preserved.
- Replaced the previous embedded header logo image with the exact repository asset `/grok_1797455465675.jpg` (confirmed source file SHA `3c38e64cf12a80a0e86242142fa673bc0770272e`). Added an inline SVG color-matrix filter to key out the white JPEG background while retaining the source image pixels and applying a restrained gold drop shadow.
- No logo redraw, font/palette change, navigation change, admin-panel change, database change, Stage upload/restart, Production/main/DNS/Cloudflare Production/Supabase change, or customer/order/payment mutation occurred.
- Verification status: source edit committed; no exact-HEAD browser/visual CI result is available yet. Do not describe the visual result as browser-verified. Before Stage rollout, inspect the rendered desktop/mobile logo against the approved asset and test fallback behavior for SVG filters.
- Next: visual verification of the committed header in the development branch preview. Keep Stage and Production untouched unless separately approved.

## Latest checkpoint — 2026-12-18 (category image upload E2E verified; exact-HEAD CI passed)

- Extended the Chromium catalog creation regression to select a JPEG file, verify the local image preview, submit it through the existing multipart media upload endpoint with the admin CSRF token, and verify that the subsequent category POST stores the returned same-origin `/media/<uuid>.webp` reference.
- Corrected the category creation E2E expected payload to assert the uploaded image reference instead of `icon: null`. The category edit regression continues to verify that an existing category image can be detached by the manager.
- Final development branch HEAD: `0516c2d99ae59fcf61ff02972887447b94dc3204`.
- Exact-HEAD Chromium admin/payment-safety E2E run `50297575355`: **SUCCESS**. The browser suite passed, including category image upload and category removal coverage; best-effort Stage checks completed without a reported failure.
- Exact-HEAD PostgreSQL 13.23/Node workflow run `50297575293`: **SUCCESS**. Both the primary PostgreSQL/Node job and the non-superuser migration job passed, including the category public-media visibility and media lifecycle regressions.
- An earlier E2E attempt exposed a stale expected `icon: null` assertion and a one-off 30-second navigation timeout in the category edit test. The assertion was corrected; the exact-HEAD rerun passed without further code changes to the runtime.
- GitHub branch push also produced a Cloudflare Pages **branch preview** for this development branch. This is not a Production deployment. No Stage upload, cPanel restart, Stage database migration/write, Stage environment change, Production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment mutation, or live deployment occurred.
- Stage rollout remains separately gated: migration 039 is draft-only and the public media HTTP route remains disabled unless `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` is explicitly enabled. Do not apply migration 039, change Stage environment, upload files, or restart the app without separate explicit Stage approval.

## Latest checkpoint — 2026-12-18 (category image management; exact-HEAD CI passed)

- Implemented category image selection in the existing independent admin catalog editor. Managers can choose a JPEG/PNG/WebP image (maximum 8 MiB), preview it, replace it, or detach the current image. The category name/slug workflow and existing layout/theme remain unchanged; the technical `categoryIcon` value is hidden from the form.
- Reused the existing authenticated + CSRF-protected `POST /api/admin/media` upload pipeline and protected admin media preview route. After upload, the category's existing `icon` field stores only the same-origin `/media/<uuid>.webp` reference. No new media table, route, framework, or database schema was introduced.
- Updated the storefront compatibility bridge (root and packaged copies kept identical) to merge validated active-category `icon` references from `GET /api/categories` into the existing `categoryImages` map. The storefront's existing category rail and `index.html` markup/styles were not changed.
- Reused the existing draft migration `039_public_media_storefront_references_pg13_DRAFT.sql`: public media metadata is available only while referenced by an active category (or another existing public reference). Extended PostgreSQL regressions to verify active category images are public and inactive-category/unlinked media remain private.
- Added/updated catalog UI contract tests, storefront bridge tests, public catalog projection tests, and Chromium category editor regression coverage. The legacy category editor E2E now uses the current image-removal control rather than trying to edit the hidden icon field.
- Final development branch HEAD: `fe07c25f441cc5a4dc76e98a15e548517465b981`.
- Exact-HEAD PostgreSQL 13.23/Node workflow run `50296746002`: **SUCCESS**, including the non-superuser migration job. Exact-HEAD Chromium admin/payment-safety E2E workflow run `50296745981`: **SUCCESS**.
- This is development-branch source and isolated CI evidence only. No Stage upload, cPanel restart, database migration/write, environment-variable change, Production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment mutation, or live deployment occurred.
- Stage rollout remains separately gated: migration 039 is still draft-only and the public media HTTP route remains disabled unless `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` is explicitly enabled. Do not apply migration 039, change Stage environment, upload files, or restart the app without separate explicit Stage approval.
- Next: if Stage rollout is requested, first prepare a Stage-only artifact and preservation/reconciliation plan, then obtain explicit approval before applying migration 039 or enabling public media reads.

## Latest checkpoint — 2026-12-18 (visual site-content editor E2E correction; exact-HEAD CI passed)

- Updated only `migration/api-v2/e2e/browser-admin.cjs` to align the site-content editor browser regression with the current visual editor DOM. The test now fills `#storeName`, clicks the actual “ذخیره محتوای فروشگاه” control, and verifies the PATCH payload, CSRF header, and absence of an unnecessary step-up header.
- Source commit: `93f84f49edf46fda4601b7cd24d08ef81318023d` (`test(admin): align site content E2E with visual editor`). No application/runtime source, SQL migration, package manifest, or deployment configuration changed in this commit.
- Exact-HEAD Chromium admin/payment-safety E2E run `50255102789`: **SUCCESS**. Job `Chromium admin and payment-safety E2E` completed successfully.
- Exact-HEAD PostgreSQL 13.23/Node run `50255102987`: **SUCCESS**. Both `pg13-and-node-tests` and `pg13-non-superuser-migration` completed successfully. The run produced deployment/bootstrap artifacts, but artifact existence is not deployment approval or evidence of Stage compatibility.
- The branch head was confirmed as `93f84f49edf46fda4601b7cd24d08ef81318023d` when the CI results were checked. No Stage upload, cPanel restart, database migration/write, environment change, Production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment data mutation, or live deployment occurred.
- Next: inspect the deployment artifact contents and compare them with the current Stage source/state in read-only mode. Do not upload, overwrite, restart, migrate, or deploy without a separate explicit Stage approval.

## Latest checkpoint — 2026-12-18 (independent admin dashboard visual refresh; CI passed)

- Implemented a dashboard-only UI refinement in `migration/api-v2/admin-dashboard.html` and `migration/api-v2/admin-dashboard.css`. The page now uses a more structured RTL dashboard layout, dark black/gold glass-style surfaces, responsive metric cards, management module cards, and clearer settings/inventory/quote sections.
- Preserved the existing Shabnam-first typography, existing logo asset supplied by the shared admin theme, the current independent admin navigation/session behavior, all existing dashboard DOM IDs consumed by `admin-dashboard.js`, all existing API endpoints, route paths, and current feature availability. No new analytics, charts, fabricated figures, or new admin capabilities were introduced.
- The dashboard now loads the shared theme before its dashboard-specific stylesheet so the dashboard's approved dark palette is applied without changing the shared theme used by other admin pages.
- Updated `migration/api-v2/e2e/browser-admin.cjs` to assert the dark theme, RTL direction, seven existing live metric slots, and current login control label.
- Source commits: HTML `65d3eec6f4ddac449ca54cd17a35f2695a05281a`; CSS `43e9420b10e4b1cca34067fbebe319dc0c95e745`; dashboard E2E assertions `1aa5ebab2a9d71420025a3c97d4592ecb0086030`; E2E label correction `58750dae977eaa26c27136766c0a7e43cbd1cfdb`.
- Exact final commit CI: Chromium admin/payment-safety E2E run `50249046732`: **SUCCESS**; PostgreSQL 13.23/Node run `50249046757`: **SUCCESS**, including the non-superuser migration job. The initial browser run exposed only an outdated test expectation for the login button label; the assertion was updated and the exact final commit passed.
- This is development-branch source only. No Stage upload/deployment, cPanel restart, database migration/write, environment change, production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment data mutation, or change to other admin pages occurred.
- Next: show/review the dashboard implementation, then request separate explicit approval before preparing or deploying a new Stage artifact.

## Latest checkpoint — 2026-12-18 (public media visibility gate; PostgreSQL and Chromium CI passed)

- Added draft PostgreSQL 13 migration `migration/039_public_media_storefront_references_pg13_DRAFT.sql` (commit `c76d01826eff1eb915e1c2ec190c0d08250bd069`). The public metadata projection now returns a media object only when it is referenced by an active product's legacy `image_url` or `product_media` gallery relation, published site content, or an active category icon. Unassigned uploads, images belonging only to inactive products/categories, and images removed from a gallery remain private.
- Extended `migration/tests/pg13-product-gallery-contract.sql` to cover public visibility for active product images and rejection for unassigned, inactive-product, and cleared-gallery media (commit `54ff461379a3e46331d91194667e3f369e2bdace`). Updated `migration/tests/pg13-public-media-read.test.js` to exercise the runtime role with a real active-product image link and verify unlinked uploads remain private (commit `255fe584e04baeed0c4b7ec666ce5545c98ce9c0`).
- Updated `.github/workflows/mahgold-pg13-staging-tests.yml` to apply migration 039 after 036–038 in the primary and non-superuser migration paths, then run product-gallery and public-media integration regressions (latest workflow commit `3ad7d6a53e7ee450b5d48662fa1362a61f428902`; earlier workflow commits `78ff96870756e03f8718531d1b286dc77d1c8972` and `69b855971ba76b684b604250a889199496bebd77`).
- The public HTTP route remains fail-closed unless Stage environment variable `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` is explicitly enabled. Even when enabled, the new database projection limits delivery to active product assets; it does not expose unassigned media.
- Initial PG13 runs exposed and corrected test-order and storefront-reference compatibility issues. Final PostgreSQL 13.23/Node run `50160839048`: **SUCCESS**; both primary and non-superuser migration paths passed. Final Chromium admin/payment-safety E2E run `50160838739`, attempt 3: **SUCCESS**. Both tested code/workflow SHA `9681f93aa670937823ff8ea46cf42c8e36251c55`. Migrations 036–039 remain draft-only; no Stage upload, environment change, database migration, cPanel restart, or deployment has occurred. No old media was deleted.
- Next: prepare a Stage-only rollout sequence for explicit confirmation. Before applying it, verify current Stage migration/function state and deployment artifact contents; do not touch Production.

## Latest checkpoint — 2026-12-17 (responsive product gallery CI verified)

- Final development-branch HEAD for this increment: `b672e012f5e0afb56ed9f0c1f6574c3e6932d881`.
- Product gallery work includes draft PostgreSQL migrations 036–038, protected admin gallery GET/PUT API, OpenAPI contract, admin product-editor gallery controls, non-destructive load-failure handling, and responsive CSS breakpoints at 900px, 650px, and 390px. Existing approved visual identity and storefront appearance were preserved.
- PostgreSQL/Node workflow #1412 / run `49926299590`: **SUCCESS**.
- Chromium admin/payment-safety E2E workflow #869 / run `49926299585`: **SUCCESS**. Chromium E2E, read-only Stage readiness, and read-only Stage public API/admin-shell contract checks all completed successfully.
- These are branch/CI verification results only. Migrations 036–038 remain draft-only; no Stage deployment, database migration, cPanel restart, Production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment data mutation, or storefront visual change occurred.
- Next: wait for explicit approval before any Stage migration/deployment. Do not execute migrations 036–038 or deploy the gallery UI without that approval.

## Latest checkpoint — 2026-12-17 (secondary product-gallery media usage guard)

- Chromium admin/payment-safety E2E workflow #846 / run `49913407014` completed successfully, including isolated browser E2E and both best-effort read-only Stage checks. PostgreSQL/Node workflow #1390 / run `49913406940` also completed successfully. These results validate the previous API gallery projection commit, not the new migration below.
- Added draft migration `migration/037_product_gallery_media_in_use_pg13_DRAFT.sql` (commit `473d1493d81af962b01e1ff1d64b233f1a48cff2`). It preserves the existing three media-admin functions' authentication, response and privilege behavior while extending their reference predicates to include every `mahgold_private.product_media` relation. The migration requires 036 and fails closed if the expected source predicate is absent.
- Extended `migration/tests/pg13-media-admin-lifecycle.test.js` (commit `b803f7e723e2281da5497dcdeda1b648510064a3`) to verify secondary gallery media appears as `in_use` in list/detail, cannot be deleted while linked, and becomes deletable after the gallery is cleared.
- Updated `.github/workflows/mahgold-pg13-staging-tests.yml` (commit `9e4bd51bb49b8f429c415d639d2f07a601267302`) to apply migration 037 after 036 in both migration paths. The first job's media lifecycle integration test runs after the migration; the non-superuser path applies both migrations and runs the existing gallery contract regression.
- Exact-HEAD CI for the new migration/test/workflow commits is pending. Do not claim the new migration or test passed until that run completes.
- No Stage deployment, shared-hosting database migration, cPanel restart, storefront/admin UI change, Production/main/DNS/Cloudflare Production/Supabase change, or customer/order/payment data mutation occurred.
- Next: inspect exact-HEAD PostgreSQL/Node CI and Chromium E2E. Fix only any demonstrated failure. Keep migration 037 draft-only until explicitly approved for a separate Stage migration window.

## Latest checkpoint — 2026-12-17 (product gallery database contract drafted)

- User approved adding multiple product images. Work is limited to the development branch `mahgold-independent-backend-migration`; no Stage deployment, shared-hosting database migration, storefront visual change, Production/main/DNS/Cloudflare Production/Supabase change, or business-data mutation occurred.
- Added draft PostgreSQL 13 migration `migration/036_product_gallery_pg13_DRAFT.sql` (current blob SHA `698a4a60625f688251eb56fc8f4bd1c71eb4203d`). It introduces `mahgold_private.product_media` with product/media foreign keys, explicit display ordering, and admin attribution; `product_gallery_admin_audit` records before/after media IDs.
- Added session-authenticated `admin_set_product_gallery` and public read projection `get_public_product_gallery`. The first gallery image synchronizes to legacy `products.image_url` so existing storefront consumers remain compatible. Empty gallery clears the legacy image URL.
- Added a trigger preventing soft deletion of media still linked to a product gallery. Runtime API receives function execution only; no direct table grants are added.
- Added isolated PostgreSQL regression `migration/tests/pg13-product-gallery-contract.sql` (blob SHA `d6ac983ccf6b9ed26b03479f4f2394c0aa32f035`) covering ordered readback, legacy primary-image synchronization, clear behavior, duplicate/unavailable media rejection, linked-media delete protection, and audit entries.
- Updated `.github/workflows/mahgold-pg13-staging-tests.yml` to apply migration 036 in both the non-superuser migration test and rerunnable migration sequence, and run the gallery regression only after the migration. Workflow updates are on branch; initial CI runs exposed and fixed (1) a dollar-quoting typo in the trigger function and (2) an early placement of the gallery test before its migration. The workflow now runs the regression only after migration 036; corrected exact-SHA CI is queued/running and success is **not yet claimed**.
- The guarded installer `900_stage_install_001_021_REVIEW_ONLY.sql` was deliberately not expanded. Migration 036 remains a draft and is not approved for Stage application.
- Next: wait for exact-HEAD PostgreSQL 13 CI; fix any migration/test failures before proceeding to API integration. Only after the database contract passes should the admin API and existing product editor be connected. Preserve approved UI styling and keep Production untouched.

## Latest checkpoint — 2026-12-16 (public catalog cursor pagination verified)

- Implemented stable keyset/cursor pagination for public `GET /api/products` in `migration/api-v2/catalog.js`. Ordering remains `created_at DESC, id ASC`; the cursor preserves the exact PostgreSQL timestamp text plus UUID to avoid millisecond truncation. Page size remains bounded to 1–100, and category filtering remains restricted to the existing four approved storefront categories.
- Added malformed-cursor rejection, fetch-one-extra-row `has_more` detection, and `next_cursor` response metadata. Public product projection still excludes private financial inputs; no storefront visual/source file was changed.
- Code commit: `a46f7cd003596dbdb0ad24feb7bf281d2cd3973d`; regression-test commit: `16962ae4ba65334e81d7a3f8039474f153d8c128`.
- Exact-SHA CI on code/test HEAD `16962ae4ba65334e81d7a3f8039474f153d8c128`: PostgreSQL 13/Node workflow #1369, run `49802027422`, **SUCCESS**; non-superuser migration job and full PostgreSQL/Node regression job passed. Chromium browser E2E workflow #818, run `49802027394`, **SUCCESS**; isolated browser tests passed.
- The same browser workflow's read-only Stage checks passed: API health, public categories, public products (`limit=1`), admin/catalog shell and assets, media gallery/auth boundary, site-content API, and storefront bridge. This does not verify the live gold quote endpoint or cursor traversal on the deployed Stage version.
- Catalog reconciliation remains open: the approved API/admin allow-list is four categories, while the current root storefront default menu contains ten product categories (excluding the all-products filter). The source inventory records six category rows and 21 products, but no approved sanitized row-level source/target reconciliation report is available. Do not silently widen category writes or alter the published menu.
- Automatic pricing and quote ingestion/repricing remain fail-closed. The historical formula and typmods are recovered and 4,121 generated PostgreSQL/JavaScript arithmetic vectors passed, but direct comparison against actual restored backup trigger functions is still pending a fresh encrypted backup artifact. Do not weaken the backup freshness guard or initiate a live Supabase dump. The Stage smoke did not check `GET /api/market-quotes/gold-18k`.
- No Stage deployment/upload/restart, database migration/write, product/category/quote data mutation, storefront `index.html` change, Production/main/DNS/Cloudflare Production/Supabase change, checkout, or payment action occurred.
- Next decision required before category implementation: confirm whether the backend/admin category allow-list should be expanded to the ten categories already displayed by the approved storefront, or remain limited to the four currently documented categories. Preserve the published menu either way.

## Latest checkpoint — 2026-12-16 (customer OTP/session/cart bridge source implementation)

- Source commit sequence on `mahgold-independent-backend-migration`: customer adapter `43daee1d5255408e37009c5e9def76a5e33cef6c`; bridge loader + packaged bridge parity `354b636ec48fd7dcccaaf430d50edb0f58be90a5`; bridge-loader regression test `aba520e4b36901b2c9b136c77f2054499c1697fe`; customer bridge contract/syntax test `8245bee1fbe94f553d2604dec398ff6d38a8e18c`.
- Added root `customer-auth-bridge.js`. It connects customer OTP request/verify to `/api/auth`, restores cookie sessions via `/api/auth/me` and `/api/auth/csrf`, calls `/api/cart` and `/api/orders`, and syncs UUID product IDs with session-scoped cart PUT/DELETE routes. CSRF is held in memory and sent only on mutations.
- The existing root and packaged `site-content-bridge.js` files now load the customer bridge after DOM parsing. They block only the obsolete Supabase customer-session restore endpoints (`/auth/v1/user` and refresh-token grant); admin password login and unrelated Supabase endpoints remain pass-through.
- Customer OTP is SMS-only in the storefront adapter. The existing Stage app currently injects the email mailer as the generic OTP delivery adapter; its implementation explicitly rejects `channel !== 'email'`. Therefore SMS requests remain unavailable until an approved SMS provider adapter is configured. No provider has been selected.
- The customer adapter does not invoke checkout or payment. Existing legacy checkout handler remains fail-closed because the new customer session intentionally has no Supabase access token. No order creation, payment, product/customer data, or DB mutation was performed.
- Added static syntax/contract and bridge-loader regression checks in `migration/api-v2/test/site-content-bridge.test.js`. Exact-SHA CI for `8245bee1fbe94f553d2604dec398ff6d38a8e18c` was not returned by the workflow lookup at checkpoint time; tests are **not claimed passed**.
- This is GitHub source only. No Stage upload/deployment, cPanel restart, DB migration, Production/main/DNS/Cloudflare Production change, or storefront visual redesign occurred.
- Before Stage deployment: run full Node + PostgreSQL 13 CI on the exact branch HEAD; inspect browser E2E; verify actual served `customer-auth-bridge.js` on Stage after approved Stage deployment; then test OTP failure messaging and session/cart behavior with isolated test identities/products only. SMS success cannot be tested until provider selection/configuration.

## Latest checkpoint — 2026-12-15 (middleware assertion syntax corrected)

- Branch implementation commit `453602541bb2eef50c808e23376fc659abef916a`: root and packaged bridge copies are byte-identical; root `index.html` loads bridge synchronously before legacy storefront logic.
- Workflow #1343 / run `49600359553`: PostgreSQL 13 non-superuser job passed. Node job failed because the first test-only correction accidentally over-escaped a regular expression, causing a test-file SyntaxError before assertions ran.
- Replaced regex matching with literal string assertions to avoid escaping ambiguity. This is test-only; no runtime source or visual storefront content changed.
- Browser workflow #786 / run `49600359599` status to be checked; exact-SHA CI for this correction pending.
- No live Stage writes, cPanel deployment, DB migration, Production/main/DNS/Cloudflare configuration change, or customer/product/order/quote/payment mutation.

## Latest checkpoint — 2026-12-15 (middleware test aligned with direct bridge loading)

- Current implementation commit `453602541bb2eef50c808e23376fc659abef916a`: canonical and packaged bridge files are byte-identical; root `index.html` loads the bridge synchronously before legacy storefront logic.
- Workflow #1342 / run `49599995978`: PostgreSQL 13 non-superuser migration job passed; Node suite 318/319 because one old test still expected the removed HTMLRewriter injection. The runtime middleware now proxies API/admin/media paths and calls `next()`; bridge loading belongs to storefront HTML.
- Updated the obsolete test to assert API proxy behavior and absence of HTML rewriting. This is test-only; no runtime source or storefront appearance changed.
- Browser workflow #785 / run `49599995924` was still running when inspected; final result pending.
- No live Stage writes, cPanel deployment, database migration, Production/main/DNS/Cloudflare configuration change, or customer/product/order/quote/payment mutation. Exact-SHA CI pending.

## Latest checkpoint — 2026-12-15 (Stage bridge deployment boundary identified)

- Exact previous commit: `6f069853e81a2ccaecb8262d576ff3c744d380dd`; Cloudflare Pages Preview deployment succeeded.
- Browser E2E workflow #784 / run `49599619754`: local browser tests passed; live Stage `/api/ready` passed. The read-only smoke confirmed `GET /api/site-content` returns a valid object with **0 keys**, `GET /` returns HTML, and `GET /site-content-bridge.js` serves the bridge with the correct API target. The root HTML does **not** yet reference the bridge.
- This proves the live Stage content record is currently empty and the storefront's missing bridge reference is the remaining integration blocker. No content was written.
- PostgreSQL workflow #1341 / run `49599619710`: non-superuser migration job passed; Node job failed at the packaging parity guard because the root bridge comment/source had been updated but the mirrored `migration/api-v2/site-content-bridge.js` copy had not yet been synchronized.
- Synchronizing the packaged bridge copy to the canonical root source; then exact-SHA CI must pass. Stage root HTML still requires delivery of the updated `index.html` to the Stage web root; no host deployment has been performed.
- No live Stage writes, Production/main changes, DNS changes, host changes, database migrations, or business-data mutations occurred.

## Latest checkpoint — 2026-12-15 (direct storefront bridge loading)

- Exact previous Preview deployment `bc18bd3470f8fc90d85a1b40e6635a88fb6eb62e` completed successfully.
- Browser E2E workflow #783 / run `49599080559`: local browser tests and live Stage readiness passed. The best-effort live Stage smoke reached `GET /api/site-content` with a valid object response, verified the root returned HTML and verified `/site-content-bridge.js` was served with the correct API target; it then failed because the Stage root HTML did not reference the bridge script.
- Root cause confirmed: Pages middleware injection is not present on the live Stage storefront host. The same-origin Stage API already serves the bridge asset, so the robust fix is to load it directly and synchronously from the storefront head.
- Added the direct script reference before all legacy storefront logic; removed only the duplicate HTMLRewriter injection from Pages middleware while preserving API/admin/media proxy behavior; updated bridge comments and tests. Extended the live Stage smoke to log only the content-key count and bridge-reference presence, never content values.
- No visual/layout/style changes, no live Stage content writes, no host deployment, no database migrations, no Production/main/DNS/Cloudflare configuration changes, and no customer/product/order/quote/payment mutations. Exact-SHA CI and Stage smoke are pending.

## Latest checkpoint — 2026-12-15 (live Stage site-content verification added)

- Exact code/test commit: `575f27f3cd80e26f0e9530d2d5a22a635b8b7582`.
- PostgreSQL 13/Node workflow #1340 / run `49598615008`: **SUCCESS**. Node unit tests passed 319/319; PostgreSQL 13 non-superuser migration and isolated site-content storage/audit/privilege regressions passed.
- Browser E2E workflow #782 / run `49598614963`: **SUCCESS**, 10/10 browser tests. Live Stage `/api/ready` confirmed API and PostgreSQL readiness.
- The optional live Stage public/admin smoke step reached the host but stopped at an outdated assumption that `GET /admin` must redirect with HTTP 302. Stage currently returns the admin HTML shell directly (HTTP 200); this is compatible with the cPanel admin route and is not evidence of an auth bypass.
- Updated the read-only Stage smoke check to accept either the Pages redirect or the direct HTML admin shell, and to inspect `GET /api/site-content`, the Stage storefront root HTML, and the served bridge asset. This will establish whether the actual Stage storefront loads the bridge rather than only the Pages Preview.
- No live Stage writes, Production/main changes, DNS changes, host changes, database migrations, or business-data mutations occurred. Exact-SHA CI for this verification update is pending.

## Latest checkpoint — 2026-12-15 (site-content contract assertion fixed)

- Corrected the new editor-guidance test using literal list-item checks; unsupported keys may still appear in the warning but cannot be documented as supported fields.
- Previous workflow #1337 / run `49598083122` on `b8a8893fa8ee9d983a4a75c50376994d9e394406`: PostgreSQL 13 non-superuser job passed; Node suite 318/319 because of the false-positive assertion.
- The previous two attempts to narrow the assertion were inspected at the Git blob level; this commit replaces the exact line and verifies the old assertion is absent before writing.
- New exact-SHA CI is pending. Preview deployment remains isolated to the development branch. No live Stage writes, Production/main changes, host changes, database migrations, or business-data mutations occurred.

## Latest checkpoint — 2026-12-15 (narrow site-content guidance assertion)

- Prior corrective commit `d11ca1b82905c9e1b2a9ba398b0e297fa786a40a` still contained the original broad assertion because its replacement did not alter the line as intended; the branch file was re-read and this is being corrected with a literal list-item check.
- The previous exact-SHA workflow #1337 / run `49598083122` remains: PostgreSQL 13 non-superuser job passed; Node 318/319 with the one false-positive static assertion. No other test failure was reported.
- New assertion checks that unsupported keys are not presented as list-item contract fields, while allowing them to appear in the explanatory warning.
- Exact-SHA CI is pending. No live Stage writes, Production/main changes, host changes, database migrations, or business-data mutations occurred.

## Latest checkpoint — 2026-12-15 (site-content contract CI assertion correction)

- Code commit under validation: `b8a8893fa8ee9d983a4a75c50376994d9e394406`; Cloudflare Pages Preview deployment for that exact branch commit completed successfully.
- PostgreSQL 13 non-superuser migration job in workflow #1337 / run `49598083122` passed.
- Node test step reported 318/319 passing. The sole failure was a new editor-guidance assertion that incorrectly rejected the words `slides`, `tiles`, and `special_offers` even though the updated warning intentionally names them as unsupported keys. The editor guidance itself was correct; the test was too broad.
- Narrowed the assertion to reject those keys only when presented as contract list items, while allowing the warning to identify unsupported legacy names. A corrective commit is being prepared; CI must pass on its exact SHA before this checkpoint is complete.
- No live Stage writes, Production/main changes, host changes, database migrations, or business-data mutations occurred.

## Latest checkpoint — 2026-12-15 (formalized storefront site-content contract)

- Base code HEAD: `ae26d539306d6b07f6cb2d0d8dd012d7509a9a7d` on `mahgold-independent-backend-migration`; Cloudflare Pages Preview deployment for this exact commit completed successfully (deployment `12de7517-c6aa-490e-9404-6a119eef5e0e`).
- Read-only Cloudflare inspection confirmed the Pages Preview environment variable `MAHGOLD_API_ORIGIN` is set to `https://stage.mah-gold.ir`. The current preview deployment is for the active development branch. No Production environment values or settings were changed.
- Source review confirmed the independent editor saves through `PATCH /api/admin/site-content`, the public API reads the same `public.site_content` row through `GET /api/site-content`, and the Pages bridge adapts the legacy storefront GET into the PostgREST array envelope.
- Corrected the editor's inaccurate guidance: the current storefront consumes `storeName`, `slogan`, `top1`, `top2`, `phone`, `address`, `footer`, `categories`, `categoryImages`, `heroImages`, and `specials`; it does not consume `slides`, `tiles`, or `special_offers`.
- Added a route-level save/read round-trip test using an isolated in-memory test pool, expanded the bridge fixture to the complete legacy content shape, updated the normalizer fixture, and added a test that keeps editor guidance aligned with the actual storefront keys.
- This is source/test-only work. No live Stage content was written, no customer/product/order/quote/payment data was touched, and no Production/main/DNS/Cloudflare configuration or Stage host files were changed.
- Live Stage content GET and the user-visible save-then-refresh acceptance test remain pending; do not claim end-to-end live Stage success from CI alone.
- Exact commit and CI evidence will be added after the branch update and workflow completion.

## Latest checkpoint — 2026-12-15 (site-content bridge contract tests)

- Added executable runtime tests in `migration/api-v2/test/site-content-bridge.test.js` using Node's VM and native Fetch primitives. Coverage: independent API response is translated to the exact legacy PostgREST array envelope; `updated_at` is preserved; same-origin API request uses GET, same-origin credentials and no-store; PATCH and unrelated Supabase endpoints pass through unchanged; unavailable/malformed API responses fail closed with 503; concurrent reads share one in-flight request.
- Existing middleware/source tests remain and verify the bridge is injected by Pages middleware without editing storefront HTML or styles.
- CI for exact commit `1ddd6a7909a83131167092ceed3a69a490b86696`: PostgreSQL 13/Node workflow #1335, run `49594850895`, completed **SUCCESS**; non-superuser PostgreSQL job completed success; isolated Node test step #24 completed success; package bridge parity and clean-install rehearsal completed success. Browser E2E workflow #775, run `49594850501`, completed **SUCCESS**, including read-only Stage readiness and public API/admin-shell contract checks.
- No runtime bridge, storefront, admin UI, DB, product, quote, order, customer, payment, media, Stage configuration or Production changes. No deployment was performed.
- Next: use the now-tested compatibility seam for the first actual storefront content GET integration only after confirming Stage Pages environment points to the Stage API origin; keep all writes and other Supabase domains unchanged. Before that integration, check whether the storefront content is currently populated in the independent Stage record; do not query or migrate live Supabase data.

## Latest checkpoint — 2026-12-15 (storefront/API alignment — source contract map)

- Reviewed the current branch source for `index.html`, `site-content-bridge.js`, `functions/_middleware.js`, `migration/api-v2/catalog.js`, `admin-business.js`, `admin-site-content.js`, and the storefront normalizers/tests.
- Correction to the previous conversational description: the independent site-content editor is a generic validated JSON editor. The API does **not** enforce a `slides` / `tiles` / `special_offers` schema. Do not design an adapter around those assumed keys.
- The public bridge currently adapts only legacy `GET /rest/v1/site_content` into the old PostgREST array response, by calling same-origin `GET /api/site-content`. It does not adapt writes or any other Supabase request. The independent admin editor saves via `PATCH /api/admin/site-content` with the admin cookie and CSRF header.
- Legacy storefront content consumer expects its existing keys (`storeName`, `slogan`, `top1`, `top2`, `phone`, `address`, `footer`, `categories`, `categoryImages`, `heroImages`, `specials`). The editor currently accepts arbitrary safe JSON, so the data contract needs to be formalized before changing either side. Preserve the existing visual layout.
- Public catalog API is already mounted and read-only: `GET /api/products` and `GET /api/categories`. It currently limits products/categories to four approved categories (`انگشتر`, `گردنبند`, `دستبند`, `النگو`), while the legacy storefront content/category presentation contains a wider set. Do not cut over catalog until the category reconciliation and product/price contracts are resolved.
- `GET /api/store-settings` deliberately excludes financial markup; legacy storefront has read the full old settings row. Do not expose markup through the public endpoint or substitute a guessed value.
- `GET /api/market-quotes/gold-18k` returns one validated live `gold_18k` quote and fails closed if unavailable/stale. Legacy storefront used a broader quote-table query and symbol aliases. Do not switch quote display until its exact consumer behavior is mapped and live Stage quote is independently verified.
- Independent API has normalizers/tests for products, categories, public settings, 18k quote and site content, but these helpers are not yet wired into the storefront. No storefront runtime code was changed in this audit.
- Safe sequence: (1) formalize and test the site-content compatibility contract; (2) reconcile category/product scope and pagination; (3) map public settings without exposing financial fields; (4) map the 18k quote with fail-closed behavior; (5) leave customer auth/cart/orders/checkout/payment for a separately approved phase. No broad URL replacement.
- No UI, database, product, quote, order, customer, payment, media, Stage host, Production/main, Supabase, DNS, Cloudflare or deployment changes were made.

## Latest checkpoint — 2026-12-15 (pricing parity evidence gate)

- Current branch HEAD at this checkpoint: `b77f9a116691a6ccf6b3cebc83af96a50b8f4c34`.
- Normalizer fix commit: `24434ef217d372c70ea4e2dfb4b488488a93db91`; corrected double-escaped numeric regular expressions for product price and 18k quote validation.
- Exact CI evidence for fix SHA: PostgreSQL 13/Node workflow #1334, run `49592012114`, **SUCCESS**. Node unit-test step passed (including the API normalizer test suite), and PostgreSQL 13 non-superuser migration job passed. Browser E2E run #766 was cancelled and is not claimed; no UI behavior changed in this fix.
- Source contract review: public catalog routes already exist in `migration/api-v2/catalog.js` and are mounted by `app.js`. Product API limits output to four approved categories and marks auto/unknown price as unverified. Admin product writes remain manual-only. Public settings omit financial markup.
- Historical pricing source is recovered in `migration/PRICING_SOURCE_RECOVERY_AND_PARITY_AUDIT_DRAFT.md`, but remains REVIEW ONLY. Historical formula/trigger/category behavior is documented; unresolved differences include source numeric typmods, Decimal intermediate-scale equivalence, markup/VAT guard behavior, source normalization, and transaction/trigger semantics. Preserve `auto_pricing_parity_unverified`; do not enable auto pricing or copy historical triggers.
- Offline artifact search was repeated in the personal Library and the historical `mahgold-independent-react` branch tree. No authoritative historical schema-only export containing the full `products` and `market_quotes` source column definitions was found. The only previously identified `zarin_stage2_supabase_schema.sql` is an earlier scaffold and is explicitly not authoritative for Mahgold pricing fields. Do not infer historical numeric typmods from the target draft schema or that scaffold.
- **Current safe stopping point:** no authoritative offline source schema artifact is available. The next pricing-parity step requires an existing owner-approved, non-production, schema-only export (no customer/order rows). Do not query Production/live Supabase, do not request or run a live database export, and do not invent typmods. If no such artifact already exists, pause pricing-parity implementation.
- Catalog cutover remains blocked pending category/data reconciliation, authoritative server-side auto-price parity, live quote contract verification, and safe pagination. Checkout/payment remain disabled.
- No database, Stage host, Production/main, DNS, Cloudflare, Supabase, product/quote/order/customer/payment/media data, or storefront visual changes occurred. No deployment occurred.

## Latest checkpoint — 2026-12-15 (storefront/admin alignment)

- Current development branch code checkpoint: `3409325e925bc7652b1ca82122f7ad2785fed87b` on `mahgold-independent-backend-migration`.
- Added pure storefront API response normalizers and unit tests for products, categories, public store settings, live 18k quote and site content. This is contract-foundation code only; the storefront does not yet consume these helpers.
- Exact-SHA GitHub Actions runs were not returned at handoff; CI is unverified for this commit.
- Confirmed source mismatch remains: public `index.html` still calls legacy Supabase for products/settings/quotes/auth/cart/orders/media and contains legacy embedded admin operations. Cloudflare middleware redirects `/admin` to the independent admin route and injects the narrow site-content bridge into the public homepage, but the bridge only adapts the site-content GET. Preview API origin is fail-closed when `MAHGOLD_API_ORIGIN` is absent.
- Do not switch catalog/price reads until the auto/manual price contract and protected markup source are resolved. Preserve current storefront and admin appearance. Keep checkout/payment disabled and all Production/main/Supabase/DNS changes prohibited.
- No Stage/Production deployment, database changes, data mutations, media-public-read enablement, or storefront visual changes occurred in this checkpoint.


Last reconciled: 2026-12-13
Repository: https://github.com/mohammadgh65-arch/Mahgold
Active development branch: `mahgold-independent-backend-migration`
Latest application/auth code commit: `4b9892c35258275a51af0c0cd3312cfd419e25b7` (single-login administrator session policy; PG13/Node CI #1325 and browser E2E #751 passed). Latest Stage Doctor/tooling commit: `61dfd038a541ddfec87ed2107e485db5abd87f4f`; current branch HEAD must be fetched before continuing.
Latest verified authorization policy: administrator TOTP/recovery code is required only at login; the resulting one-hour session plus CSRF authorizes all existing admin modules. Customer email OTP remains unchanged. The Stage Doctor was extended with loopback-only API liveness/readiness and anonymous admin-boundary checks; exact SHA `61dfd038a541ddfec87ed2107e485db5abd87f4f`, PG13/Node run #1326 passed (305/305 Node tests), browser E2E #755 passed (10/10). Doctor artifact ID `16681696759` is generated but not installed on cPanel. These are CI/source results, not live-host verification.
Previous CORS fix commit: `de34092e5c9e950cafcf9e5bd69c096ce01acd1f`; CI #422 passed.
CI success is staging evidence only, not a Bia2Host deployment.
Production/main branch: must remain untouched. The published storefront, Supabase production project/data, Bia2Host account, DNS and customer/order data are protected.

## Latest checkpoint — 2026-12-13

- Current development branch HEAD at this checkpoint: `61dfd038a541ddfec87ed2107e485db5abd87f4f`.
- Stage Doctor now performs 21 total checks when the local API is reachable: the original 12 environment/database/media/payment checks plus local `/api/health`, `/api/ready`, and anonymous-access denial for admin session, products, categories, orders, customers and dashboard. Its HTTP origin is restricted to loopback; it makes no authenticated requests and performs no writes.
- Exact CI evidence: PostgreSQL/Node workflow #1326 / run `49126665890` succeeded; Node tests 305/305 and non-superuser migration job passed. Browser/payment-safety E2E #755 / run `49126665867` succeeded, 10/10.
- Separate Doctor artifact `mahgold-stage-doctor` ID `16681696759` (5,314 bytes) is available from the workflow. It has not been installed on cPanel. The new HTTP checks have not yet been executed against the live Stage process.
- Final administrator policy: TOTP or recovery code only at login; the same one-hour administrator session authorizes all existing modules with CSRF. No per-operation MFA step-up. Customer email OTP remains unchanged.
- No Stage deployment/upload/restart, database migration/write, Production/main, DNS, Cloudflare, Supabase, payment, customer/order data or storefront visual changes occurred.
- Remaining hard gates are unchanged: host-specific Sharp diagnostic, live Stage app-root/environment inspection, API hostname/database isolation proof, and a successful PostgreSQL 13 backup restore. No deployment/restart until resolved and explicitly approved.

## Latest checkpoint — 2026-12-08

- Current development branch checkpoint is recorded in `WORK_LOG.md`; fetch live HEAD before continuing.
- Chromium admin/payment-safety E2E on prior HEAD `adc4c123fe17d5c56a6d67c300f148aac0c00249` completed successfully: run #47980395881. This does not verify the subsequent provider rollback test change.
- Extended existing `migration/tests/pg13-provider-handoff.test.js` to assert rollback of quote history, repricing batch audit, product price, product provenance, authorization consumption and handoff audit after injected audit failure. Initial test commit `1013b9a` failed because the new snapshot queries used the restricted API role; corrected commit is `039b03e0433188190f553b63fc28968863c6659a` and uses the Stage owner role for reads while retaining API role for ingestion.
- PG13 retest #48036677220 on corrected SHA is in progress at the last check; not yet verified. See `TEST_REGISTRY.md` and `WORK_LOG.md`.
- Category boundary implementation is now on branch: draft migration 013 admin category writes are restricted to exactly the four approved names; admin category integration test rejects the seven historical-only repricing categories plus `نیم ست`. Atomic repricing test now inserts fixtures for all 11 historical categories and asserts all 11 are repriced with provenance while unsupported category/manual product remain unchanged. Commits: `03ba2c7db2989bbac41683b305bc65b62e304816` and `2a494d409e4cf08514799af1b6420926dabd2c16`.
- CI verified: PG13 run #48038229051 completed success on exact code SHA `3eddc78cd16988d8220e558636f261fc9ef97b16`; both `pg13-and-node-tests` and `pg13-non-superuser-migration` passed. This includes Stage 42A admin category rejection and Stage 43C all-eleven-category repricing/provenance/cleanup. Browser E2E #48037910910 passed on preceding code checkpoint; exact cleanup-only E2E #48038229228 was cancelled and is not claimed. See `TEST_REGISTRY.md` and `WORK_LOG.md`.
- Next: verify PG13 exact-SHA result; fix any test issue before declaring pass. Do not deploy or execute draft migrations against Stage/production.
## One-line truth
The independent backend is a substantial CI-tested staging implementation, **not deployed**. The approved live storefront still uses its legacy 6 MB `index.html`/Supabase integration. Do not describe this project as migrated, production-ready, or connected to Bia2Host until verified evidence proves it.

## Fixed destination and constraints
- Store: `https://mah-gold.ir`
- Intended API: `https://api.mah-gold.ir`
- Hosting: existing Bia2Host cPanel Node.js plan (10 GB, 6 GB RAM, 3 CPU cores); do not change provider/plan.
- PostgreSQL database previously created: `mahgoldi_Store`; app DB user previously reported: `mahgoldi_apiuser`. Never ask for or print passwords/secrets.
- Existing host Node app v1.5.0 was reported running on 2026-11-29, with PostgreSQL connection successful at that time. Its routes were limited (health/db-check/db-tables/db-summary/products); auth/orders/cart returned 404; destination tables were reported empty. Its deployed source was not found in GitHub and may differ from `migration/api-v2`.
- cPanel hostname previously seen: `ci.mitralhost.com:2083`; host IP previously reported: `91.216.159.3`. Do not assume the cPanel hostname is the PostgreSQL hostname.
- Existing app v2 in `migration/api-v2` requires Node >=18, Express, pg, Sharp and environment configuration. Sharp/libvips compatibility on Bia2Host is unverified.
- Do not ask again whether PostgreSQL or the Bia2Host Node.js host exists; that history is established.
- No payment gateway: keep checkout/payment disabled and never mark an order paid.
- Preserve approved storefront appearance and logo. No changes to `main`, published store, production Supabase, production DB, DNS, or customer data without explicit approval.
- Test orders and dependent order history/reservation/line-item records must not be migrated.
- User prefers no additional paid services.

## Verified repository facts at last reconciliation
- Application baseline before this audit: `136929c50d9aeb3577d41756e834be70b1debd19`; CORS fix and tracking/documentation commits are recorded in `WORK_LOG.md`. Current branch HEAD must be fetched live.
- Main was previously observed at `b173786afbbe4143c3e76ab7b5e7c7b6d6985501`; re-check before any future comparison.
- CI #419 passed on the development branch.
- `migration/README.md` and `migration/api-v2/README.md` explicitly describe planning/staging-only work and no production deployment.
- Source inventory recorded in `migration/README.md`: Supabase PostgreSQL 17.11, 14 app tables, 47 migration entries; 21 products, 6 categories, 7 market quotes, one settings row, one site-content row; 2 test orders excluded from migration.
- Destination compatibility target documented as PostgreSQL 13.23. Reconcile this with the host's current actual version before applying DDL.
- New API has independent auth, catalog/customer/admin routes, order/reservation protections, Talasanj integration, secure media pipeline and content editor; consult detailed stage records in `migration/api-v2/README.md`. This does not imply host installation.
- Stages 45A–45G, 46A, 46B and 46D are documented as CI/staging implementation. In particular media upload requires configured private storage paths and Sharp support; public media reads remain gated. Legacy storefront still does not render the new content contract (`slides`, `tiles`, `special_offers`).

## Known open work — do not re-run completed tests blindly
1. Stage 47 API endpoint is implemented and CI #433 passed. A staging-only `/admin/orders` UI has been added and wired to GET /api/admin/orders, cursor pagination, status filtering, order details, and MFA-gated status updates. CI #440 passed the UI contract/syntax checks and the PostgreSQL 13 suite. Browser E2E, host installation, and deployment remain open. This is the next code task.
2. Finish legacy storefront integration for independent catalog, cart, customer auth, checkout-disabled behavior and content contract while preserving the approved visual design; no production edit.
3. Reconcile existing deployed v1.5.0 app and its host configuration with v2. The deployed v1 source may not exist in GitHub.
4. Confirm Node runtime and Sharp/libvips compatibility on Bia2Host; configure private media paths only after safe staging isolation.
5. Provision staging-only environment secrets securely (never commit or request them in chat).
6. Apply migrations only to a confirmed isolated staging DB, validate schema/data compatibility with actual PostgreSQL version, and migrate only approved non-order data/media.
7. Verify independent auth/MFA, catalog, site content, media, reservation worker/cron, backups and restore on staging.
8. Execute deployment on Bia2Host only through authorized access; currently connected tools do not provide cPanel/File Manager access.
9. Cutover remains blocked until all gates in `migration/README.md` pass and owner explicitly approves.

## Test/retest policy
- Every test has a stable ID in `TEST_REGISTRY.md`. Before running it, inspect its last result and the code/dependency/migration fingerprint.
- If the relevant code and environment have not changed since a passing test, reuse the recorded result; do not rerun it merely to fill time.
- CI success is scoped to the exact workflow/commit. Never convert CI success into a claim of live-host success.
- After every commit/CI/deployment action, update `WORK_LOG.md` and this file with exact commit, run, evidence, and remaining work.
- At the start of every new chat, read this file first, then `WORK_LOG.md`, `TEST_REGISTRY.md`, and the detailed migration README before doing anything.

## 2026-12-04 API bootstrap role reconciliation
- Source review found both administrator bootstrap scripts used the obsolete role name `mahgold_owner`, inconsistent with the actual cPanel Stage roles. Updated them to `mahgoldi_mahgold_stage`; README now documents the privileged connection requirement. Commits: `be459c5`, `b4a17bd`, `25a73a6`. No script was run and no host/database was changed. CI must be checked before treating the correction as verified.
- The API source is under `migration/api-v2/app.js`, not repository-root `app.js`. Runtime requires `DATABASE_URL`, `OTP_HMAC_SECRET`, `RATE_HMAC_SECRET`, `MFA_ENCRYPTION_KEY`; additional features depend on their respective secrets and storage variables. Keep all values out of Git/chat.
- Backup/restore: Stage SQL export (152.07 KB, Structure+Data) exists; restore is not tested. phpPgAdmin rejected the `\\restrict` psql meta-command; disposable `mahgoldi_restore_test` remains empty. UI has no Import option; no further blind SQL execution.
- The bootstrap role correction passed GitHub Actions run #570 (ID `47223699237`, commit `25a73a6d655b6d274c0e699e2a9df1a3cf61673e`): both PostgreSQL 13 and Node test jobs succeeded. This does not prove execution on cPanel.

## 2026-12-04 Stage API environment contract
- Added `docs/STAGE_API_HOST_ENVIRONMENT_CONTRACT.md` with source-derived startup requirements, optional feature gates, one-time admin bootstrap inputs, actual cPanel roles, and Pages Preview upstream safety. Commit: `d25b7c7`. No secrets or host settings were changed.

## 2026-12-04 Stage API package and runtime audit
- API package is `migration/api-v2`. Its bridge asset is now bundled locally and app.js serves it locally; CI compares it with canonical root copy. Node engine set to `>=22.23.0`; workflow Node changed from 20 to 22.23.0. CI run #575 on `216d15a` is pending at handoff. Previous package commits #571-574 passed.
- `docs/STAGE_API_DEPLOYMENT_READINESS.md` documents the cPanel flat package layout and deployment gates. CI run #575 (`47224603772`, commit `216d15a`) succeeded on Node 22.23.0, including bridge parity, dependency install, Node tests, and both PostgreSQL jobs. No host/cPanel/database/Cloudflare/storefront changes were made.
- `migration/api-v2/package-lock.json` is committed (npm lockfileVersion 3; 117 package entries; Sharp 0.34.5) and CI uses `npm ci`. Fixed a real media stream FileHandle double-close issue behind the EBADF test failure. CI run #579 (`47226493960`, commit `1356b32`) passed both PostgreSQL 13 and Node jobs, including npm ci, 178 Node tests, syntax checks, and DB regression suite. Sharp native binary/image-processing compatibility still needs actual cPanel Stage verification.

## Chat continuation instruction
If a chat limit is reached, the user should open a new chat in the same Mahgold project and send only:
`ادامه مه‌گلد از روی PROJECT_STATE.md؛ اول وضعیت و WORK_LOG و TEST_REGISTRY را از شاخه mahgold-independent-backend-migration بخوان، آخرین HEAD و CI را بررسی کن، کارهای انجام‌شده را تکرار نکن و مستقیم از اولین مورد باز ادامه بده. به main و نسخه منتشرشده دست نزن.`


## Cloudflare and host routing audit — 2026-12-03
- Live GitHub branch HEAD observed: `c9a71c1410ee513065266aeaf6208487c26f29cc`. Cloudflare Pages project `mahgold-production` has an automatically created preview deployment for this branch at `https://mahgold-independent-backend.mahgold-production.pages.dev`; the deployment succeeded.
- The preview deployment has `uses_functions=true`, but its Preview environment variables do not contain `MAHGOLD_API_ORIGIN`. The current `functions/_middleware.js` intentionally fails closed with HTTP 503 for `/api/*`, `/admin/*`, and `/media/*` when that variable is absent. Live preview smoke test `/api/health` returned HTTP 503. This is a confirmed configuration gap, not an API source-code route defect.
- Public host checks: `https://stage.mah-gold.ir/api/health` still returns the storefront HTML, so it is not a valid upstream API origin. `https://api.mah-gold.ir/api/health` currently returns JSON identifying a running Mahgold API version 2.0.0, and `/api/products` returns product data. Treat this API as potentially production-connected; do NOT configure it as the staging Pages upstream or change its data/config until isolation is proven.
- The Pages Preview config can only be made useful after a verified isolated staging API origin exists. Do not set `MAHGOLD_API_ORIGIN` to the live API merely to clear the 503. No Cloudflare settings, DNS, production Pages environment, host files, or databases were changed in this audit.
- Next safe task: establish an isolated backend origin on the existing staging host without external support. Current connected tools do not include cPanel filesystem/process controls; do not claim deployment or route repair until the stage origin returns API JSON.


## 2026-12-08 — Consolidated audit and current release blockers

- Current application-code HEAD audited: `155aab20a7a69408f73bd156228598abe50c3afe`; parent `b014bf951af5d042f7597b16ffc6c332e1679f51`. Latest code commit changes only `migration/api-v2/admin-site-content.js` (OTP request feedback and 60-second resend countdown).
- Documentation-only audit commit: `6f385daeba338340b490b909216a43b99dd9b6ec`, adding `docs/PROJECT_AUDIT_2026-12-08.md`. This is now the latest branch HEAD unless a newer commit is fetched.
- No GitHub Actions run is recorded for application-code HEAD `155aab2...`. Parent `b014bf9...` has successful isolated browser E2E run #163 (ID `47865968975`) and PostgreSQL 13/API run #863 (ID `47865968986`). These are parent-commit CI results only.
- **Critical confirmed gap:** root `index.html` still calls legacy Supabase Auth, PostgREST and Storage for customer/admin auth, products, store settings, market quotes, orders and images. No direct `/api/` calls were found in the storefront source. The V102 bridge only adapts GET `/rest/v1/site_content` to GET `/api/site-content`; writes and all other Supabase traffic pass through unchanged. The storefront is not fully migrated.
- Independent API source has catalog, customer/cart/order/checkout, guest, admin, media and auth route modules. This is repository implementation and CI evidence, not proof of cPanel deployment or frontend integration.
- Independent admin editor uses email OTP + TOTP. Latest client resend timer has source-level changes but no CI result on current code HEAD and no real email-delivery evidence. SMTP/Resend adapters require Stage environment configuration; no successful live Stage OTP delivery is verified.
- No bot/Telegram router or worker was found in the inspected API source inventory. Mark bot integration as not implemented/evidenced unless a separate requirement/source is identified.
- Prior Stage records report Node 22.23.5, PostgreSQL 13.23, a successful `/api/ready` check and synthetic Sharp/WebP processing. Treat these as historical observations, not current host verification. Private media environment path/canonical separation, Stage DB identity, current cPanel package, hostname isolation and restore procedure remain unverified.
- Do not use `api.mah-gold.ir` as Stage or configure Preview to it until isolation is proven. Keep payment disabled and do not migrate the two test orders or dependent history.
- Detailed route-by-route gap analysis and remediation order: `docs/PROJECT_AUDIT_2026-12-08.md`.
- **Next engineering task:** build a precise storefront-to-independent-API mapping and contract tests from the existing `index.html` call sites. Do not rewrite the large storefront or change visual design; migrate domain by domain with tests.



### 2026-12-08 follow-up — API contract mismatch inventory

- Follow-up source inspection mapped the current legacy storefront calls against API routers. Contracts are not interchangeable: product reads return a raw PostgREST array in the old UI but `{ok,products,limit}` in the API; settings omit financial markup by design; market quote symbol differs (`gold18` legacy vs `gold_18k` API); customer auth changes from password/JWT to OTP/session cookie; cart writes require CSRF; checkout in the current storefront source calls the legacy Supabase order-creation RPC; do not test it against a connected DB. Independent API checkout requires a cookie session, CSRF and idempotency key and remains disabled pending explicit approval.
- Legacy media upload uses Supabase Storage; independent upload is multipart, admin-session and MFA-step-up protected.
- The active admin route redirects to the content editor. Independent order/media pages exist, but a matching independent product/category/quote management UI was not found. Corresponding protected API mutation routes exist; the old embedded admin continues using Supabase.
- These gaps are detailed in `docs/PROJECT_AUDIT_2026-12-08.md`. The implementation must use a tested adapter and domain-by-domain transition; never replace the Supabase base URL globally.



### 2026-12-08 — Detailed storefront/API contract matrix

- Added `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md` and follow-up correction in `docs/PROJECT_AUDIT_2026-12-08.md`.
- Exact call-site inventory confirms Supabase Auth/PostgREST/Storage remains in the 992,511-byte root `index.html`; V102 intercepts only the site-content GET.
- **Critical correction:** storefront checkout capture handler calls legacy Supabase RPC `create_customer_order` and suppresses local demo handler. It can create an order/reserve stock if deployed with working legacy RPC. No test request was made. Do not execute against any connected DB.
- **Critical price parity gap:** storefront auto-price calculation depends on `pricing_mode`, gold quote and `default_markup_percent`; independent public catalog omits `pricing_mode`, public settings intentionally omit markup, and admin settings write only supports store name. Resolve canonical server-authoritative price and protected markup contracts before public catalog cutover.
- Cart/history currently use PostgREST and browser-supplied user/customer IDs; new API uses cookie sessions, CSRF and session-derived ownership.
- Next code task: pure contract normalizers/tests after price contract design; no global URL replacement.


### 2026-12-08 — Pricing engine and migration dependency audit

- Confirmed the current browser-side `computedPrice()` helper differs from the recovered historical database pricing formula. The browser helper is not proof of the authoritative old DB calculation. Existing `pricing.js` implements the recovered formula and has partial PG13 parity evidence, but is not wired into complete API product/quote/checkout transactions.
- API admin product DB function in migration 012 rejects `pricing_mode='auto'`; customer/guest checkout functions in 005/006 reject auto pricing. Public catalog omits `pricing_mode`; public settings omit markup; admin settings only saves store name.
- Guarded review installer 900 contains migrations 001–021 only. It excludes 023 (atomic auto-product repricing), 024 (manual quote function), and 025 (provider handoff authorization). Current API quote manual/provider routes call functions from 024/025. Actual cPanel Stage DB state is not verified, so these are installer dependency gaps, not a claim about live DB state.
- Schema/product validation allow more categories than the approved four. Keep store UI limited to rings, necklaces, bracelets and bangles.
- These release blockers and evidence are recorded in `docs/STOREFRONT_API_CONTRACT_MATRIX_2026-12-08.md`.
- Do not normalize missing `pricing_mode`, assume formula parity, execute 023–025, or test checkout against connected DB. Next task is a documented price-source decision and safe migration plan before adapter implementation.


## 2026-12-08 — Server-authoritative pricing contract decision

- Re-fetched active branch; HEAD before this documentation sequence was `7cb45b99a9d3993e5de4d3c853636f3289d7b2f2`.
- Reviewed the storefront/API contract matrix, source audit, recovered pricing function/trigger evidence, PostgreSQL 13 parity artifacts, `pricing.js`, catalog route, admin business route, pricing tests and draft migrations.
- Added `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` (commit `031e58e28a9f22df8c58ed123495988b7967d6d7`). It defines canonical persisted `products.price_toman`, safe public provenance, private MFA-protected financial configuration, PostgreSQL-authoritative transactional repricing, quote-source update semantics, checkout/payment gates and migration dependency review.
- Critical business ambiguity retained explicitly: legacy `default_markup_percent` must not be assumed equivalent to recovered `seller_profit_percent`. No conversion or default is authorized.
- Existing evidence reused: PG13 typmod-aware arithmetic 4/4 (run #47326551510) and synthetic trigger runtime pass (run #47328632560). These do not certify full trigger/transaction parity; no repeated run was performed.
- No application code, SQL migration, database, host, Cloudflare, DNS, production/Supabase data, storefront UI or checkout was changed.
- Next implementation stage: freeze the exact public catalog and private admin financial-config schemas in tests, then implement the transaction/migration only in disposable PostgreSQL 13 CI. Keep auto pricing and checkout fail-closed until all gates pass.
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

### Next implementation checkpoint
Proceed with synthetic PostgreSQL 13 tests for quote-field changes (`price_toman`, `observed_at`, `is_live`, `source`) independently, atomic rollback across quote/history/product/provenance writes, and concurrency/lock ordering. Do not execute those draft migrations against cPanel or any real DB. Keep auto pricing unverified and checkout/payment unchanged.

- Additional browser verification: workflow #214, run ID `47930521177`, same tested code commit `fe6e9d84d52c43d45e57fe07cb2eb7a778b0e9ca`, completed successfully; Chromium admin/payment-safety E2E 4/4 passed. This is CI browser evidence only, not a live-host deployment.


## 2026-12-08 — Latest pricing review checkpoint

- Latest review-only decision commit: `a9b74871255378d4628fb677a6ac11b79b3e89fc`; tracking commits follow in WORK_LOG, TEST_REGISTRY and this file. Fetch live branch HEAD before the next change.
- Reviewed draft quote privilege and mutation paths. Migration 003's intended runtime ACL gives the API role SELECT-only access to `market_quotes`; Talasanj ingestion in 023 and MFA-gated manual quote mutation in 024 are SECURITY DEFINER functions that explicitly invoke the shared repricer in their own transaction. Migration 025 authorizes a one-observation handoff but does not mutate the quote. A generic quote UPDATE trigger is not required for these approved mutation paths if the ACL/dependency sequence is enforced.
- The 023 historical 11-category internal repricing allow-list is deliberately kept distinct from the four-category storefront/admin allow-list. The extra historical categories must not be newly exposed in catalog or admin UI. See section 8 of `docs/PRICING_CONTRACT_DECISION_2026-12-08.md`.
- New test gates registered: runtime ACL enforcement; function-level coverage for `price_toman`, `observed_at`, `source`, `is_live`; all-or-nothing rollback including audit/provenance/one-use authorization; concurrency and lock ordering; all 11 internal categories versus four public categories.
- No SQL migration was executed and no new test result is claimed. Migrations 023–025 remain draft/not deployed; Stage schema/ACLs remain unverified. Payment/checkout remain disabled.
- Next implementation task: add the missing synthetic PostgreSQL 13.23 tests against disposable CI only, first proving the role privilege matrix and each supported quote mutation path. Do not modify the live database, host, production, DNS, Supabase or storefront.


## 2026-12-08 — Quote mutation ACL test now implemented

- Added `migration/tests/pg13-quote-mutation-privileges.test.js` and wired it into the disposable PostgreSQL 13 workflow after 022–025.
- It verifies: API role can SELECT `market_quotes`; cannot INSERT/UPDATE/DELETE; can execute the three intended quote mutation/authorization functions; cannot execute the internal repricing helper; does not inherit the owner role; and direct DML fails with SQLSTATE 42501.
- Dedicated ACL test step passed in run `47980193990`; non-superuser migration job passed. The full PG workflow was still finalizing at the time of this note.
- Existing integration tests already exercise the four-field transition semantics via the supported functions: Talasanj price/observation ingestion, manual source with `is_live=false`, and authorized provider handoff back to Talasanj with `is_live=true`; plus atomic rollback and concurrency.
- Current code/workflow commits: `3d0730c08bf3dbcb1ec535d0393f62af8f142766`, `e319414b97df3828ca1c97be1d448e955dc2b953`. Tracking commits: TEST_REGISTRY `ad489f8297821854fd9542625b6838996d787f60`; WORK_LOG `1305f3e158231e0a3f4eecb48e9ac3782c63ebd6`.
- Next: wait for full PG13 and Chromium runs to conclude, then address any failures only if present. After that, implement any missing rollback coverage specifically for one-use provider handoff authorization consumption and test all historical repricing categories. No real database or deployment work is authorized.

## Follow-up audit — product admin category validation (2026-12-08)

- Found and fixed a second legacy allow-list in draft migration 012: admin product writes now accept only the four approved categories. Regression test rejects seven historical-only repricing categories plus `نیم ست`.
- Code: `bbafaabb0d08ddb1f1b58e50dc61328cdf23f65b` (migration), `f1c3a2da73418c45f449a06dc834a77c9a05a279` (test).
- PG13 run #48038718198 completed success on exact test SHA `f1c3a2da73418c45f449a06dc834a77c9a05a279`; both PG13 jobs passed, including Stage 41 product mutation category rejection. Prior CATEGORY-BOUNDARY-11v4 result remains passed for migration 013 and internal repricing. Exact-SHA browser E2E was cancelled and is not claimed.


## 2026-12-08 — Stage 65 category API boundary audit and canonical slug hardening

- Audited mounted route declarations and database mutation boundaries on the active migration branch.
- Public read routes: `GET /api/categories` and `GET /api/products`; both constrain results/filters to انگشتر، گردنبند، دستبند، النگو. Invalid public product category filters return 400 before database access.
- Admin write routes: `POST/PATCH /api/admin/products` and `POST/PATCH /api/admin/categories`; products are manual-only and require scoped step-up MFA plus CSRF. API role has no direct product/category table DML and can only call the SECURITY DEFINER mutation functions.
- Found and fixed a DB-function bypass gap: `admin_save_category` previously accepted any syntactically valid slug for an allowed category name. The function now enforces the exact pairs انگشتر/rings, گردنبند/necklaces, دستبند/bracelets, النگو/bangles even when Express validation is bypassed. PG13 regression rejects a mismatched slug under `mahgoldi_mahgold_api`; rename fixture uses the canonical destination slug.
- OpenAPI product/category schemas and public category query now declare the exact four-category enums; product write schema explicitly requires manual pricing mode.
- Exact-SHA validation: PostgreSQL 13 run #886 / ID `48042208432` passed both `pg13-and-node-tests` and `pg13-non-superuser-migration` on code SHA `b3c5695731c8b379486ce9fb9c3657e56d3b9a67`. Browser E2E #271 / ID `48042208378` passed on the same SHA.
- Existing internal repricing allow-list of 11 historical categories remains separate and unchanged; its prior PG13 evidence is run `48038229051`. No historical category was added to public/admin catalog.
- Route audit found no mounted `GET /api/admin/products` or `GET /api/admin/categories` endpoints. Admin products/categories are not yet a complete browse/edit UI; the independent admin entry currently routes to site-content editor. Do not treat write endpoints as a complete admin catalog workflow.
- No live database, Stage host, Supabase, Cloudflare, DNS, production, payment, checkout, or storefront visual code was changed. All SQL execution was disposable PostgreSQL 13.23 CI only.

### Next checkpoint
Define and test the protected admin catalog read projection (active/inactive products and the four categories only), including private-field exclusion, cursor/limit behavior, session + CSRF requirements, and OpenAPI route coverage. Then align the admin UI with these exact endpoints. Do not use the public catalog projection as a substitute for admin reads; do not enable automatic pricing or checkout.


## 2026-12-08 — Protected admin catalog read projections

- Implemented authenticated + CSRF-protected `GET /api/admin/products` and `GET /api/admin/categories`.
- Both endpoints are restricted to the four approved catalog categories, support active/inactive/all filtering and bounded limit/offset pagination, and use deterministic ordering.
- Product response uses an explicit allow-list and excludes markup, seller profit, commission, labor, VAT, payment, customer, and audit internals. Category response is similarly projected.
- OpenAPI and HTTP regression tests cover both routes, CSRF, invalid filters, inactive records, category restrictions and private-field exclusion.
- Exact-SHA validation on `4da499cb7b05b9257519abe88bcee39a6484748f`: PostgreSQL 13 workflow `48045123530` passed; browser/admin/payment-safety E2E `48045123455` passed.
- This closes the previous missing admin catalog read-route gap. Admin catalog UI itself is not yet wired to these endpoints.
- No production/Stage host, real DB, Supabase, Cloudflare, DNS, payment, checkout, customer/order data or storefront appearance was changed. SQL remained isolated to PG13 CI.

### Next checkpoint
Implement the independent admin product/category browse UI against these protected read/write contracts, preserving the existing visual system and manual-only pricing. Keep payment and checkout disabled.


## 2026-12-08 — Admin catalog category edit browser verification

- Exact code/test SHA: `0e6489d2654e20e1115bb4868ccbc69b7d57650e`.
- Added a Chromium E2E test for editing an existing approved category through the independent admin workspace.
- The test verifies the `PATCH /api/admin/categories/:categoryId` request, canonical `گردنبند/necklaces` pair, CSRF token, scoped `category.catalog` MFA proof, and submitted description/icon/sort/active fields.
- Browser workflow run `48074189767` passed on the exact SHA: **7/7 Chromium tests passed**, including catalog product creation and category editing. An earlier test attempt exposed a race in the test assertion; it was corrected to await the completed PATCH response. No application write was made to any live database.
- The PostgreSQL/Node workflow run `48073952555` also passed on the preceding test-only SHA `bb96c79e20e554fa7d58fe063edcf529f8773d8f`; no SQL or migration files changed after that run.
- This remains source + isolated CI evidence only. No cPanel deployment, Stage/Production database, DNS, Cloudflare settings, Supabase, payments, checkout, customer/order data, or approved storefront visuals were changed.
- Next: add equivalent browser coverage for product editing and category creation, then audit the end-to-end catalog UI contract and regenerate the Stage artifact only after the code checkpoint is stable. Keep all live deployment and configuration changes blocked pending explicit approval and a verified Stage-only API origin.


## 2026-12-16 — Stage customer bridge packaging correction

- Root `customer-auth-bridge.js` was present on the migration branch but omitted from the Stage archive because the deployment manifest only followed CommonJS imports and `path.join(__dirname, ...)` static assets; the storefront loads this browser script dynamically by URL.
- Added an identical packaged copy at `migration/api-v2/customer-auth-bridge.js` (source blob SHA `4814120d9f421ed96b91a67ad39e6475d8fb72ac`).
- Updated `stage-deploy-manifest.js` to explicitly include the browser-loaded customer bridge and reject missing, symlinked, or non-regular asset files.
- Updated manifest regression tests to require the bridge in the deployment file set, and updated the PostgreSQL/Node workflow to byte-compare the packaged bridge with the canonical root source and run `node --check`.
- Commits: packaged copy `0915483101abbee9cb7ae4486f1538d0e8466a4a`; manifest `c1e87169ebd788833bbbfdd643a3f91802515ba8`; test `6c36bb4aec2f275d5bb1bf9dafddc78e6a7b0b6b`; workflow `69989eb3824b269a68bc319f64421f6a9a6a788e`.
- No Stage files, cPanel process, database, environment variables, media storage, Production, DNS, Cloudflare, payment, checkout, or storefront visuals were changed. The previous artifact is still incomplete and must not be deployed. Await exact-HEAD CI and a newly generated artifact before Stage deployment.


## 2026-12-16 — Customer bridge Stage artifact regenerated and verified

- Corrected the Stage manifest test fixture and syntax, and added the browser-loaded `customer-auth-bridge.js` to archive test fixtures.
- Exact code SHA: `b937a7e39838d50ccd1fc9babcb03398a9c1030a`.
- PostgreSQL/Node workflow run `49671567708` completed successfully: both `pg13-and-node-tests` and `pg13-non-superuser-migration` passed.
- Browser E2E run `49671567638` completed successfully: Chromium admin and payment-safety E2E passed.
- Deployment artifact `mahgold-stage-deployment`, artifact ID `16940343320`, ZIP size 97,283 bytes, GitHub digest and downloaded ZIP SHA-256 both `7313ef2e9a2108b7703b050bc2df9c24a7c8d518ea8afed1c376aa877c1f60e0`.
- Downloaded ZIP contains `mahgold-stage-deploy.tar`; verified the USTAR archive has 48 members (47 manifest payload files plus the manifest), all payload sizes/SHA-256 values match, and `customer-auth-bridge.js` is present. The packaged bridge is byte-identical to the canonical root source (Git blob SHA `4814120d9f421ed96b91a67ad39e6475d8fb72ac`).
- Artifact has not been installed on Stage. No Stage file, cPanel process, database, environment variable, media directory, Production, DNS, Cloudflare, payment, checkout, customer/order data, or approved storefront visual was changed.

### Next checkpoint
Transfer the verified ZIP to the user's Stage host, then perform only a read-only comparison of its payload against the active Stage files and produce a preservation/merge list. Do not overwrite Stage files or restart the app until Stage-only differences are explicitly reconciled.


## 2026-12-16 — Manager-defined catalog categories (development branch only)

- Owner approved expanding the public storefront category allow-list to the exact ten existing menu categories and enabling administrators to create additional categories.
- Public category/product APIs remain limited to the ten approved storefront categories. Manager-created categories are available in protected admin category/product workflows but are not automatically exposed in the public storefront menu; this preserves the approved appearance until separate approval.
- Development changes seed the ten categories, remove the obsolete static product category CHECK, validate product category membership against public.categories, allow safe custom Persian names and lowercase ASCII slugs, and make admin product/category lists dynamic.
- All work remains on the development branch and disposable PostgreSQL 13 CI. No Stage/Production deployment, live DB migration, storefront HTML/CSS, DNS, Cloudflare, payment, order or customer data changes are authorized.
- This checkpoint is complete only after exact-SHA PostgreSQL 13 and Node/Chromium workflows pass. Automatic pricing and public catalog cutover remain blocked by existing price/data reconciliation gates.


### Verification completed — 2026-12-16

- Category feature implementation tested at code commit `21f6197923045c69b59c177437d1a8773189015a`.
- GitHub Actions: isolated PostgreSQL 13 + Node workflow #1378 (run `49806570470`) **SUCCESS**; non-superuser migration and guarded installer ownership/payment-safety checks **SUCCESS**.
- GitHub Actions: isolated Chromium browser E2E workflow #828 (run `49806570644`) **SUCCESS**; admin catalog create/edit, dynamic category controls, login/session/CSRF and payment-safety tests passed.
- Stage browser workflow also completed read-only Stage readiness and public API/admin-shell contract smoke checks successfully. No Stage upload, restart, migration, write, or deployment was performed.
- Final code remains development-branch-only. Public APIs expose exactly the ten existing approved categories; custom manager-created categories remain admin-only and are not automatically inserted into the public storefront menu.
- No production, main branch, live database, live Supabase, DNS, Cloudflare Production, payments, customer or order data was changed.


## Latest checkpoint — 2026-12-18 (live Stage editor mismatch detected)

- Added read-only Stage smoke assertions for the visual site-content editor and its CSS, JS, shared theme, and admin-session assets in workflow commit `6435af51799b7a08ee47af97da5d550812e89066`.
- Exact-HEAD browser workflow run `50257142079` completed with **FAILURE**. The isolated Chromium E2E suite passed 10/10; Stage `/api/ready` returned a healthy API/database response.
- The Stage read-only smoke reached `/admin/site-content-editor` and received HTML, but that HTML did not contain the expected current visual editor field `id="storeName"`. The check stopped at that mismatch. Thus the current Stage-served editor is not the visual editor version in the development branch (or is otherwise serving different markup); the newer editor CSS/JS/theme asset checks were not reached.
- This is a confirmed live Stage/source mismatch, not a local browser test failure. Do not weaken the assertion to conceal it.
- No Stage files, cPanel settings, database state, app process, environment variables, Production/main/DNS/Cloudflare Production/Supabase, customer/order/payment data, or live deployment were changed.
- Next: reconcile the Stage-served editor against the verified development-branch package, then perform a Stage-only deployment through an available authorized server execution path. Direct cPanel/filesystem write access is not available in this ChatGPT environment.

## Header visual-validation follow-up — 2026-12-18

- During code review of the approved logo background key, corrected the SVG alpha matrix so transparency is calculated from all RGB channels rather than blue alone. Commit: `b6000a5514f3c70687a4cb2a45a6f58e74cd9316`.
- Repository browser E2E workflow is active but no workflow run is associated with this commit yet. No visual browser verification has been completed.
- The current change remains development-branch only. Stage and Production were not accessed or modified. Do not mark the logo as visually validated until desktop/mobile browser rendering is inspected.

## Latest checkpoint — 2026-12-19 (independent category page V110)

- Approved storefront architecture: independent home, category, product detail, and cart pages; checkout remains within the existing non-real-payment flow. First implementation stage is the category page only.
- Added a real `/category/<encoded-category-name>` route backed by Cloudflare Pages `_redirects`, with browser back/forward support and direct URL loading. Existing category rendering, product filtering, sorting, computed pricing, add-to-cart and detail actions continue to use the current storefront runtime.
- Added the V110 editorial-luxury category-page stylesheet: responsive product grid, refined search/filter panel, clearer product cards and mobile layout. The approved brand mark and current font assets remain in use.
- Extended the standalone build to copy all CSS/JS assets referenced by the storefront, emit `dist/category/index.html`, and validate the category rewrite and V110 assets.
- Development branch only. No Stage upload/restart, Production/main/DNS/Cloudflare Production, database, payments, orders or customer data were changed.
- Verification: route parser and build script passed JavaScript syntax checks; a mocked browser-history check confirmed direct route initialization, category pushState and back navigation. Extended the Chromium storefront browser check to exercise category navigation, back/forward and direct category URL loading at desktop and mobile sizes. Await exact-commit CI before marking browser verification complete.

## Latest checkpoint — 2026-12-19 (independent product detail page V111)

- Added standalone product detail route `/product/{id}` on development branch `mahgold-independent-backend-migration`. The page reuses the existing `showDetails` product renderer, verified product price, stock/specification content, existing add-to-cart action and current cart flow; no parallel pricing or inventory logic was introduced.
- Product detail is now a full page with a responsive editorial layout coordinated with category page V110. Browser back/forward and direct URL loading are handled; the previous product-detail modal is hidden and no longer used as the user-facing detail surface.
- Added product route rewrites to `_redirects`, product page output packaging to `scripts/build-pages.js`, and Chromium coverage for product click navigation, price/actions, history navigation, and direct product URL loading on desktop and mobile.
- Files: `index.html`, `mahgold-product-page-v111.js`, `mahgold-product-page-v111.css`, `_redirects`, `scripts/build-pages.js`, `migration/api-v2/scripts/storefront-header-browser-check.mjs`.
- This is development-branch source only. No Stage upload/restart, database migration/write, Production/main/DNS/Cloudflare Production/Supabase change, customer/order/payment data mutation, or deployment occurred.
- Verification: JavaScript/build syntax and exact-HEAD CI are pending. The prior category-page Chromium run had a failure in its storefront header/build verification stage; that failure has not been diagnosed here and must be kept distinct from V111 product-page coverage. Do not claim category or product browser verification passed until CI completes.
- Next: run exact-HEAD Chromium and PostgreSQL/Node workflows; diagnose any browser/build failure before considering Stage rollout. Keep Stage and Production untouched.

- Follow-up CI diagnosis: V111 browser workflow reached the build step successfully; the failure was the pre-existing category test clicking the first category tile, which can be a narrow category with no seeded products in the browser fixture. The test now explicitly selects the “همه زیورآلات” tile so product assertions are deterministic. This is a test-only correction; storefront behavior is unchanged.

- Browser CI follow-up: PostgreSQL 13 + Node suite passed. Chromium reached the category assertions but the isolated browser server has no live catalog API, so the public API correctly returned no verified products. Updated the browser harness to provide a deterministic, explicitly synthetic verified-product API fixture, and added `/product/*` SPA fallback to its local test server. This is test harness only; no application or Stage data changed.

## V112 — standalone cart route (2026-12-19)
- Added `/cart` as a direct storefront route while reusing the existing cart DOM, render function, quantity controls, inventory limits, customer session, remote cart synchronization, and server-side order/reservation submission.
- Added browser-history behavior: opening the cart from another page pushes `/cart`; closing returns to the previous route; direct `/cart` entry renders the existing empty/populated cart surface and closes safely to the storefront.
- Added `mahgold-cart-page-v112.js` and `mahgold-cart-page-v112.css`; loaded them from `index.html`.
- Added `/cart` and `/cart/*` rewrite rules and `dist/cart/index.html` output/asset checks in `scripts/build-pages.js`.
- Extended desktop/mobile Chromium coverage for cart route navigation, selected product rendering, quantity increment, remove action, and direct cart URL load.
- No new checkout/payment behavior, pricing logic, product data, database schema, Stage or Production deployment was introduced.
- Verification pending for commit containing V112: isolated PostgreSQL 13 and Node CI plus Chromium E2E. Earlier PostgreSQL run for commit `8080b405bb135d7400c196372c0fc9c82b27b806` passed; its Chromium runner remained in progress with no updated timestamp, so it is not counted as a pass.


## 2026-12-19 — Supabase runtime disconnection (development branch)

- Removed the embedded Supabase project URL and publishable key from the storefront source. Legacy constants now resolve only to the same-origin host with an empty legacy key.
- The storefront compatibility guard maps the remaining legacy site-content GET to `/api/site-content`, blocks legacy same-origin PostgREST/Auth/Storage routes, and rejects residual requests to hosted Supabase endpoints before any network request is sent.
- Enabled and packaged the independent customer bridge before legacy form listeners. Customer authentication, cart persistence, order history and checkout now use the Node API; checkout submits to `POST /api/checkout` with CSRF and an idempotency key. Payment remains disabled.
- Removed the obsolete V33 customer-cart/checkout script. The storefront's management entry now routes to the existing independent `/admin` application; the legacy embedded manager is not the active admin surface.
- Removed the scheduled Supabase backup workflow from this development branch. This does not alter the default branch's scheduled workflow; disabling that workflow there would require a separately authorized default-branch change.
- Added regression coverage for credential removal, blocked legacy routes, independent checkout ownership, asset packaging and workflow removal.
- All changes are development-branch source only. No Stage upload/restart, Production/main change, live database, live Supabase project, DNS, Cloudflare Production, customer/order data, or payment configuration was changed. Exact-HEAD CI remains pending.


- CI follow-up: the first exact-HEAD PostgreSQL/Node workflow reached the source/package parity gate and found the packaged `migration/api-v2/site-content-bridge.js` had not yet been synchronized with the root storefront adapter. The PostgreSQL migration/regression steps passed; Node tests were skipped after this parity failure. The package copy has now been synchronized. Re-run exact-HEAD CI before calling the disconnection complete.


- CI follow-up: the first re-run confirmed PostgreSQL 13 migration/regression and non-superuser checks passed, but legacy storefront unit tests correctly flagged changed bridge semantics (old tests still expected hosted requests to pass through). The browser check also exposed the old signup initializer running after the OTP bridge and restoring an eight-character password constraint. Updated the bridge tests to assert blocked legacy requests, adapted legacy site-content reads before the external-host guard, and moved the customer bridge after the old form initializer but before user interaction. Re-run exact-HEAD CI is required.


## Latest checkpoint — 2026-12-20 (manager-created categories published to storefront)

- User approved publishing manager-created categories in the public storefront, including the category navigation rail and category product filter. Only active categories are exposed publicly; inactive categories remain hidden.
- Public API `GET /api/categories` now returns all active rows from `public.categories`, rather than a hard-coded ten-category subset. Product listing is scoped to products whose category has a matching active category row. Category filters are parameterized and reject unknown/inactive or unsafe names.
- Storefront normalizers accept safe manager-created category names and validate category slugs. Category names are bounded (2–80 characters), trimmed, and reject markup/control characters.
- The storefront content bridge merges active category names and approved media icons from the independent API. Root and packaged bridge copies are byte-identical.
- Storefront category rail now builds buttons and labels with DOM APIs and `textContent`, not HTML interpolation. Custom names are preserved by product classification and therefore work with the existing category page/filter. Existing classes, layout, colors, fonts, logo, navigation structure, and admin UI were not redesigned.
- Regression coverage includes active manager-created category filtering, rejection of inactive/unknown and unsafe filters, safe normalization, bridge propagation, and Chromium desktop/mobile selection of a synthetic custom category with only its matching product shown.
- Exact-HEAD CI on `110d1e6a1c0471cc207c0697a33c3519f40ecdb4`: PostgreSQL 13 + Node workflow run `50541821263` **SUCCESS**; Chromium browser E2E run `50541821310` **SUCCESS**. The non-superuser migration checks also passed within the PostgreSQL workflow.
- Commits for this change are on `mahgold-independent-backend-migration` only. No `main`, Stage upload/restart, Production, DNS, Cloudflare Production, database migration/write, payment, order, or customer data change occurred.
- Next: wait for explicit approval before any Stage deployment; until then the category support remains source-only on the development branch.

## Latest checkpoint — 2026-12-20 (new storefront Home hero photo redesign)

- User approved replacing the previous decorative geometric Hero with an editorial photography-led Hero, inspired by Veyrelle; scope limited to the Home Hero.
- Replaced the decorative orbit/stone placeholder in `storefront-v2/index.html` with the repository's existing `/Mahgold_Full_Width_Header.webp` asset, avoiding an unlicensed third-party image and preserving the approved logo and site palette.
- Updated only the Hero-specific rules at the end of `storefront-v2/storefront.css`: large editorial image, subtle dark caption overlay, responsive desktop/mobile composition, restrained image reveal, and reduced-motion fallback. Existing page sections, navigation, product/API behavior, admin, backend and database remain unchanged.
- Commits: HTML `b64423400f515d1243a77c324ec4892a45750da6`; CSS `42752fd83b68a1ff134748897406693339e9963b`.
- Current source HEAD at checkpoint: `42752fd83b68a1ff134748897406693339e9963b`. No Stage deploy/restart, Production/main/DNS/Cloudflare Production/Supabase changes, database writes/migrations, payment, or customer/order changes.
- Next: wait for the exact-HEAD Preview build, then inspect the Preview visually before asking for acceptance. Do not start another page or section before user approval.


## Latest checkpoint — 2026-12-20 (conceptual Mahgold home Hero implemented; visual review pending)

- User approved executing a concept-led Hero redesign after rejecting the previous single-photo banner as insufficiently designed.
- Replaced the photo banner in `storefront-v2/index.html` with an original inline SVG still-life scene: a fine gold necklace with a ruby-toned pendant, sculptural velvet folds, warm spotlight, and restrained editorial labeling. This is original artwork authored for Mahgold; no Veyrelle source assets or third-party template code were copied.
- Replaced only the final Hero-specific CSS override in `storefront-v2/storefront.css` with a responsive art-directed composition, controlled reveal animation, and reduced-motion fallback. Existing palette direction, approved logo, font declarations, navigation, all non-Hero sections, API calls, catalog/cart logic, admin, backend and database remain unchanged.
- Commits: Hero markup `e9188fe7341267cb9dce57ad38808223d4794dc8`; Hero styling `5230d84ea7931a21d23453180e87dd19ecf6e2cb`.
- Development branch only. No Stage upload/restart, Production/main/DNS/Cloudflare Production/Supabase changes, database migration/write, payment, or customer/order data mutation occurred.
- Next: verify the exact-HEAD build and obtain the Cloudflare Pages Preview URL; then pause for the user's visual acceptance. Do not start another storefront section until this Hero is approved.


## Latest checkpoint — 2026-12-20 (Veyrelle-inspired editorial hero reconstruction)

- Replaced the rejected inline SVG necklace concept in `storefront-v2/index.html` with an editorial hero scene using the repository's existing `/Mahgold_Full_Width_Header.webp` asset; no new logo, image asset, or backend/API dependency was introduced.
- Reworked only the isolated new-store hero presentation in `storefront-v2/storefront.css`: large asymmetrical image composition, layered wash, inset frame, editorial caption/index, responsive desktop/mobile behavior, and reduced-motion fallback. Existing palette/font family and all non-hero sections remain unchanged.
- Added a reduced-motion-aware, requestAnimationFrame-throttled scroll parallax for the hero image in `storefront-v2/storefront.js`. Existing category/product/quote API calls and interactions are unchanged.
- Commits: HTML `8c8b3d1631a4d07d6a8cd7d7c242c5a002911bc7`; CSS `1fb0aabb01d105fc373709ef6debcacf450a008b`; JS `82ec71071d52e034351229eeb2aac74db323ad0a`.
- Branch HEAD after code changes: `82ec71071d52e034351229eeb2aac74db323ad0a`. Cloudflare Pages Preview for this exact commit was created at `https://26576b97.mahgold-production.pages.dev`; at checkpoint time its deployment was still queued, so no successful build or browser-render verification is claimed.
- Scope safety: development branch only; no Stage deployment/restart, Production/main/DNS/Cloudflare Production/Supabase setting change, database migration/write, payment, or customer/order mutation.
- Next: verify the exact-HEAD Preview build is successful, then inspect the Hero at desktop and mobile and wait for user visual approval before any further storefront work.

## Latest checkpoint — 2026-12-20 (supplied jewelry storefront reference applied to isolated home)

- User supplied the complete HTML/CSS/JS reference titled “زرین پارسی | طلا و جواهرات لوکس” and explicitly instructed to apply it to Mahgold; there is no pre-approved Mahgold storefront visual design.
- Replaced only `storefront-v2/index.html` with the reference's header / full-viewport hero / collections structure, adapted brand naming and exact existing Mahgold logo asset. The supplied reference's fabricated brand identity, static product labels/prices, and sample static Unsplash product cards were not carried over.
- Updated `storefront-v2/storefront.css` with the reference's dark/gold palette, transparent-to-compact scroll header, full-screen jewelry hero, entrance animation, 3-column desktop collection cards, hover zoom/reveal, fade-up, and responsive mobile navigation/layout. Existing CSS retained for unrelated compatibility; new isolated rules are scoped to `.reference-storefront`.
- Updated `storefront-v2/storefront.js` to implement header compact/hide-on-scroll-down/show-on-scroll-up behavior, mobile menu, hero CSS entrance animation support, and IntersectionObserver fade-up. Product cards, category tiles and 18K quote remain dynamically sourced from the existing independent API routes: `/api/products`, `/api/categories`, `/api/market-quotes/gold-18k`. No Supabase connection or new backend route.
- Commits: HTML `48ccc7183e02d67946782b140a888f12110ac4dc`; JS `8f02a33ace575acf9e08948ab83dfe88e6f355ce`; CSS `bf553c7c682e0a32614fd7d1757a5b0158f30c10`.
- This is development-branch source only. No Stage upload/restart, Production/main/DNS/Cloudflare Production, database, admin, authentication, payment, customer/order data, or existing storefront changes.
- Verification status: source edits committed. Exact-HEAD build/browser workflow and Cloudflare branch Preview have not yet been confirmed; do not describe the page as visually/browser verified until those checks finish.
- Next: verify CI/build and branch Preview for the exact updated HEAD, then provide the isolated `/new-store/` preview for user review.

## Smart header behavior alignment — 2026-12-20

- Reviewed user's supplied hide-on-scroll header specification against `storefront-v2`.
- Updated only the header rules in `storefront-v2/storefront.css` and `installHeader()` in `storefront-v2/storefront.js`.
- Exact states now: at scrollY < 10 remove `scrolled` and `hide` (full-size transparent); beyond top add compact `scrolled`; while scrolling down beyond 120px add `hide`; while scrolling up remove `hide`. CSS uses 100px/70px desktop header heights, translateY(-100%) hide, and 56px/42px logo sizing. Mobile header sizing and existing menu toggle are retained.
- Existing Mahgold logo, nav routes, and mobile menu behavior retained. No HTML structure, API, backend, admin, database, or production changes.
- Commits: CSS `f740c5e8d59ea115bd1364260c05a5fe9a8d5991`; JS `cb488c5c6477727285898cf84bf49fe4b659c381`.
- This is a source-level implementation; no live browser interaction test was performed in this step.
