# CART-STORE Race Reproduction Report — 2026-12-26

## Scope and safety

- Target branch: `integration/storefront-six-color-safe-port-20261224`
- Target file: `storefront-v2/cart-store.js`
- Target blob SHA: `ab0b3ee9f96bfbb09be9dfc2d88538017b693a97`
- Tested reference: the exact current storefront file above; no source edits or patches were applied.
- Product source, workflows, package manifests, and deployment files were not changed.
- No Stage, Production, API, database, customer, payment, or OTP endpoint was contacted.
- No merge, release, or deployment was performed.

## Browser E2E status

A Chromium/Playwright attempt was made against a local-only fixture. The browser runtime rejected navigation to both the local HTTP fixture and its local file URL with `net::ERR_BLOCKED_BY_ADMINISTRATOR`. Therefore a genuine browser-driven E2E run could not be completed in this execution environment.

This limitation is recorded explicitly: the results below are a deterministic multi-context integration reproduction using the exact target JavaScript source, not a claim that browser E2E passed.

## Executed deterministic integration fixture

- Runtime: Node.js 22.16.0 with two isolated JavaScript VM contexts representing two tabs.
- Shared persistence: one shared `localStorage` backing store.
- Coordination conditions: Web Locks unavailable; IndexedDB unavailable, forcing the target implementation into its actual per-tab `localQueue` fallback.
- Race injection: each tab was given the same pre-write cart snapshot at the storage-read boundary. The source file itself was unchanged. This deterministically models two tabs entering their read/modify/write sequence from the same stale snapshot.
- Mutator logic was copied from the real storefront callers: product-detail add/increment and cart-page plus/minus/remove behavior.
- Fixture execution output was captured from the test process.

## Results

All three reproduction checks passed in the sense that the unsafe outcome was reproduced. The product-level correctness contract failed in all three scenarios.

| Scenario | Sequentially valid result | Observed final result | Reproduction |
|---|---:|---:|---|
| Two tabs add same product from empty cart | quantity 2 | quantity 1 | PASS — lost add reproduced |
| One tab increments and the other decrements from quantity 2 | quantity 2 | quantity 1 | PASS — one update lost |
| One tab removes quantity 1, then another adds from the same stale snapshot | quantity 1 after remove→add | quantity 2 | PASS — stale add overwrote removal |

Product identifier used in the isolated fixture: `123e4567-e89b-42d3-a456-426614174000` (synthetic test ID only).

## Evidence: observed fixture output

```json
{
  "ADD_TWO_TABS": {
    "expectedSequentialQuantity": 2,
    "actualQuantity": 1,
    "finalCart": [{"id":"123e4567-e89b-42d3-a456-426614174000","quantity":1}],
    "riskReproduced": true,
    "status": "PASS"
  },
  "PLUS_MINUS_TWO_TABS": {
    "expectedSequentialQuantity": 2,
    "actualQuantity": 1,
    "finalCart": [{"id":"123e4567-e89b-42d3-a456-426614174000","quantity":1}],
    "riskReproduced": true,
    "status": "PASS"
  },
  "REMOVE_ADD_TWO_TABS": {
    "expectedSequentialCart": [{"id":"123e4567-e89b-42d3-a456-426614174000","quantity":1}],
    "actualCart": [{"id":"123e4567-e89b-42d3-a456-426614174000","quantity":2}],
    "riskReproduced": true,
    "status": "PASS"
  }
}
```

## Relevant caller/source locations

- `storefront-v2/product-detail.js`: add-to-cart mutator at approximately line 78.
- `storefront-v2/cart.js`: quantity and removal mutator at approximately line 44; unavailable-item cleanup at approximately line 65.
- `storefront-v2/cart-store.js`: per-tab queue begins at line 60; IndexedDB failure fallback and localQueue write path are around lines 70–79.

## Conclusion

The current fallback path does not provide cross-tab mutual exclusion. A controlled stale-snapshot interleaving reproduces lost updates for all three requested user flows. This is a confirmed concurrency defect under the tested fallback conditions.

The exact same source should next be exercised in a browser-enabled CI runner with two real pages and Web Locks/IndexedDB disabled, before any source change is considered. The Playwright browser run remains BLOCKED in this environment.

## Change ledger

- Product code changes: none.
- Test fixture committed to product repository: none.
- Documentation only: this report.
- Merge/deployment/production actions: none.
