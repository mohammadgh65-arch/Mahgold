# Quote ingestion and automatic repricing transaction contract — DRAFT

**Status: DESIGN ONLY / NOT APPROVED FOR IMPLEMENTATION.**

This document defines the safety and behavioral contract that must be settled before the independent API accepts or mutates market quotes or recalculates stored product prices.

## 1. Scope and hard boundaries

In scope:
- Ingesting a validated `gold_18k` quote from an authorized provider or an explicitly authorized manual source.
- Selecting the authoritative quote for a calculation.
- Recalculating eligible automatic-price products.
- Committing the quote mutation and all resulting product price changes atomically.
- Concurrency, retry, idempotency, auditability, and failure semantics.

Out of scope:
- Implementing an HTTP write route, worker, trigger, migration, scheduler, or provider integration.
- Enabling payment or changing order flows.
- Changing `pricing.js`, its fail-closed guards, or any source/target schema.
- Querying or modifying Production, Stage, Supabase, cPanel, Cloudflare, secrets, DNS, `main`, or the published storefront.

All implementation work remains gated on explicit policy decisions and a separately approved implementation step.

## 2. Evidence baseline (do not conflate sources)

Available evidence consists of:
1. Historical committed SQL migrations from branch `mahgold-independent-react`.
2. Function definitions and catalog metadata extracted from an existing encrypted backup restored inside disposable PostgreSQL 13.23 CI.
3. Isolated synthetic tests that executed the backup function bodies with trigger event declarations reconstructed from that backup snapshot.
4. The independent API's current pure calculator in `migration/api-v2/pricing.js`.

Neither the historical migration nor the backup proves the current live database definitions. The historical migration and backup snapshot disagree on trigger event coverage:
- Historical quote trigger includes UPDATE OF `symbol, price_toman, source, is_live, observed_at`.
- Backup snapshot quote trigger includes UPDATE OF `price_toman, observed_at, is_live` (omits `symbol` and `source`).
- Historical product trigger watches INSERT and selected pricing columns.
- Backup snapshot product trigger watches INSERT OR UPDATE (all updates).

The independent API must not inherit either trigger declaration implicitly. Its intended write semantics must be explicit in application/service transaction logic and tests.

## 3. Proposed transaction boundary

**Proposed default:** one accepted quote mutation and the complete set of affected automatic product repricings form one PostgreSQL transaction.

Required sequence:
1. Authenticate the caller/service identity and authorize the quote source and operation before opening the mutation path.
2. Validate the incoming quote payload and provider event identity without changing persistent state.
3. Begin a database transaction and establish one transaction timestamp for all freshness decisions.
4. Serialize competing ingestion operations for the same quote identity/symbol using a database-enforced lock or uniqueness-backed serialization strategy.
5. Insert or update the quote row using an explicit conflict policy; never rely on arrival order alone.
6. Determine whether the quote is eligible for automatic pricing using the agreed symbol, positive-price, freshness, source, and live-status policy.
7. If eligible, select affected auto-priced products and lock them in a deterministic, globally consistent order (UUID ascending, matching the existing product-lock convention where applicable).
8. Calculate every affected product using the approved calculator version and a single immutable quote snapshot.
9. Validate every calculation result before writing any product price.
10. Persist all changed product prices and their pricing provenance within the same transaction.
11. Commit only after all required product updates and audit/provenance writes succeed.

If any required step fails, the transaction rolls back the quote mutation and every product/audit mutation made by that transaction. Do not partially update a subset of products under the proposed all-or-nothing policy.

This is a proposal, not a claim about an existing API implementation.

## 4. Quote eligibility contract

The following rules are evidenced in recovered source SQL, but still require an explicit independent-backend policy approval:

| Rule | Recovered behavior | Design requirement |
|---|---|---|
| Symbol | Exact `gold_18k` | Exact allow-list; reject unsupported symbols |
| Price | Product calculation requires > 0; quote table CHECK permits >= 0 | Decide whether ingestion rejects zero before persistence |
| Freshness | No older than 5 minutes; at most 1 minute in future | Use one transaction timestamp; define behavior for delayed provider events |
| Manual source | Exact `source = 'manual'` and `is_live = false` | Preserve exact comparison unless source normalization is deliberately specified |
| Provider source | Any non-manual source and `is_live = true` | Define provider allow-list/identity; do not treat arbitrary strings as trusted providers |
| Category | Exact recovered jewelry allow-list; excludes `نیم ست` | Keep calculator allow-list aligned with approved source policy |
| Product mode | `pricing_mode = 'auto'` | Manual-priced products must never be changed by quote ingestion |

A quote that is stored for audit/history but is ineligible for repricing must not silently become the selected authoritative quote for a later product calculation.

## 5. Source-change and trigger-coverage semantics

The backup snapshot demonstrated that updating only `market_quotes.source` does not invoke its reconstructed quote trigger because `source` is absent from UPDATE OF. The historical migration included `source`.

**Proposed independent API behavior:** any mutation that changes a field participating in quote eligibility or authoritative quote selection must cause eligibility to be reevaluated. This includes at least:
- `symbol`
- `price_toman`
- `source`
- `is_live`
- `observed_at`

If the mutation changes a quote from eligible to ineligible, the system must not continue using that quote for newly calculated prices. The policy for existing prices when the latest quote becomes ineligible must be explicitly decided (retain last known price with stale marker, reject the quote mutation, or another approved policy). Do not invent a fallback quote rule.

## 6. Concurrency and ordering

Required properties:
- Concurrent ingestion for the same provider event/quote identity must serialize or converge to one deterministic result.
- Competing quote updates must not allow an older provider event to overwrite a newer accepted observation.
- Product rows must be locked in a stable UUID order to reduce deadlocks.
- The authoritative quote snapshot used for a batch must remain stable for the duration of that transaction.
- Product configuration changes concurrent with repricing must serialize with the product row locks; the calculation must use the committed configuration version observed under lock.
- Deadlock/serialization failures may be retried only through a bounded retry policy and only when the operation is idempotent.
- Retry must not duplicate audit events or apply a stale quote after a newer event.

No exact provider event key, quote uniqueness constraint, or provider sequence field is assumed by this document; inspect and approve the actual schema before implementation.

## 7. Idempotency and duplicate delivery

The API must distinguish:
- Same provider event delivered again (duplicate delivery).
- Same observation delivered with identical values but a different request.
- Same observation timestamp with conflicting price/source values.
- Older event arriving after a newer accepted event.
- Manual correction superseding provider data.

**Proposed default:** a stable provider event identity plus provider/source namespace is required for strict idempotency. If the provider supplies no event ID, define a canonical deduplication key from approved immutable fields and document its collision limitations. Never use a client-supplied arbitrary idempotency key as proof that two market observations are equivalent.

A duplicate accepted event should return the original outcome and must not create another logical quote or repeated price-change audit record. Conflicting duplicates must be rejected or quarantined, not resolved by nondeterministic last-write-wins.

## 8. Failure policy

| Failure | Proposed behavior |
|---|---|
| Invalid signature/credential or unauthorized source | Reject before mutation |
| Unsupported symbol or malformed payload | Reject before mutation |
| Zero/negative price | Reject before mutation unless an explicit non-pricing archival policy is approved |
| Stale/future observation | Do not activate for pricing; persistence policy requires decision |
| Source/live mismatch | Reject or quarantine; never use for pricing |
| Any affected auto product has invalid configuration | Roll back quote and all repricing writes under all-or-nothing policy |
| Decimal overflow / BIGINT out of range | Roll back entire transaction |
| Database timeout/deadlock | Roll back; bounded idempotent retry only |
| Audit/provenance write failure | Roll back quote and price changes |
| No eligible products | Quote may commit if valid and policy allows; record zero affected products |

The all-or-nothing behavior matches the observed backup trigger's transactional rollback when a zero quote caused downstream product calculation to fail. Whether the independent API should preserve this strict batch policy is an explicit decision, not an automatic consequence of the old trigger.

## 9. Product selection and inactive products

The recovered functions did not filter on `is_active`; inactive auto-priced products were included in recalculation.

**Open policy decision:** should the independent API recalculate:
- every `pricing_mode='auto'` product in the exact allowed categories, including inactive products (source-compatible), or
- only active products (operationally narrower, but a behavior change)?

Do not add an `is_active` filter without approval. Product visibility and price maintenance are separate concerns.

## 10. Price writes, provenance, and audit

For each product changed, the system should be able to explain:
- quote row/event that caused the recalculation;
- quote symbol, source identity, observation timestamp, and accepted price;
- product pricing inputs/version used;
- old and new price;
- calculator/formula version;
- transaction/request correlation ID and actor type;
- timestamp and outcome.

Do not store provider secrets, authentication headers, or unnecessary raw payloads in the audit record. Define retention and access controls before implementation.

Avoid unnecessary writes: if the calculated integer price is unchanged, do not update the product row solely to refresh `updated_at`. Decide separately whether provenance should still record that the quote was evaluated.

## 11. Rounding and calculator gate

The current calculator uses the repository's fixed-scale BigInt Decimal implementation. A PostgreSQL 13.23 parity harness has passed four vectors using the exact numeric typmods extracted from the encrypted backup; the extracted PL/pgSQL intermediate variables are unconstrained `numeric`.

This is useful evidence, not complete parity certification. Before write-path approval:
- Expand vectors around half-Toman boundaries, typmod extrema, and large values near BIGINT limits.
- Cover all labor modes and source eligibility branches.
- Verify category allow-list and invalid-data behavior.
- Keep `auto_pricing_parity_unverified` fail-closed until the approved coverage threshold is met.
- Do not silently alter the Decimal scale or rounding implementation as part of transaction work.

## 12. Acceptance test matrix (disposable PostgreSQL 13.23 only)

| ID | Scenario | Required assertion |
|---|---|---|
| QI-01 | Valid fresh provider quote | Quote and all affected product prices commit together |
| QI-02 | Valid manual quote | Exact manual/source-live policy is enforced |
| QI-03 | Source-only change | Eligibility is reevaluated; no stale classification is silently retained |
| QI-04 | Symbol-only change | Eligibility is reevaluated |
| QI-05 | is_live-only change | Eligibility is reevaluated |
| QI-06 | observed_at-only change | Freshness is reevaluated |
| QI-07 | Zero quote | Behavior matches the approved pre-insert rejection/quarantine policy |
| QI-08 | Stale or >1-minute-future quote | Quote cannot be used for automatic calculation |
| QI-09 | Invalid one of several affected products | Entire transaction rolls back under all-or-nothing policy |
| QI-10 | Duplicate provider event | One logical event and no duplicate price-change effect |
| QI-11 | Older event after newer event | Newer accepted observation remains authoritative |
| QI-12 | Two concurrent quotes for same identity | Deterministic serialized outcome; no lost update |
| QI-13 | Concurrent product pricing edit | Product lock serializes configuration and price calculation |
| QI-14 | Multiple products | Locks acquired in stable UUID order |
| QI-15 | Inactive auto-priced product | Behavior matches explicit active/inactive policy |
| QI-16 | No eligible products | Valid quote outcome is deterministic and auditable |
| QI-17 | Unchanged calculated price | No unnecessary product row update |
| QI-18 | Audit insert failure | Quote and product changes roll back |
| QI-19 | BIGINT overflow | Entire transaction rolls back |
| QI-20 | Retry after transient failure | Idempotent result; no duplicate logical audit record |

Tests must use synthetic products/quotes only. Never copy customer, order, or production product rows into the fixture.

## 13. Resolved policy decisions for the independent backend

The following conservative defaults are selected for the design baseline. They are **not implemented** and do not authorize a live write path.

1. **Zero or negative quote — reject before persistence.**
   - Pricing ingestion accepts only strictly positive prices.
   - A zero value may be recorded only in a future, separately designed quarantine/diagnostic store that is not queried by pricing. It must never enter `market_quotes` as an authoritative quote.
   - This is intentionally stricter than the restored source table CHECK, which permits zero.

2. **Stale, future-dated, or otherwise ineligible quote — reject from the authoritative quote store.**
   - Reject observations older than five minutes or more than one minute in the future, using one transaction timestamp.
   - Reject source/live mismatches and unsupported symbols.
   - A sanitized rejection event may be retained in a dedicated audit/quarantine mechanism after its schema, access policy, and retention are designed. Do not silently persist rejected data as a usable market quote.

3. **Atomicity — all-or-nothing transaction.**
   - Quote mutation, all affected product price writes, and required provenance records commit together.
   - If any affected product cannot be safely calculated, or any required audit/provenance write fails, roll back the complete transaction.
   - No per-product partial success.

4. **Inactive products — recalculate all eligible auto-priced products.**
   - Include inactive products as the recovered source functions did.
   - Product visibility is not a pricing eligibility condition. Any future change to active-only recalculation requires a separate business decision and migration review.

5. **Provider identity and idempotency — require a stable immutable provider event identity.**
   - Require a provider-scoped event ID/sequence supplied by the provider, or a separately reviewed canonical deduplication contract with documented collision limits.
   - Until the actual provider payload and schema are inspected, do not invent an event key and do not enable that provider's write path.
   - Repeated delivery of the same accepted event must return the original logical outcome and must not duplicate quote or price-change effects.

6. **Out-of-order events — never let an older observation replace a newer accepted observation.**
   - Prefer a provider-issued monotonic sequence where one exists and is documented.
   - Otherwise compare the provider's authoritative observation timestamp against the latest accepted event for the same provider and symbol; reject older events.
   - Equal timestamps with conflicting values are conflicts and must be rejected/quarantined, not resolved by arrival order.
   - A provider event must not overwrite an active manual quote. Manual-to-provider handoff requires an explicit authorized action.

7. **Source transitions — explicit and authorized; always reevaluate eligibility.**
   - A source reclassification is not an incidental metadata edit. It must use an explicit authorized operation, preserve provenance, and trigger full eligibility reevaluation.
   - Any change to `symbol`, `price_toman`, `source`, `is_live`, or `observed_at` is pricing-relevant.
   - If the resulting quote is ineligible, reject the mutation and roll back; do not leave existing prices silently represented as freshly recalculated.
   - Manual quote creation/replacement requires the intended administrator authorization and MFA policy to be verified before implementation.

8. **Audit granularity — record every accepted quote evaluation and each actual price change.**
   - Record the accepted quote event and batch outcome even when no product price changes.
   - Record old/new prices and calculation provenance only for products whose integer price actually changes.
   - If the calculated price is unchanged, do not update the product row merely to refresh `updated_at`.
   - Never store provider secrets, authorization headers, or unnecessary raw payloads.

### Implementation gates that remain unresolved

These are evidence/schema gates, not policy choices:
- Inspect the actual provider payload to establish whether a stable immutable event ID or monotonic sequence exists. If not, design and approve a canonical deduplication contract before enabling ingestion.
- Inspect the target schema draft for quote uniqueness, event provenance, and audit/quarantine support. Do not assume these tables or columns already exist.
- Verify the administrator MFA/session contract for manual quote operations in the independent API.
- Complete the expanded PostgreSQL 13.23 arithmetic and transaction acceptance tests.
- Keep `auto_pricing_parity_unverified` fail-closed until parity coverage is approved and passes.

Until those gates are closed:
- no quote write endpoint or worker;
- no trigger installation or database mutation;
- no relaxation of calculator validation;
- no live or staging database access;
- no deployment or storefront changes.

## 14. Non-goals and release boundary

This document is a design artifact only. It does not assert that a quote ingestion service exists, that the API is connected to a live database, or that any workflow is deployed.

No code, SQL migration, trigger, route, worker, secret, database, host, DNS, Cloudflare configuration, `main`, or published storefront was changed to produce this document.
