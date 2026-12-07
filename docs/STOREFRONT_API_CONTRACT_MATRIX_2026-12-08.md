# Mahgold — Storefront to Independent API Contract Matrix

Audit date: 2026-12-08  
Branch: `mahgold-independent-backend-migration`  
Repository HEAD at audit start: `0547615b1f969e6d8ed6805c62a5ad28d83391a4`  
Storefront file: `index.html`, blob `5e25dc9e27bd67200393393e794a15418d307cea`, 992,511 bytes, 2,575 lines  
API package: `migration/api-v2/`

This is a source-only contract audit. No request was sent to Supabase, cPanel, Stage, Production, or any database. No order, customer, payment, or media operation was executed.

## Executive finding

The active branch's root storefront is still coupled to the legacy Supabase API. The V102 bridge only intercepts one request: **GET** `/rest/v1/site_content`. The bridge does not migrate products, quote reads, store settings, authentication, customer cart, order history, checkout, admin operations, or image storage.

The independent API is not a drop-in PostgREST replacement. It uses different routes, wrapped JSON responses, server-managed HttpOnly session cookies, CSRF tokens, MFA step-up proofs, UUID validation and (for checkout) an idempotency key. A global URL substitution or a broad search-and-replace would break the storefront and weaken security.

The current storefront checkout source explicitly calls the legacy Supabase RPC `/rest/v1/rpc/create_customer_order`. It is not safe to test this handler against a real connected environment because it can create an order and reserve stock. Do not execute it during this migration audit.

## Source inventory and exact call sites

| Domain | Legacy storefront call site(s) | Current legacy behavior |
|---|---|---|
| Product public read | `index.html:1418-1434`, `1472` | Direct Supabase PostgREST read of active products; maps rows into local UI fields including `pricing_mode`. |
| Market quote public read | `index.html:1436-1446` | Reads the whole `market_quotes` table and finds a gold row by matching several symbol/title spellings. |
| Store settings read | `index.html:1389` | Reads full `store_settings` row, including `default_markup_percent`. |
| Customer signup/login | `index.html:1462-1467` | Supabase Auth email/password signup and email/password or phone/password login. |
| Customer logout/session restore | `index.html:1466`, `1543`, `1566-1578` | Supabase logout, JWT access/refresh tokens, refresh endpoint and localStorage persistence. |
| Customer cart | `index.html:1489-1518` | PostgREST `customer_cart_items`, filtering by browser-held user ID; bearer token is attached. |
| Customer order history | `index.html:1546-1555` | PostgREST `orders` filtered by browser-supplied `customer_id`, with nested order items. |
| Checkout/order creation | `index.html:1580-1598` | Capture-phase submit handler calls Supabase RPC `create_customer_order`; stops later handlers with `stopImmediatePropagation()`. |
| Embedded admin login | `index.html:1473-1474` | Supabase password login followed by PostgREST lookup in `store_admins`. |
| Product administration | `index.html:1399-1401`, `1471-1472` | Supabase POST/PATCH/DELETE on `products`; delete is hard delete in the old UI. |
| Pricing/settings administration | `index.html:1389`, `1402` | Writes `default_markup_percent`, store name, site content and a legacy `gold18` quote. |
| Admin order list/status | `index.html:1403-1406` | Supabase nested order list and direct status PATCH. |
| Site-content public read | `index.html:1763` | Supabase PostgREST GET; V102 bridge intercepts this one GET only when loaded on the Cloudflare-served storefront. |
| Site-content admin write | `index.html:1769-1775` | Embedded editor uploads media then PostgREST PATCHes `site_content` and `store_settings`. V102 does not intercept writes. |
| Market quote admin | `index.html:1776-1779` | Supabase list, generic create/update and DELETE for `market_quotes`. |
| Product/content image upload | `index.html:1397`, `1769-1772` | Supabase Storage bucket `product-images`; returns a public Supabase Storage URL. |
| Direct legacy service configuration | `index.html:1414-1421`, `1455-1471`, `1479` | Hard-coded Supabase project URL/publishable key; `API=ZARIN_URL`; all legacy helpers build Auth/PostgREST/Storage paths on this origin. |

## Route-by-route contract mapping

| Storefront operation | Legacy contract | Independent API contract | Mismatch / required action | Priority |
|---|---|---|---|---|
| Public products | `GET /rest/v1/products?select=*&is_active=eq.true&order=created_at.desc`; raw array. Legacy mapper reads `id,name,category,weight_grams,karat,price_toman,pricing_mode,stock,description,image_url`. | `GET /api/products?category=&limit=`; `{ok:true,products:[...],limit}`. Query currently selects `id,name,category,description,image_url,weight_grams,karat,price_toman,stock,tag,attributes`; it does not select `pricing_mode`. | Add tested response unwrapping and field normalization. Resolve whether price is canonical in `price_toman` or requires a pricing-mode/quote calculation. Do not assume `pricing_mode` is available from the API catalog. | P0 |
| Public categories | Old storefront uses its own category list/content and product category values; no equivalent PostgREST category list call was identified in the main UI. | `GET /api/categories`; `{ok:true,categories:[...]}`, active-only, ordered. | Define whether the storefront categories come from the approved fixed four categories or editable site content. Do not let API category data introduce unapproved categories. | P1 |
| Public store settings | `GET /rest/v1/store_settings?id=eq.1&select=*`; raw array; UI reads `store_name` and `default_markup_percent`. | `GET /api/store-settings`; `{ok:true,settings}`; returns `store_name,currency,price_provider_status,updated_at` and deliberately omits financial markup. | Public endpoint must remain free of private financial settings. Decide a protected admin-only source/contract for markup and price calculation; current inspected admin PATCH only saves `store_name`. | P0 |
| Public gold quote | `GET /rest/v1/market_quotes?select=*&order=observed_at.desc`; raw list; legacy matching accepts `gold18`, `gold_18`, `18k` and Persian title variants. | `GET /api/market-quotes/gold-18k`; `{ok:true,quote}`; queries symbol `gold_18k`, validates freshness and returns 503 when missing/stale. | Normalize symbol/shape; handle 503 as unavailable without silently using stale/demo values. Confirm the Stage quote row and Talasanj source before claiming live pricing. | P0 |
| Site content read | `GET /rest/v1/site_content?id=eq.1&select=content`; raw array with `content`. | `GET /api/site-content`; `{ok:true,content,updated_at}`. V102 returns PostgREST-compatible `[{content,updated_at?}]` for this single legacy GET. | This is the only bridged operation. Verify Pages middleware injection and API origin on isolated Preview. Keep the compatibility bridge temporary and test the array shape. | P1 |
| Site content write | `PATCH /rest/v1/site_content?id=eq.1`; old body includes `content,updated_at,updated_by`; raw array expected. | `PATCH /api/admin/site-content`; body exactly `{content}`; requires admin cookie, CSRF and `X-Admin-Step-Up`. Returns `{ok:true,data}`. | Replace embedded editor with independent editor; do not send `updated_by` from browser or bypass step-up. V102 does not adapt writes. | P0 |
| Customer signup/login | Supabase `POST /auth/v1/signup` or `POST /auth/v1/token?grant_type=password`; expects access/refresh JWT and user object. | `POST /api/auth/otp/request` body `{channel,destination}`; `POST /api/auth/otp/verify` body `{channel,destination,code}`; server sets HttpOnly `mahgold_session` cookie and returns `csrfToken`/user. | This is a product/UX and security-contract change, not a URL swap. Preserve approved visual design but replace password/JWT flow coherently with OTP and cookie session. Real email/SMS delivery remains unverified. | P0 |
| Customer session/logout | Supabase `/auth/v1/user`, refresh-token endpoint and `/auth/v1/logout`; tokens stored in localStorage. | `GET /api/auth/me`; `POST /api/auth/logout` with cookie and `X-CSRF-Token`. | Remove browser-held bearer/refresh tokens after migration; bootstrap session from cookie. Logout requires CSRF. | P0 |
| Customer cart read/write | PostgREST `customer_cart_items` with `user_id` filters, DELETE then POST upsert, bearer JWT. | `GET /api/cart`; `PUT /api/cart/:productId` body `{quantity}`; `DELETE /api/cart/:productId`; cookie session and CSRF for mutations. | The current storefront helper calls `/rest/v1/customer_cart_items`, which is not an independent API route. Convert to per-product operations; do not accept user ID from browser. | P0 |
| Customer order history | `GET /rest/v1/orders?...&customer_id=eq.<browser user id>` with nested order items; raw array. | `GET /api/orders`; session-derived ownership and wrapped `{ok:true,data}` snapshot. | Remove browser-supplied customer ID filter and use session ownership; adapt response shape. | P1 |
| Checkout/order creation | `POST /rest/v1/rpc/create_customer_order`; legacy body `p_customer_name,p_customer_phone,p_shipping_address,p_customer_note,p_items`; response `success,order_id,order_number,total_toman`. | `POST /api/checkout`; cookie session, CSRF, UUID `Idempotency-Key`; body contact fields only; cart is read server-side. | Keep disabled pending explicit approval. Never test this route on any environment that could create a real order. Do not migrate two test orders or dependent history. Payment remains disabled. | BLOCKED |
| Admin login | Supabase password login then `GET /rest/v1/store_admins?select=user_id&user_id=eq.<id>`. | `POST /api/admin-auth/login/request`, `POST /api/admin-auth/login/verify` with email OTP + TOTP/recovery code; cookie session; `GET /api/admin-auth/me`; protected logout. Password/TOTP login also exists at `/login/password`. | Remove legacy embedded admin auth only after independent identity/MFA is initialized and tested on isolated Stage. Existing `/admin` redirects to independent editor, but the embedded `#admin` modal remains in `index.html`. | P0 |
| Admin product read/write | Supabase raw list; POST/PATCH/DELETE on `products`; old body includes `pricing_mode` and `markup_percent`. | `GET /api/products`; `POST /api/admin/products`; `PATCH /api/admin/products/:productId`; admin cookie, CSRF and step-up. API product body is validated and does not accept the legacy `markup_percent` field. | Build independent product UI/client; normalize fields; resolve price/markup contract. There is no hard-delete API route; use approved deactivate/archive behavior, not a DELETE substitute. | P0 |
| Category administration | No complete category CRUD flow identified in the embedded storefront admin. | `POST /api/admin/categories`, `PATCH /api/admin/categories/:categoryId`; cookie, CSRF and step-up. | Add a focused independent category UI only if the agreed store operations require it; constrain categories to rings, necklaces, bracelets and bangles unless owner approves otherwise. | P1 |
| Admin order list/status | Supabase list with nested `order_items`; direct PATCH `orders`. | `GET /api/admin/orders?limit=&cursor=&status=` returns `{ok:true,data:{items,next_cursor}}`; `PATCH /api/admin/orders/:orderId/status` requires cookie, CSRF and `orders.status` step-up. Independent `/admin/orders` UI exists. | Use the independent page, adapt cursor-paginated response and status labels/transitions. Do not expose customer/order data in public storefront. | P1 |
| Pricing/store admin | Legacy updates `default_markup_percent`, `store_name`, `site_content`, and `market_quotes` in a multi-request sequence. | `PATCH /api/admin/store-settings` currently accepts only `{store_name}`; market quote write actions are specific protected manual/provider-handoff endpoints. | Split the old multi-write operation into explicit transactional/protected actions. A private markup setting/API contract is missing from inspected routes. Never silently drop markup or change price math. | P0 |
| Admin quote list/write/delete | Supabase generic list/POST/PATCH/DELETE for `market_quotes`; old symbol often `gold18`. | Public single gold quote read; `POST /api/admin/market-quotes/gold-18k/manual` requires `price_toman` as decimal string, `reason`, CSRF and step-up; provider handoff route requires `reason`. | Add an admin quote read/history UI/API if required. Do not recreate generic delete or arbitrary quote writes. Confirm Talasanj/manual source and audit semantics. | P1 |
| Media upload/read/delete | Supabase Storage POST to bucket `product-images`, public object URL. | `POST /api/admin/media` multipart field `file`, cookie, CSRF and `media.upload` step-up; `GET /media/:key` is conditional on public-read configuration; admin list/read/delete under `/api/admin/media`. | Change image URL references to stable `/media/<key>` only after private storage path is verified outside web root and public read is explicitly approved. Keep public reads disabled until then. | P1 |
| Admin media UI | Legacy inline editor uploads images via Supabase Storage. | Independent `/admin/media-gallery` and media API modules exist conditionally when storage is configured. | Verify gallery upload/read/delete E2E on isolated Stage; do not infer host storage readiness from CI Sharp tests. | P1 |

## Security and operational invariants

1. **No global origin replacement.** `ZARIN_URL` is the Supabase project origin. Repointing it to the independent API would leave invalid `/auth/v1`, `/rest/v1`, and `/storage/v1` paths and would not implement cookie/CSRF/MFA behavior.
2. **No browser-supplied identity for authorization.** The legacy cart/order code sends `user_id`/ `customer_id`; the new API derives ownership from the HttpOnly session.
3. **No localStorage bearer-token migration.** New customer/admin sessions are server-managed cookies; the browser receives CSRF tokens for mutations.
4. **No order tests against a connected DB.** The legacy RPC can create orders and reserve stock. API checkout can also create orders; use mocked contract tests only until explicit isolated test approval.
5. **No payment enablement.** Neither migration nor testing may mark orders paid or activate a gateway.
6. **No hard-delete parity assumption.** API product/category operations are constrained and MFA-protected; no product DELETE route was found.
7. **No public financial markup.** The API intentionally omits markup from public settings. A private admin-only source must be designed and tested.
8. Preserve the approved storefront design and existing content; this work is integration-only.

## Recommended implementation sequence

1. **Contract foundation (next code task):** create pure, dependency-light normalizers for catalog, quote, settings and site-content responses. Add unit tests for valid, empty, stale, malformed and error responses. No network calls, database access or UI change.
2. **Read-only public integration:** switch products, categories, settings, quote and content one at a time; add browser tests and safe unavailable states. Resolve missing `pricing_mode` and private markup before switching price calculation.
3. **Admin parity:** build/finish product/category/quote admin interfaces on independent routes; wire MFA step-up and CSRF; preserve no-hard-delete semantics.
4. **Customer identity/cart/history:** replace password/JWT and PostgREST assumptions as one coherent cookie/OTP migration; test guest cart merge, session expiry, logout and ownership.
5. **Media:** verify private storage isolation, then replace Supabase Storage with multipart upload and `/media/:key` references.
6. **Checkout last:** only after explicit approval and isolated restore rehearsal. Payment stays off; do not migrate the two test orders.
7. **Cutover:** only after Stage E2E, current-HEAD CI, real Stage OTP delivery, backup/restore, hostname isolation and rollback are all verified.

## Test evidence and limitations

- Existing `catalog.test.js` covers catalog limits, active categories/products, fresh/missing/stale quote validation, public settings field omission and site-content response.
- Existing customer/auth tests include normalization and route behavior; these do not prove that the 992 KB storefront is integrated with the independent API.
- Independent admin pages use cookie credentials and CSRF; source presence does not prove Stage identity, MFA or email delivery.
- No current storefront-to-API end-to-end contract test was found in the inspected source inventory.
- This document is based on source at the recorded SHAs. Re-fetch the branch and file SHAs before implementing changes if HEAD has moved.

## Immediate next implementation

Implement and test the pure response/field normalizers first. The exact unresolved design decisions that must not be guessed are:
- canonical product price vs `pricing_mode`/live quote calculation;
- private admin markup storage/read contract;
- how the approved customer login UI transitions from password to OTP without redesigning the store;
- whether category and quote management require dedicated admin pages before handover.


## Follow-up verification — exact source call sites and critical mismatches

### Direct legacy calls in the current storefront

- `index.html:1414-1423`: separate hard-coded Supabase project origin and publishable key; `getTable()` sends direct PostgREST requests.
- `index.html:1425-1434`: direct public products query; the UI maps `pricing_mode` to `mode`.
- `index.html:1436-1446`: direct all-quotes query; selects a gold quote by several old/new symbol/title spellings.
- `index.html:1389`: settings load expects a raw PostgREST array and reads `default_markup_percent`.
- `index.html:1462-1467`: customer signup/password login via Supabase Auth.
- `index.html:1471-1474`: admin password login, `store_admins` lookup and PostgREST helper.
- `index.html:1489-1518`: cart helper sends bearer JWT and uses `/rest/v1/customer_cart_items` with browser `user_id`.
- `index.html:1546-1555`: customer order history uses `/rest/v1/orders` filtered by browser `customer_id`.
- `index.html:1566-1578`: restores and refreshes Supabase access/refresh tokens from localStorage.
- `index.html:1582-1598`: capture-phase checkout listener calls `/rest/v1/rpc/create_customer_order` and stops the local-demo handler with `stopImmediatePropagation()`.
- `index.html:1397`, `1769-1772`: product/content image upload still uses Supabase Storage.
- `index.html:1763`: site-content GET is the only call intercepted by V102.
- `index.html:1774`: embedded site-content editor still PATCHes Supabase.
- `index.html:1776-1779`: embedded quote admin still lists, writes and deletes through PostgREST.

### Pricing contract is a confirmed blocker, not just a response-shape mismatch

The storefront's `computedPrice(p)` at `index.html:1321` uses:
- fixed `p.price` when `p.mode !== 'auto'`;
- `pricing.base × p.weight × (p.karat / 18) × (1 + markup / 100)` when `p.mode === 'auto'`.

However, `GET /api/products` currently does not select `pricing_mode`, and `GET /api/store-settings` deliberately excludes `default_markup_percent`. The inspected `PATCH /api/admin/store-settings` only accepts `store_name`. A migration that merely unwraps product rows would therefore change or corrupt auto-price behavior. Before switching public prices, define a server-authoritative price contract and a protected admin-only markup workflow, then test rounding, stale/missing quotes and manual-price behavior. Never expose markup through the public settings endpoint.

### Checkout safety correction

The older audit summary described the old storefront checkout as local/demo behavior. The exact current source is more specific: a capture-phase listener at `index.html:1582-1598` calls Supabase RPC `create_customer_order`; it prevents the earlier local-demo handler from running. Therefore this branch's checkout is **not merely local demo code**. If deployed with a working legacy Supabase connection and RPC, it can create an order and reserve stock. This is a source-level risk observation, not evidence that the branch is currently deployed or that any order was created. Do not execute this handler in tests or against a connected DB.

### API routes confirmed by source

- Catalog: `GET /api/site-content`, `/api/store-settings`, `/api/categories`, `/api/products`, `/api/market-quotes/gold-18k`.
- Customer: `GET /api/cart`, `PUT/DELETE /api/cart/:productId`, `GET /api/orders`, `POST /api/checkout`.
- Customer auth: `POST /api/auth/otp/request`, `/otp/verify`; `GET /api/auth/me`; `POST /api/auth/logout`.
- Admin business: `PATCH /api/admin/site-content`; `GET /api/admin/orders`; `PATCH /api/admin/orders/:orderId/status`; product/category POST+PATCH; inventory reconciliation; specific manual/provider quote actions; store-name PATCH.
- Admin auth: password login, email OTP request/verify, session read/logout, MFA enroll and step-up.
- Media: protected multipart upload, protected admin inventory/read/delete; public `GET /media/:key` is conditional on the public-read setting.

The new API customer cart and checkout derive ownership/cart from the session cookie; they do not accept the old PostgREST query contract. Checkout additionally requires CSRF and a UUID `Idempotency-Key`. No checkout request was executed.


## Follow-up verification — SQL pricing and migration-set compatibility

The source-level review was extended to the draft SQL migrations and the guarded installer. This is still a repository audit only; no SQL was executed.

### Confirmed pricing behavior across the current source

1. Legacy storefront `computedPrice()` at `index.html:1321`:
   - manual: returns `price_toman`;
   - auto: calculates `gold quote × weight × (karat / 18) × (1 + markup / 100)` in browser JavaScript.
2. Independent product mutation SQL `migration/012_admin_product_mutations_pg13_DRAFT.sql:79-82` rejects every `pricing_mode` except `manual`. The API route accepts a `pricing_mode` field syntactically, but the DB function rejects `auto`.
3. Independent customer checkout SQL `migration/005_customer_checkout_pg13_DRAFT.sql:111-113` rejects auto-priced products with `auto_pricing_parity_unverified`. Guest checkout has the same fail-closed restriction in the installer.
4. The newer draft `migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql` implements a different, server-side formula: gold value + configurable labor (percent/per-gram/fixed) + seller profit + commission + VAT, rounded once at the final Toman. It requires `markup_percent = 0` and `vat_percent = 10`, and writes price provenance/audit. This is not equivalent to the current storefront's simple markup formula. The SQL comments say this migration is **not included in the guarded Stage installer and is not deployed**.
5. The guarded installer `migration/900_stage_install_001_021_REVIEW_ONLY.sql` contains migrations 001–021. It includes the earlier `014` quote persistence function, but not migration 023's atomic repricing extension. The earlier 014 function persists the quote but does not call `reprice_products_for_quote`.
6. Migration `024_admin_manual_quote_pg13_DRAFT.sql` adds the audited manual-quote function used by the current admin API route, but it is not part of the 001–021 installer. Do not assume that route's database function exists in an actual Stage DB without direct, authorized verification.
7. The API catalog query does not select `pricing_mode`, while the legacy UI expects it. The public settings API omits `default_markup_percent`; the current admin settings API only updates store name. There is no complete protected markup settings API in the inspected route/migration set.

**Result:** auto-price products cannot safely be managed and checked out end-to-end through the current independent API contract. Quote ingestion and product repricing also differ depending on whether migration 023 is applied. This is a release blocker, not a cosmetic mismatch.

### Category allow-list discrepancy

The user's approved storefront taxonomy is four categories only: rings, necklaces, bracelets and bangles. The draft base schema `migration/001_initial_schema_pg13_DRAFT.sql` and admin product validation `migration/012_admin_product_mutations_pg13_DRAFT.sql` allow additional categories, including gold bullion, melted gold, coins, bars, earrings, pendants, chains, anklets, sets and other jewelry. Do not expose or add those categories in the storefront. Before category/product API cutover, align the application and DB validation with the approved four-category taxonomy through a reviewed Stage-only migration; do not run it on a live database.

### Safe decision gate before coding the adapter

Do not normalize away `pricing_mode` or assign `manual` as a default. First choose and test one canonical model:
- **Server-authoritative final price:** API returns a final display price; quote ingestion atomically reprices auto products; checkout validates that the stored price is current and uses the same server-side calculation; admin can explicitly choose supported modes.
- **Manual-only launch:** explicitly migrate/mark only verified manual-priced products, reject/disable auto-priced products in the UI and checkout, and do not claim automatic live repricing until a later approved phase.

The current source is not sufficient to choose between these models without reconciling the actual legacy pricing data and the recovered source formula. Keep checkout disabled and do not alter any product price during this audit.


### Additional migration dependency check — admin quote actions

- The guarded review installer contains migrations 001–021 only.
- Current API route `POST /api/admin/market-quotes/gold-18k/manual` calls `mahgold_private.admin_set_manual_gold18_quote`, created by migration 024.
- Current API route `POST /api/admin/market-quotes/gold-18k/provider-handoff` calls `mahgold_private.admin_authorize_talasanj_gold18_handoff`, created by migration 025.
- Migrations 024 and 025 are absent from the 001–021 installer. Migration 023 is also absent and explicitly marked not deployed.
- Therefore, when a Stage database has only the reviewed 001–021 migration set, these two API actions have missing database-function dependencies. The repository alone cannot establish whether the actual cPanel Stage DB has additional approved migrations; do not assume either way without a read-only Stage schema check.
- Do not append 023–025 to the installer or execute them automatically. They require separate review, test evidence, dependency ordering and explicit Stage-only approval.


## Pricing evidence clarification — distinguish storefront preview from historical database pricing

The pricing-source documents already present in this repository contain more evidence than the first pass of this matrix described. Use `migration/PRICING_SOURCE_RECOVERY_AND_PARITY_AUDIT_DRAFT.md` and `migration/PRICING_STAGE22_PARITY_DECISION_DRAFT.md` as the detailed evidence references.

- The simple formula in `index.html:1321` is the **current browser-side display helper** for auto-mode products. It is not proof of the authoritative historical database calculation.
- Historical SQL for the prior Supabase application was recovered in branch `mahgold-independent-react`, and the function bodies/column metadata were also extracted from an existing encrypted backup restored only inside disposable PostgreSQL 13 CI. The recovered database formula is the richer gold-base + labor + seller-profit + commission + VAT calculation described in the pricing-source audit.
- The API already contains `migration/api-v2/pricing.js` and tests for that recovered formula. The PostgreSQL 13 typmod-aware arithmetic harness passed four representative vectors, and a separate synthetic PostgreSQL trigger-runtime test passed. These are meaningful evidence; they do **not** certify full trigger/transaction parity.
- The recovered backup snapshot's trigger event declarations differ from the historical committed migration: the backup quote trigger fires on `price_toman, observed_at, is_live` (not `source`), and its product trigger fires on all updates. The source audit records this as a material discrepancy. The independent implementation must not copy either trigger wiring blindly.
- `pricing.js` remains a pure calculator; the current `app.js` and business routes do not wire it into a complete product-save/quote-ingestion/checkout transaction. The new SQL 023 is an attempted atomic repricing implementation but is excluded from installer 900 and explicitly marked not deployed.
- Historical admin UI used `store_settings.default_markup_percent` as a default for a product's `seller_profit_percent` when no product-level value was set. It was not a separate markup multiplier in the recovered SQL formula. The current storefront helper's use of the setting as a simple multiplier is therefore another reason not to treat browser display arithmetic as the authoritative price.
- The current product editor sends neither the full labor/profit/commission configuration nor a valid auto-pricing contract. API product writes intentionally reject auto mode, and checkout remains fail-closed for auto products.

**Corrected interpretation:** the historical calculation formula is substantially recovered and has partial arithmetic evidence. The release blocker is the missing/uncertified end-to-end integration: source trigger semantics, API transactional repricing, product admin configuration, current quote migration dependencies, catalog price contract and checkout parity. Do not restart formula discovery or duplicate existing pricing tests; build on the evidence above and preserve the fail-closed behavior until the missing transaction/trigger cases are covered.

No pricing function, trigger, SQL migration or route was executed or changed during this audit.


## 2026-12-08 — Pricing contract decision follow-up

The source-level pricing contract decision is now consolidated in `docs/PRICING_CONTRACT_DECISION_2026-12-08.md` (design only; commit `031e58e28a9f22df8c58ed123495988b7967d6d7`). It supersedes any earlier suggestion to begin with generic response normalizers before resolving pricing semantics.

Implementation must first freeze the canonical public price/provenance projection and private MFA-protected financial configuration contract, preserve the unresolved `default_markup_percent` to `seller_profit_percent` mapping, and add synthetic PostgreSQL 13 atomic repricing/rollback/concurrency tests. Automatic pricing and checkout remain fail-closed. No migration or database operation is authorized by this decision.
