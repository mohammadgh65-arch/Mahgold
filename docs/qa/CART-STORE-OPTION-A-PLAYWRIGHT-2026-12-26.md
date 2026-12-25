# CART-STORE Option A — isolated Chromium verification (2026-12-26)

## Scope and safeguards
- Candidate branch: `fix/cart-store-coordination-option-a-20261226`.
- Base/source branch: `integration/storefront-six-color-safe-port-20261224`.
- This report documents the candidate implementation and its current successful CI evidence.
- The documentation update is limited to this QA report; application code, tests, and workflow definitions are not changed by this report.
- No merge, deployment, Stage, Production, API, database, customer, payment, or OTP system was touched.

## Canonical storage and coordination architecture
- IndexedDB is the single canonical source of cart state in both coordination paths.
- When Web Locks is available, it provides an additional cross-tab coordination lock. After acquiring that lock, the operation executes the IndexedDB `readwrite` transaction.
- When Web Locks is unavailable, the same IndexedDB `readwrite` transaction executes directly; IndexedDB transaction serialization provides the required read-modify-write coordination across tabs.
- Web Locks is not a separate storage path and does not replace IndexedDB.
- `localStorage` is a best-effort compatibility mirror only. It is updated after the IndexedDB transaction commits; a mirror-write failure after a successful commit must not turn the committed cart update into a rejected operation.
- The `mahgold:cart-change` event and cross-tab notifications are published only after a successful IndexedDB commit.
- If IndexedDB is unavailable, the operation fails closed even when Web Locks remains available. The update rejects and the previous cart remains unchanged.
- If both IndexedDB and Web Locks are unavailable, the operation also fails closed and preserves the previous cart.
- A rejected IndexedDB open promise is cleared so a later operation can retry opening the database.

## Schema, hydration, and legacy migration
- IndexedDB schema version: `2`.
- Legacy cart data is migrated into the canonical IndexedDB store.
- A legacy backup is retained at `mahgold_v2_cart:legacy-backup`.
- Initial IndexedDB hydration is asynchronous. The public `read()` method remains synchronous and reads the in-memory snapshot populated by hydration.
- Reload verification confirms that the cart snapshot is restored from IndexedDB.

## Public consumer contract
- The public `MahgoldCartStore` API remains compatible with existing storefront consumers.
- `read()` remains synchronous.
- `update()` remains Promise-based.
- The compatibility key remains `mahgold_v2_cart`.
- The cart event remains `mahgold:cart-change`.
- Existing consumers checked include `cart.js`, `storefront.js`, `shop.js`, and `product-detail.js`.

## Exact candidate
- Branch: `fix/cart-store-coordination-option-a-20261226`
- Candidate path: `storefront-v2/cart-store.js`
- Candidate blob SHA at the verified CI commit: `72fe5d087c21ba8fb6c69e8a86c64d293b0df0a4`
- CI implementation commit: `96fb2740697083db67424368d40f495b5da4895e`

## Authoritative Playwright execution
- GitHub Actions run: [51854457774](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51854457774)
- Run head branch: `fix/cart-store-coordination-option-a-20261226`
- Run head commit: `96fb2740697083db67424368d40f495b5da4895e`
- Conclusion: **SUCCESS**
- Job: `chromium-two-page-race`
- All seven job steps completed successfully.
- Browser: Chromium with two independent pages used for cross-tab race verification.

## Race test results

| Coordination path | Scenario | Iterations | Failures | Result |
|---|---|---:|---:|---|
| IndexedDB readwrite transaction (Web Locks unavailable) | ADD from two pages | 100 | 0 | PASS |
| IndexedDB readwrite transaction (Web Locks unavailable) | PLUS/MINUS from two pages | 100 | 0 | PASS |
| IndexedDB readwrite transaction (Web Locks unavailable) | REMOVE/ADD from two pages | 100 | 0 | PASS |
| Web Locks + IndexedDB readwrite transaction | ADD from two pages | 100 | 0 | PASS |
| Web Locks + IndexedDB readwrite transaction | PLUS/MINUS from two pages | 100 | 0 | PASS |
| Web Locks + IndexedDB readwrite transaction | REMOVE/ADD from two pages | 100 | 0 | PASS |

- Total: 600 race iterations across the six scenario/coordination combinations; zero failures.
- Mixed-capability tabs: 50 rounds; PASS.

## Additional verification
- Legacy migration and backup: PASS.
- Best-effort `localStorage` mirror failure after successful IndexedDB commit: PASS.
- Reload hydration from IndexedDB: PASS.
- IndexedDB transaction abort: PASS. The update rejects, the prior cart remains unchanged, and no cart-change event is published.
- IndexedDB unavailable while Web Locks remains available: PASS. The update rejects and the previous cart is preserved (fail-closed).
- Both IndexedDB and Web Locks unavailable: PASS. The update rejects and the previous cart is preserved (fail-closed).

## Historical evidence
- Earlier run [51853112869](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51853112869) on commit `6a82e9b6bffa35d7a235864c0f36fbc8d299ad20` is historical only.
- It is not the authoritative CI evidence for the implementation commit documented above.

## Conclusion

The candidate implementation commit `96fb2740697083db67424368d40f495b5da4895e` was the exact head tested by authoritative Playwright run `51854457774`.

After that successful implementation verification, the PR branch advanced through documentation-only commits. Its current head is `7b1bb2c6f615689d407e1c953521d237d7377b45`.

The `storefront-v2/cart-store.js` blob remains unchanged at `72fe5d087c21ba8fb6c69e8a86c64d293b0df0a4` between the tested implementation commit and the current PR head. Therefore, the successful CI run validates the implementation code present in the current PR head. The current documentation-only head itself has not been rerun through the Playwright workflow.

All 600 two-page race iterations completed with zero failures, and the additional migration, mirror-failure, reload, abort, and fail-closed checks passed.

This is isolated candidate verification only. It is not authorization to merge or deploy.
