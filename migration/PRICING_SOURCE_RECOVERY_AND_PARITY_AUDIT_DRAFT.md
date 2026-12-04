# Pricing source recovery and parity audit — 2026-12-04

**Status: HISTORICAL SQL RECOVERED / PARITY NOT CERTIFIED / REVIEW ONLY.**

No pricing implementation, tests, SQL migrations, API routes, databases, secrets, hosting, DNS, Cloudflare, deployment, `main`, or published storefront were changed in this audit.

## 1. Recovered historical SQL source

The historical source was found in the repository branch `mahgold-independent-react`:

- `supabase/migrations/20261120140000_support_manual_quote_auto_price_refresh.sql`
  - `public.mahgold_set_calculated_product_price()`
  - `public.mahgold_refresh_auto_product_prices()`
- `supabase/migrations/20261122090000_connect_automatic_product_pricing_triggers.sql`
  - `mahgold_calculate_product_price` BEFORE trigger on `public.products`
  - `mahgold_refresh_product_prices_after_quote` AFTER trigger on `public.market_quotes`

Source links:
- https://github.com/mohammadgh65-arch/Mahgold/blob/mahgold-independent-react/supabase/migrations/20261120140000_support_manual_gold_quote_auto_price_refresh.sql
- https://github.com/mohammadgh65-arch/Mahgold/blob/mahgold-independent-react/supabase/migrations/20261122090000_connect_automatic_product_pricing_triggers.sql
- https://github.com/mohammadgh65-arch/Mahgold/commit/c426d3a6ac3d60a324b03e92c720cbe5bde7f788

Provenance:
- The pricing function migration was introduced in signed commit `c426d3a6` on 2026-11-20, merged as PR #4, titled "Complete manual gold quote pricing refresh path".
- PR #4's description states that the database migration was applied to the connected Supabase project and `mahgold-sync-market-quote` Edge Function version 12 was deployed.
- The trigger-connection migration was subsequently committed as `228b3287` on 2026-11-22.
- This is strong historical repository evidence of the SQL used in the previous application. It is not a fresh `pg_get_functiondef` export from the current live database and does not prove that no later database-only edits occurred.

## 2. Exact historical calculation behavior

For a product whose `pricing_mode = 'auto'`, the product BEFORE trigger:

1. Returns unchanged when pricing mode is not auto.
2. Allows only these exact category strings:
   - `طلای زینتی`, `انگشتر`, `گردنبند`, `دستبند`, `النگو`, `گوشواره`,
   - `آویز و پلاک`, `زنجیر`, `پابند`, `سرویس طلا`, `سایر زیورآلات`.
3. Requires positive weight, karat greater than zero and at most 24, and nonnegative labor, seller-profit and commission inputs.
4. Reads the latest `gold_18k` quote ordered by `observed_at DESC, id DESC`.
5. Requires a positive quote, `observed_at` no older than five minutes and no more than one minute in the future, and:
   - manual source + `is_live = false`, or
   - non-manual source + `is_live = true`.
6. Calculates:
   - base = weight × quote × (karat / 18.0)
   - labor = weight × labor_value for `per_gram`; labor_value for `fixed`; otherwise base × labor_value / 100.0
   - profit = (base + labor) × seller_profit_percent / 100.0
   - commission = (base + labor + profit) × commission_percent / 100.0
   - tax = (labor + profit + commission) × 10.0 / 100.0
   - price = PostgreSQL `round(base + labor + profit + commission + tax)::bigint`
7. Sets `new.vat_percent = 10` and `new.updated_at = now()`.

The quote AFTER trigger returns without repricing unless the new row is for `gold_18k`, has a fresh observation, and has consistent source/live flags. It then recalculates all matching auto-priced products in the same statement/transaction and updates `price_toman` and `updated_at` only when the calculated price differs.

## 3. Exact trigger event mapping

Product trigger:
- BEFORE INSERT, or UPDATE OF:
  `pricing_mode, category, weight_grams, karat, labor_mode, labor_value, seller_profit_percent, commission_percent`.
- Executes `mahgold_set_calculated_product_price()`.

Market quote trigger:
- AFTER INSERT, or UPDATE OF:
  `symbol, price_toman, source, is_live, observed_at`.
- Executes `mahgold_refresh_auto_product_prices()`.

Notably, the historical product trigger event list does not include `price_toman`, `markup_percent`, `vat_percent`, or `is_active`. The quote trigger does not include `provider_updated_at`.

## 4. Comparison with active migration calculator

Current file: `migration/api-v2/pricing.js`.

### Formula agreement

The active calculator matches the recovered SQL's core formula order and percentage bases:
- base value and karat conversion;
- percent/per-gram/fixed labor;
- profit on base + labor;
- commission on base + labor + profit;
- 10% VAT on labor + profit + commission, excluding base gold;
- final whole-Toman rounding.

### Concrete differences to resolve before parity

1. **Category mismatch — confirmed.**
   - Historical SQL does NOT include `نیم ست`.
   - Active `JEWELRY_CATEGORIES` DOES include `نیم ست`.
   - Do not enable automatic pricing for this category until the source category policy is explicitly reconciled.

2. **Markup and VAT guard mismatch — confirmed.**
   - Historical SQL does not use `products.markup_percent` in the formula.
   - Historical product trigger sets `new.vat_percent := 10` during auto calculation.
   - Active JavaScript rejects nonzero `markup_percent` and any `vat_percent` other than 10 with `unreconciled_pricing_configuration`.
   - The historical Admin UI uses `store_settings.default_markup_percent` as a default value for `seller_profit_percent` when a product-level value is absent. This is a UI payload default, not a separate markup term in the SQL formula.
   - Preserve the active fail-closed behavior until a deliberate parity decision is documented; do not silently remove these guards.

3. **Quote validation differs slightly.**
   - Product BEFORE trigger requires quote price > 0.
   - Quote AFTER trigger itself does not test `new.price_toman > 0`; it checks symbol, observation freshness and source/live flags. The historical table constraint permits a nonnegative quote.
   - Active JavaScript requires positive price in its shared `validateGoldQuote()`, making the quote-refresh path stricter than the historical AFTER trigger for a zero quote. This is safer, but not exact parity.

4. **Source string normalization differs.**
   - Historical SQL compares source values exactly (`source = 'manual'` or `source <> 'manual'`).
   - Active JavaScript trims and lowercases the source before comparison.
   - Determine whether source values are constrained/normalized in the actual source schema before deciding whether this is harmless or a real accepted-input difference.

5. **NUMERIC evaluation/rounding remains unresolved.**
   - Historical SQL uses PostgreSQL native `numeric` variables and expressions with constants `18.0`, `100.0`, and `10.0`, then calls PostgreSQL `round(numeric)` once for the final product price.
   - Active `Decimal` uses a fixed 20-decimal scale and quantizes each multiplication/division operation to that scale.
   - Target schema typmods in `001_initial_schema_pg13_DRAFT.sql` are not proof of the historical source column typmods.
   - Existing PG13/Node vectors are authored from the formula summary, not generated from the historical source function. They do not prove all intermediate scale semantics.

6. **Trigger side-effect/coverage differences.**
   - Historical SQL recalculates inactive products too; neither function filters on `is_active`.
   - The quote trigger updates all products matching its exact category allow-list and `pricing_mode='auto'`.
   - Product trigger does not fire for a direct update of `price_toman` alone, nor for an update of `markup_percent` or `vat_percent` alone.
   - The new migration branch intentionally has no product-price write path or quote repricing trigger yet. Do not copy the historical triggers into the independent backend without designing its transaction, authorization, lock ordering and rollback behavior.

7. **Labor-mode handling.**
   - SQL uses explicit branches for `per_gram` and `fixed`, and treats every other value as percentage mode.
   - The source table's check constraint allows only `percent`, `per_gram`, and `fixed`; active JavaScript explicitly validates this allow-list. The JavaScript validation is stricter if invalid data somehow bypasses the database constraint.

## 5. What is now proven and what is not

Proven from historical committed SQL:
- Both function bodies are recovered.
- Trigger names, timing, event columns and function mappings are recovered.
- Formula order, percentage bases, source freshness conditions, exact historical category allow-list and price update side effects are recoverable from the SQL text.

Still not proven:
- That the current live database has exactly these definitions today (no live query was made).
- Exact historical source column typmods and constraints for every numeric operand.
- Source-generated golden outputs for fractional/intermediate and positive/negative half-unit boundaries.
- Whether any database-only hotfix occurred after the historical migration.
- Full independent-backend parity and transaction semantics.

## 6. Required next actions (review-only)

1. Preserve the recovered SQL text as read-only source evidence; do not execute it.
2. Obtain historical source column definitions from an existing offline schema export or approved isolated source export. Do not query Production.
3. Build a side-by-side expression/cast audit for PostgreSQL 13.23 and the active BigInt decimal helper.
4. Generate regression vectors from the exact recovered SQL in a disposable CI PostgreSQL 13.23 database only; include category eligibility, manual/provider quote freshness, markup/VAT behavior, and half-unit boundaries.
5. Update `pricing.js` only after the parity decision is explicit and tests demonstrate source-equivalent results.
6. Only then design a separately authorized quote synchronization/repricing transaction. Keep `auto_pricing_parity_unverified` in place until that gate passes.

No SQL was executed. No customer/order rows were queried, printed, changed, or imported. No production or staging database was accessed. No host, DNS, Cloudflare, secrets, deployment, `main`, or published storefront was changed.


## 7. Offline schema-artifact search result

A Library search for the original `products` and `market_quotes` column definitions found `zarin_stage2_supabase_schema.sql`, but it is an earlier Stage 2 scaffold, not the historical Mahgold source schema:

- It has the legacy `زرین` store default.
- Its product category allow-list contains only the initial four categories.
- Its `products` definition does not contain the later pricing fields `labor_mode`, `labor_value`, `seller_profit_percent`, `commission_percent`, and `vat_percent`.
- Its `market_quotes` definition has `price_toman numeric(18,2)`, but that single type declaration cannot establish the complete historical pricing expression's operand typmods.

Therefore this file must not be used to claim source-schema parity. The active branch's `001_initial_schema_pg13_DRAFT.sql` is likewise the new target design, not historical source DDL. The exact source typmods remain unavailable in the accessible offline artifacts.

The next safe evidence target is a pre-existing, owner-approved non-production schema-only export from the historical Supabase source (no customer/order rows). If such an artifact is not already available, pause here rather than querying Production or assuming target typmods equal source typmods.


## 8. Isolated PostgreSQL 13 arithmetic parity run — 2026-12-04

A separate, narrowly scoped workflow was added so the pricing arithmetic check does not invoke the full migration test suite:

- Test: `.github/pricing-source-parity/pricing-source-parity.test.js`
- Workflow: `.github/workflows/pricing-source-parity.yml`
- PostgreSQL service: `postgres:13.23`
- Node: `22.23.0`
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47325593860
- Result: **success — 4 tests passed, 0 failed.**

The harness compares the active `calculateAutoPrice()` result with PostgreSQL 13.23 evaluating the historical source SQL arithmetic expressions, including the exact numeric constants (`18.0`, `100.0`, `10.0`, and `0.10`). It compares unrounded gold, labor, seller-profit, commission and VAT components, and the final rounded price. It also checks that the two historical trigger paths' VAT expressions produce numerically equivalent results.

Vectors passed:
1. Fractional karat + percentage labor.
2. Minimum weight + per-gram labor.
3. Fixed labor + high karat.
4. Positive half-Toman boundary.

**Interpretation:** this is positive evidence that the current JavaScript arithmetic agrees with the recovered PostgreSQL 13 expressions for these four test vectors when the operands are unconstrained `NUMERIC` values. It is not complete source parity: the exact source table typmods remain unknown, trigger behavior/eligibility was not executed in this harness, and four vectors do not exhaust the input space.

The first run exposed a test-harness fixture defect: the JS quote value was not using each vector's rate. The fixture was corrected to pass the same rate to both sides, then the targeted workflow passed. No pricing implementation was changed.

## 9. Next gate

Do not change `pricing.js` yet. The next step is to obtain source numeric precision/scale for the actual historical `products` and `market_quotes` columns from an already-existing offline schema export or separately approved isolated non-production export. Then extend the parity harness with those exact typmods and trigger-event/eligibility cases. If that source metadata cannot be obtained without querying Production, stop and retain the current fail-closed gate.


## 10. Source schema metadata extracted from an existing encrypted backup — 2026-12-04

A schema-only query was added to the existing isolated-backup restore workflow. It selected the latest successful encrypted backup artifact, decrypted it only inside the disposable PostgreSQL 13.23 CI job, restored it, queried catalog metadata only, and removed the plaintext dump. No source database connection was made during this inspection; no application table rows were selected or printed.

Workflow run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47326140060

The restored backup reports these exact column types:

| Table.column | Restored source type | Precision | Scale |
|---|---:|---:|---:|
| products.weight_grams | NUMERIC(12,3) | 12 | 3 |
| products.karat | NUMERIC(5,2) | 5 | 2 |
| products.price_toman | BIGINT | 64 | 0 |
| products.markup_percent | NUMERIC(7,3) | 7 | 3 |
| products.labor_value | NUMERIC(14,4) | 14 | 4 |
| products.seller_profit_percent | NUMERIC(8,4) | 8 | 4 |
| products.commission_percent | NUMERIC(8,4) | 8 | 4 |
| products.vat_percent | NUMERIC(8,4) | 8 | 4 |
| market_quotes.price_toman | NUMERIC(18,2) | 18 | 2 |

This confirms that the numeric typmods in target draft 001 match the restored backup for the listed columns. It does **not** by itself prove parity of intermediate PL/pgSQL variable types, assignment coercions, or current live database state at the time of this report.

### Trigger definitions in the restored backup

The restored backup's catalog reports:

- `trg_mahgold_refresh_auto_product_prices`: AFTER INSERT OR UPDATE OF `price_toman, observed_at, is_live` on `market_quotes`.
- `trg_mahgold_product_price`: BEFORE INSERT OR UPDATE (all updates) on `products`.
- `products_set_updated_at`: BEFORE UPDATE on `products`.
- `trg_product_pricing_mfa`: BEFORE INSERT OR UPDATE on `products`.

This differs from the event-column list in the recovered 2026-11-22 historical migration, which connected the product pricing trigger only to INSERT or UPDATE OF selected pricing configuration columns and included `source` among quote trigger update columns. This is a material snapshot difference and must not be normalized away or guessed. The restored backup represents the database state captured by the selected backup, not a live query performed today.

The existing encrypted-backup workflow's restore/catalog verification completed successfully, and the added metadata extraction step completed successfully. No application rows were queried, displayed, or changed.


## 11. Pricing function bodies extracted from the same isolated backup — 2026-12-04

The isolated restore workflow was extended to print only the definitions of three pricing-related functions. The second restore/extraction run completed successfully:

https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47326331032

The backup's `mahgold_set_calculated_product_price()` confirms:

- All intermediate variables `v_rate`, `v_base`, `v_labor`, `v_profit`, `v_commission`, and `v_tax` are declared as unconstrained PostgreSQL `numeric`.
- Product operands are read from their stored column types; the gold rate is selected from `market_quotes.price_toman`.
- The same formula order and final `round(...)::bigint` behavior are present.
- The function assigns `new.vat_percent := 10`.
- The function's category allow-list does not include `نیم ست`.
- It requires positive quote rate, freshness within 5 minutes (1-minute future tolerance), and consistent manual/provider source and `is_live` flags.

The backup's `mahgold_refresh_auto_product_prices()` confirms the quote-driven path uses the same source column types and unconstrained intermediate NUMERIC expression results. Its VAT expression is written as `(...)*0.10`; the product BEFORE trigger uses `(...)*10.0/100.0`. These are mathematically equivalent in PostgreSQL numeric arithmetic for the tested vectors.

The extracted `enforce_product_pricing_mfa()` function also confirms that pricing-sensitive product writes are guarded by the source's AAL2 check for authenticated users. This is source security behavior, not permission to bypass the independent API's own authorization.

### Parity harness update

The targeted PostgreSQL 13.23 parity harness now casts its operands to the restored source typmods before evaluating the historical expressions:

- weight `NUMERIC(12,3)`
- quote rate `NUMERIC(18,2)`
- karat `NUMERIC(5,2)`
- labor value `NUMERIC(14,4)`
- seller profit and commission `NUMERIC(8,4)`

The JavaScript vectors already use values representable at those scales. This change tests the source column assignment types while retaining the source function's unconstrained intermediate NUMERIC behavior. It does not change `pricing.js`.

**Important remaining distinction:** the restored backup is an existing snapshot selected by the backup workflow. It is not a live database query. The recovered migration SQL and this backup snapshot differ in trigger event coverage; the backup snapshot's definitions are recorded above and must be treated as the more recent available evidence, without assuming the current live database has not changed since that backup.


## 12. Typmod-aware PostgreSQL 13 parity result — 2026-12-04

The targeted parity harness was updated to cast each operand to the exact numeric typmod extracted from the encrypted backup catalog. The run completed successfully:

- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47326551510
- PostgreSQL: 13.23
- Result: **4 passed, 0 failed**
- The tests compare the JavaScript helper with PostgreSQL expressions after source-equivalent column casts, including all intermediate monetary components and the final rounded BIGINT price.

This closes the earlier gap around the listed source column typmods for the four covered vectors. The intermediate variables in the extracted PL/pgSQL product trigger are unconstrained `numeric`, and the harness retains unconstrained expression/intermediate results after the operand casts.

This still does not establish full source parity. Remaining untested differences include the exact full trigger invocation/event behavior, all category/quote eligibility branches, invalid-data behavior, and broader rounding/input boundaries. In particular, the backup snapshot's trigger event declarations differ from the historical migration event declarations. Do not copy trigger wiring or remove the independent API's fail-closed gate based only on the arithmetic result.


## 13. Source constraints/defaults and exact quote-source semantics — 2026-12-04

The encrypted-backup restore workflow was extended to extract CHECK/PK/FK/UNIQUE constraints and relevant column defaults. The extraction completed successfully in:

https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47326994544

Relevant source constraints:

- `market_quotes.price_toman >= 0` (zero is schema-valid).
- `products.category` permits `نیم ست` at the table level, but both recovered pricing functions' auto-pricing allow-lists exclude it. The API calculator's allow-list has now been aligned with the function allow-list; a regression test covers rejection of `نیم ست`.
- `products.labor_mode` is constrained to `percent`, `per_gram`, or `fixed`.
- `products.pricing_mode` is constrained to `manual` or `auto`.
- `products.karat` is constrained to greater than zero and at most 24.
- `products.weight_grams` and `products.markup_percent` are constrained nonnegative.
- No CHECK constraint was found for `market_quotes.source`; the column is NOT NULL. The SQL functions compare source values exactly, without trimming or lowercasing.

The API's prior `trim().toLowerCase()` source normalization therefore differed from the recovered SQL for values such as `' MANUAL '` and `'MANUAL'`. The JavaScript validation now uses the same exact equality test (`source === 'manual'`) as the source functions. Regression tests cover padded and uppercase values.

The zero quote distinction remains intentional and unresolved as a parity-vs-safety decision: the source product BEFORE trigger rejects a non-positive selected quote, while the quote AFTER trigger does not check the new price before its set-based recalculation. The market quote table allows zero. The independent API's shared quote validator rejects zero for both paths, which is stricter than the quote-trigger path. Do not relax this guard until the independent backend's quote ingestion and repricing failure/rollback contract is designed.

No production or staging database was queried; the metadata came from an existing encrypted backup restored into disposable PostgreSQL 13.23 CI. No application rows were selected or printed.


## 14. Runtime behavior of the restored-backup pricing triggers — 2026-12-04

The two pricing trigger function bodies were extracted from the encrypted backup restore and executed in a **separate, newly created, empty PostgreSQL 13.23 database**. The fixture recreated the backup snapshot's trigger event declarations:

- Product: BEFORE INSERT OR UPDATE (all updates).
- Market quote: AFTER INSERT OR UPDATE OF `price_toman, observed_at, is_live` (not `source`).

No application rows were copied from the restored backup into the fixture database. The test inserted only one synthetic quote and one synthetic product.

Workflow run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47328632560

Result: **success** — the runtime trigger behavior checks passed.

Verified behaviors:

1. Updating `market_quotes.price_toman` invokes quote-driven repricing and increases the synthetic product's calculated price.
2. Updating only `market_quotes.source` from one provider name to another does not invoke quote repricing in the backup snapshot, because `source` is absent from that trigger's UPDATE OF list. An audit trigger in the disposable fixture proved no product UPDATE occurred.
3. Updating a non-pricing `products.description` column invokes the backup snapshot's broad product BEFORE UPDATE trigger and recalculates a deliberately stale synthetic price.
4. Inserting a zero-valued quote passes the market quote table's nonnegative CHECK constraint, but quote-driven repricing attempts to set the product price to zero. The product BEFORE trigger then rejects the latest non-positive quote. The quote INSERT and its downstream product update roll back atomically; the existing quote count and product price remain unchanged.

Interpretation and limits:

- This confirms the behavior of the **restored backup snapshot's function bodies and reproduced trigger event declarations**, not the current live database and not the earlier 2026-11-22 migration's narrower event declarations.
- The source-only UPDATE omission is a concrete stale-repricing risk if the quote source classification changes without also changing `is_live` or another listed column. The API's current exact source validation remains stricter for direct calculation and does not silently repair this database trigger event coverage.
- The zero quote result is important: although the quote table permits zero, the presence of an auto-priced product causes the quote INSERT to fail through the downstream product trigger. This is a transactional side effect, not evidence that the quote table itself forbids zero.
- No production/staging database was queried or changed; no live application rows were selected, printed, or copied. The test ran solely against a clean synthetic database.

Do not change trigger wiring or relax quote validation until the intended source-change semantics and quote-ingestion transaction contract are explicitly decided.
