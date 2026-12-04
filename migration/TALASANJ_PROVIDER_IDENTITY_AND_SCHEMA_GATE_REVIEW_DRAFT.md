# Talasanj provider identity and quote-schema gate review

**Status: EVIDENCE REVIEW / DESIGN RECOMMENDATION ONLY. NOT APPROVED FOR LIVE INGESTION.**

Branch reviewed: `mahgold-independent-backend-migration`  
Reviewed head: `abc75c1f13b92beeed182e0302381105d6b27abe`

This review is based only on repository source and draft SQL. No provider credential, environment value, live/staging database, host, DNS, Cloudflare configuration, production data, or storefront was accessed or changed.

## 1. Provider payload identity: finding

Current implementation: `migration/api-v2/talasanj.js`.

The parser consumes:
- `payload.unit` (must be `toman`);
- `payload.prices.gram18.price` (positive safe integer);
- `payload.updated_at` (parsed as the observation timestamp).

It does not read or validate a provider event ID, event sequence, revision number, ETag, or other immutable event identity. The normalized quote sets both `observed_at` and `provider_updated_at` from the same `updated_at` value.

**Conclusion:** the currently implemented Talasanj contract does not expose a stable event identity or monotonic sequence to this client. This conclusion is limited to the payload fields consumed by the repository implementation; it is not a claim about undocumented fields the provider might support.

## 2. Recommended deduplication contract when no provider event ID exists

Do not invent an event ID. Until Talasanj documents and exposes one, use a clearly named *observation fingerprint*, not a provider event identity:

`SHA-256(provider_namespace || NUL || symbol || NUL || canonical_UTC_timestamp || NUL || canonical_price_toman)`

Canonicalization requirements:
- provider namespace is the fixed literal `talasanj`;
- symbol is the fixed literal `gold_18k`;
- timestamp is parsed and serialized once as UTC ISO-8601 with millisecond precision;
- price is a positive base-10 integer string (matching the current parser);
- no locale formatting, floating-point conversion, or trimming of arbitrary provider fields.

Semantics:
1. Same fingerprint: duplicate observation; return the original logical outcome and do not append another history row or repeat price-change effects.
2. Same provider/symbol/timestamp but different price: conflicting observation; reject and raise an operational alert. Do not resolve by arrival order.
3. Older timestamp than the current accepted provider observation: reject as out of order.
4. Newer timestamp: eligible for acceptance after freshness and source checks.
5. Equal timestamp and equal price: duplicate, not a new update.
6. Provider ingestion must not replace an active manual quote. Manual-to-provider handoff remains a separate authorized operation.

**Known limitation:** two distinct provider events with the same provider, symbol, timestamp, and price are indistinguishable without a provider-issued event ID. This is acceptable only as observation-level deduplication for the single current `gold_18k` feed, not as proof of provider event identity or a general event ledger. If Talasanj later provides a documented immutable ID/sequence, prefer that and version the fingerprint scheme.

## 3. Target schema review

Reviewed:
- `migration/001_initial_schema_pg13_DRAFT.sql`
- `migration/014_talasanj_quote_persistence_pg13_DRAFT.sql`
- `migration/source-schema-inventory.md`
- `migration/target-schema-plan.md`

Observed draft capabilities:
- `public.market_quotes` is intended to have one current row per symbol (unique symbol), with `observed_at`, `source`, `is_live`, and `provider_updated_at`.
- Migration 014 adds private append-only `mahgold_private.market_quote_history` with quote ID, symbol, price, source, observation timestamp, provider timestamp, and received timestamp.
- The history table has no provider event ID, observation fingerprint, unique deduplication constraint, or explicit conflict classification.
- The ingestion function uses `ON CONFLICT(symbol)` and accepts equal observation timestamps (`>=`). Thus an equal-timestamp/different-price observation can replace the current quote and append history; this does not meet the recommended conflict policy.
- Migration 014 explicitly says no product repricing is performed. It is not the complete quote-plus-product atomic transaction described in the transaction contract.
- The schema draft does not yet provide a complete accepted-quote evaluation/audit record with batch outcome and calculator/provenance linkage.

**Required schema design before implementation:**
- Add a non-null observation fingerprint to the history/event record and a unique constraint scoped to provider and symbol (or make the fingerprint globally unique if the provider namespace is cryptographically included).
- Enforce duplicate detection and same-timestamp conflict handling inside the same transaction, under a serialization lock for provider + symbol.
- Make the current-quote upsert reject equal-timestamp conflicting prices; equal timestamp + equal price must be an idempotent no-op.
- Add an accepted-ingestion/batch audit record with outcome and affected-product count, without raw secrets or unnecessary provider payload.
- Add per-product price-change provenance only when the integer price actually changes.
- Keep the quote row, history/event record, product price changes, and required audit records in one all-or-nothing transaction when the approved repricing path is implemented.

These are schema design requirements, not changes made to migration 014 or any database.

## 4. Manual quote MFA gate

The inspected Talasanj sync route is a machine-to-machine route protected by a dedicated bearer sync secret. It does not expose a manual quote operation. The inspected MFA module provides TOTP primitives, but the reviewed material does not establish a complete manual quote authorization/session/step-up route contract.

**Decision:** do not implement or expose manual quote writes as part of the Talasanj path. Keep manual-to-provider handoff and manual quote replacement disabled until the independent admin session, fresh MFA step-up, actor authorization, audit, and transaction contract are reviewed together. No MFA bypass or assumption is authorized.

## 5. Existing tests and precise gaps

Current Node tests cover:
- payload shape, unit, positive safe integer price, timestamp parsing and freshness;
- provider authentication failure, timeout, network failure, invalid JSON;
- sync route secret/body validation and generic error responses.

Current PostgreSQL 13 persistence test covers:
- current-row upsert and append-only history for increasing timestamps;
- stale and out-of-order rejection;
- price precision validation;
- runtime-role denial of direct quote/history access.

It does **not** yet prove:
- same observation replay creates no second history record;
- equal timestamp + same price is a no-op;
- equal timestamp + different price is rejected;
- concurrent duplicate deliveries converge to one logical event;
- concurrent older/newer deliveries cannot regress current state;
- rollback of quote/history/provider-status changes when any downstream write fails;
- atomic quote + all-product repricing and audit behavior (because migration 014 does not implement product repricing);
- manual quote MFA behavior (no manual route exists).

## 6. Required next test additions (isolated PostgreSQL 13.23 only)

Add synthetic tests for:
1. first observation accepted once;
2. exact replay returns the original logical result and leaves history count unchanged;
3. equal timestamp/equal price is an idempotent no-op;
4. equal timestamp/different price is rejected with no state/history mutation;
5. older timestamp is rejected;
6. two concurrent exact replays produce one history/event row;
7. concurrent older/newer observations leave the newer observation authoritative;
8. injected history/audit failure rolls back current quote and all related writes;
9. fingerprint canonicalization is stable across equivalent UTC timestamp representations;
10. distinct observations with different timestamps or prices produce different fingerprints.

All fixtures must be synthetic. Never copy real product, customer, or order rows.

## 7. Gate disposition

| Gate | Finding | Disposition |
|---|---|---|
| Provider immutable event ID/sequence | Not consumed or validated by current client | Closed as **not available in current implemented contract**; observation fingerprint proposed with explicit limitation |
| Quote/event schema support | Current history schema has no dedup key or conflict classification | **Open**; schema revision and tests required |
| Manual quote MFA | No manual quote route/complete session contract established | **Closed by exclusion**; manual writes remain unsupported |
| Expanded PG13 acceptance tests | Replay, equal-time conflict, concurrency, and rollback coverage absent | **Open** |
| Pricing parity fail-closed gate | Existing parity suite is useful but not full acceptance coverage | **Open**; keep `auto_pricing_parity_unverified` fail-closed |

## 8. Safety boundary

This review adds no quote endpoint, worker, trigger, migration execution, provider credential, or database mutation. It does not enable quote writes or product repricing. Production, Stage, Supabase, cPanel, Cloudflare, `main`, and the published storefront remain untouched.


## 9. Stage 43B draft implementation and CI evidence

Added draft migration: `migration/022_talasanj_observation_dedup_pg13_DRAFT.sql`.

Implemented in the draft:
- SHA-256 observation fingerprint computed inside PostgreSQL 13 core (no pgcrypto dependency).
- Canonical identity is provider namespace + symbol + observation time normalized to epoch milliseconds + price normalized to two decimal places.
- A unique index prevents duplicate history rows for the same provider/symbol/fingerprint.
- A provider+symbol transaction advisory lock serializes concurrent deliveries.
- Exact replay returns the original history identity and does not append another history row.
- Equal timestamp + equal price is a no-op, including when provider_updated_at differs.
- Equal timestamp + different price is rejected as a conflict.
- Older observations are rejected.
- Provider ingestion refuses to perform a source handoff or overwrite a non-Talasanj current quote.
- The migration is re-runnable in the isolated migration workflow; it does not delete duplicate historical rows. If pre-existing duplicate fingerprints are present, unique-index creation fails closed.

Updated integration test: `migration/tests/pg13-talasanj-quote-persistence.test.js`.
It now exercises exact replay, equal-time same-price no-op, equal-time conflicting-price rejection, stale/out-of-order rejection, and two concurrent identical deliveries. The test verifies one history row for concurrent duplicate delivery and verifies direct runtime-role DML/SELECT remains denied.

CI evidence:
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47331773513
- PostgreSQL 13.23 draft migration application: passed.
- Re-runnable migration block: passed.
- Stage 43B integration test: passed.
- Non-superuser migration/ownership and least-privilege job: passed.
- The workflow completed with overall conclusion **success** on the implementation/test commit `6fda25df58f15e7abde359e44dbd8865de2c0ba0`.

### Remaining limitations after Stage 43B

- Fingerprint is an observation-level dedup key, not a provider-issued event ID. Distinct upstream events with identical provider/symbol/timestamp/price remain indistinguishable.
- Equal-time conflict is detected against the current quote row; an older, previously unseen observation is rejected by monotonic timestamp comparison.
- Product repricing, product-level provenance, complete quote+product+audit all-or-nothing transaction, failure injection, and manual MFA quote management remain unimplemented and fail-closed.
- The current ingestion SQL remains a draft and is not wired to the Talasanj HTTP client or a worker.
- No live or staging database was accessed or changed.

## 10. Stage 43C atomic quote and product repricing draft

Added draft migration: `migration/023_atomic_talasanj_product_repricing_pg13_DRAFT.sql`.

The migration replaces the Stage 43B ingestion function with a single transaction path covering:
- quote validation, provider/symbol advisory serialization, current quote mutation and append-only observation history;
- deterministic UUID-ordered row locking of every auto-priced product in the recovered jewelry category allow-list, including inactive products;
- source-formula recalculation using PostgreSQL native `NUMERIC` intermediates and one final `round(... )::bigint`;
- per-product provenance for actual price changes only, including prior/new Toman price and a structured calculation breakdown;
- one accepted-evaluation batch audit with eligible and changed product counts;
- provider connection status update.

Fail-closed behavior:
- auto-priced jewelry products with invalid inputs, nonzero `markup_percent`, or VAT other than 10 are rejected; the entire quote/history/product/audit transaction rolls back;
- unsupported categories and manually priced products are not repriced;
- inactive products in the eligible category list are repriced;
- products whose computed integer price is unchanged are not updated, so their `updated_at` is not touched and no product-change provenance row is written;
- exact observation replay returns the original history identity and does not repeat pricing or audit effects;
- source handoff from a non-Talasanj quote remains rejected.

Added synthetic PostgreSQL 13 integration test: `migration/tests/pg13-atomic-talasanj-repricing.test.js`.
It verifies eligible active and inactive products are recalculated, manual and unsupported-category products are untouched, per-product provenance is written, unchanged prices do not update product rows, exact replay is idempotent, invalid product configuration rolls back, injected batch-audit failure rolls back, and an injected failure on a later UUID-ordered product rolls back earlier product changes plus quote/history.

Workflow coverage:
- migration 023 is applied and tested in the disposable PostgreSQL 13 job;
- migrations 001–023 apply successfully under the non-superuser migration login with the Stage owner role assumed;
- the guarded Stage installer remains intentionally limited to migrations 001–021. Migration 022/023 are not added to that installer and are not deployed.

CI evidence:
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47334623271
- Run number: 619
- `pg13-and-node-tests`: **success**
- `pg13-non-superuser-migration`: **success**
- Stage 43C migration application and atomic repricing/rollback regression: **success**

### Remaining Stage 43C gates

- This proves the SQL draft in isolated PostgreSQL 13 only; it does not prove behavior on the current Stage or Production database.
- Migration 023 is not in the guarded installer, is not deployed, and the Talasanj HTTP client/worker is not wired to this function.
- No manual quote operation or MFA bypass was added; manual/provider handoff remains excluded.
- The fingerprint remains observation-level deduplication, not provider-issued event identity.
- Dedicated concurrent *different-observation* ingestion and simultaneous multi-product repricing/deadlock tests remain outstanding; the existing Stage 43B concurrent identical-delivery test still covers duplicate serialization.
- The API JavaScript Decimal implementation and the new SQL calculator have not yet completed a broader boundary-vector parity matrix. Keep `auto_pricing_parity_unverified` fail-closed until that additional parity gate passes.
- No live/staging database, production data, hosting, DNS, Cloudflare, secrets, `main`, or published storefront was accessed or changed.

## 11. Stage 43D concurrency and expanded numeric parity

Added two-session concurrent distinct-observation regression:
`migration/tests/pg13-talasanj-concurrent-observations.test.js`.

The test seeds one synthetic current Talasanj quote and one synthetic auto-priced product, then races two independent PostgreSQL sessions with distinct quote observations and timestamps. Both legal serialization outcomes are accepted:
- older observation commits first, then the newer observation commits; or
- newer observation commits first, and the older observation is rejected as out-of-order.

In either case, the final current quote must be the newer observation, product price must match the final quote's JavaScript reference calculation, and accepted quote-history rows must have corresponding batch-audit rows. This test does not use real store rows or a live database.

### Safe integer boundary correction

Expanded testing showed the SQL calculator could previously cast a calculated value to PostgreSQL BIGINT even when it exceeded JavaScript's safe integer range. The Stage 43C draft now checks the rounded NUMERIC result against `9007199254740991` before BIGINT casting and fails closed with `calculated_price_out_of_range`. The atomic rollback regression now injects an oversized synthetic calculation and verifies the quote, history, and earlier product writes all roll back.

### Expanded arithmetic comparison

Expanded `.github/pricing-source-parity/pricing-source-parity.test.js` from 4 to 10 vectors, including:
- repeating karat ratios at source column scales;
- exact positive half-Toman and just-below-half rounding;
- minimum weight/tiny rate producing zero whole Toman;
- a large but JavaScript-safe result;
- minimum karat with fractional fixed labor.

The expanded test exposed a real sub-Toman intermediate difference: PostgreSQL NUMERIC division expression scale and the API's fixed 20-fractional-digit Decimal implementation do not always produce identical unrounded component strings. The test therefore does **not** claim exact component equality. It now requires each intermediate component's difference to remain below half a Toman and requires the final rounded whole-Toman price to match exactly for all 10 vectors.

Parity workflow:
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47341564508
- Run number: 9
- 10 arithmetic vectors: **success**

Full isolated PostgreSQL 13 workflow:
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47341664205
- Run number: 625
- `pg13-and-node-tests`: **success**
- `pg13-non-superuser-migration`: **success**
- Stage 43C atomic repricing/rollback and Stage 43D concurrent distinct-observation tests: **success**

### Remaining gates after Stage 43D

- Ten deterministic vectors are not a proof of complete numeric equivalence across the full allowed input domain. Keep `auto_pricing_parity_unverified` fail-closed pending a broader generated/property-based boundary matrix and independent verification of PostgreSQL expression-scale semantics.
- The concurrent test proves the tested two-session distinct-observation ordering case; it is not a high-volume stress test or a production concurrency benchmark.
- Provider event identity remains observation-fingerprint based, not a provider-issued immutable event ID.
- Migration 023 remains a draft, not in the guarded Stage installer, and not deployed. The Talasanj HTTP client/worker is still not wired to the function.
- Manual quote operations and authorized MFA source handoff remain outside this provider-ingestion path.
- No live/staging database, production data, hosting, DNS, Cloudflare, secrets, `main`, or published storefront was accessed or changed.

## 12. Stage 43E deterministic generated arithmetic parity matrix

Expanded `.github/pricing-source-parity/pricing-source-parity.test.js` with 256 reproducible generated vectors in addition to the 10 fixed boundary vectors (266 total).

Generation properties:
- deterministic BigInt linear-congruential sequence; no runtime randomness and reproducible failures;
- input decimals are formatted from integer units only (no floating-point decimal generation);
- all inputs remain within the recovered PostgreSQL column typmods;
- generated values cover all three labor modes (`percent`, `per_gram`, `fixed`), varied weight/rate/karat/labor/profit/commission values;
- each vector compares JavaScript Decimal results with the historical PostgreSQL 13 NUMERIC expressions;
- each intermediate component must remain within 0.5 Toman, while final rounded whole-Toman price must match exactly; the two historical SQL VAT expressions and their final prices must also agree.

CI:
- Workflow: Mahgold historical pricing SQL parity
- Run: https://github.com/mohammadgh65-arch/Mahgold/actions/runs/47342615940
- Run number: 11
- Commit: `f2bde44ce46690985da5b65d2da597f367c9e786`
- 266 parity vectors: **success**

### Stage 43E limitations

- The generated matrix is deterministic and broadens coverage, but it is not exhaustive over the full typmod domain. The generator intentionally uses bounded, JavaScript-safe ranges; it does not establish parity for every representable database input.
- The 0.5-Toman intermediate tolerance is a diagnostic bound, not proof of exact intermediate equality. Final whole-Toman equality is exact for all tested vectors.
- Keep `auto_pricing_parity_unverified` fail-closed pending explicit extreme-domain partitions and a documented bound analysis covering maximum precision/scale combinations, integer-safe limits, and rounding-neighbor cases.
- No SQL/API deployment, worker wiring, live/staging database access, production data access, hosting, DNS, Cloudflare, secrets, `main`, or published storefront changes were made.
