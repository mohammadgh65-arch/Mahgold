# CART-01 cart-store.js Read-only Comparison

- Date: 2026-12-26
- Repository: `mohammadgh65-arch/Mahgold`
- Compared path: `storefront-v2/cart-store.js`
- CART-01-tested source commit: `c02570133698bdbc3d222fe90872a912e01ae76c`
- CART-01-tested file blob SHA: `1cc35c76686c8ab497e264838e37c48e48df52e1`
- Storefront target branch: `integration/storefront-six-color-safe-port-20261224`
- Storefront file blob SHA: `ab0b3ee9f96bfbb09be9dfc2d88538017b693a97`
- Audit branch: `audit/cart01-cart-store-compare-20261226`

## Comparison result

**NOT IDENTICAL.** The CART-01-tested file is 80 lines; the target storefront file is 82 lines. A line-based comparison reports 19 removed and 19 added lines (38 edit operations), concentrated in IndexedDB open/recovery handling and fallback coordination.

## Material differences

1. **Rejected IndexedDB open promise recovery**
   - Tested file stores the pending open promise and attaches a rejection handler.
   - If that same cached promise rejects, it clears `databasePromise`, allowing a later operation to retry opening IndexedDB.
   - Storefront file caches the promise directly and does not clear it after rejection. A rejected promise can remain cached, preventing subsequent retries in that page lifetime.

2. **Unsafe per-tab fallback**
   - Storefront file declares `localQueue = Promise.resolve()`.
   - When IndexedDB rejects with `coordination_unavailable` or `coordination_blocked`, storefront falls back to a per-tab promise queue and publishes to shared localStorage.
   - A per-tab queue does not coordinate writes from other tabs, so it cannot guarantee cross-tab serialization.

3. **Fail-closed behavior in the tested file**
   - CART-01-tested file has no `localQueue` fallback.
   - If Web Locks is unavailable, it uses IndexedDB coordination directly; if that coordination is unavailable or blocked, the operation rejects instead of silently proceeding without cross-tab coordination.

4. **Other behavior**
   - The compared implementations retain the same cart key, IndexedDB database/store/lock names, ID validation, quantity normalization, read/publish behavior, mutation validation, Web Locks path, and IndexedDB transaction flow in the inspected source.
   - No additional difference was observed in those portions.

## Risk / disposition

The storefront target branch still contains the legacy per-tab fallback and does not contain the tested rejected-open-promise recovery. Therefore the target file is **not equivalent to the CART-01-tested implementation**. This comparison does not establish that the target branch passes CART-01.

Recommended disposition: retain this as a blocking source-parity finding before any later merge decision. Handle remediation and re-testing as a separate explicitly authorized task.

## Scope and actions

- Read-only source comparison only.
- No product source files modified.
- No merge, deployment, release, or production action performed.
- This report is documentation only and is stored on the separate audit branch, not on the storefront target branch.
