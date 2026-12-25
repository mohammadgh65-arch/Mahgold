# CART-STORE option A — isolated Chromium verification (2026-12-26)

## Scope and safeguards
- Candidate implementation is isolated on `fix/cart-store-coordination-option-a-20261226`.
- Base/source branch: `integration/storefront-six-color-safe-port-20261224`.
- The source branch remains unchanged.
- Only `storefront-v2/cart-store.js`, a Playwright test, a GitHub Actions workflow, and this report are changed on the candidate branch.
- No merge, pull request, deployment, Stage, Production, API, database, customer, payment, or OTP system was touched.

## Candidate behavior
- Web Locks API is the primary cross-tab write coordinator when available.
- When Web Locks is unavailable, an IndexedDB `readwrite` transaction serializes the read-modify-write operation across tabs.
- The unsafe tab-local `localQueue` fallback is removed.
- When neither coordination mechanism is available, the update rejects and leaves localStorage unchanged.
- A rejected IndexedDB open promise is cleared so a later operation can retry opening the database.

## Exact candidate
- Branch: `fix/cart-store-coordination-option-a-20261226`
- Candidate path: `storefront-v2/cart-store.js`
- Candidate blob SHA: `09a1d13af14a48fd46654efbe5394b4523a3e155`
- Baseline blob SHA (source branch): `ab0b3ee9f96bfbb09be9dfc2d88538017b693a97`

## Playwright execution
- GitHub Actions run: [51851366250](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51851366250)
- Run head commit: `bddbfc956ce518dea24f1a6f48f6ac268114073c`
- Conclusion: SUCCESS
- Runner: GitHub-hosted Ubuntu
- Node.js: `v22.24.0`
- Browser: headless Chromium
- Two independent Page instances in one browser context
- Web Locks deliberately disabled to exercise IndexedDB fallback
- Iterations: 100 per race scenario

## Results

| Scenario | Iterations | Race failures | Result |
|---|---:|---:|---|
| ADD from two pages | 100 | 0 | PASS |
| PLUS/MINUS from two pages | 100 | 0 | PASS |
| REMOVE/ADD from two pages | 100 | 0 | PASS |
| Web Locks unavailable + IndexedDB unavailable | 1 | 0 unsafe mutations | PASS — rejected closed |

### IndexedDB-unavailable evidence
- Both Web Locks and IndexedDB were deliberately disabled.
- `update()` rejected with `coordination_unavailable`.
- The cart before and after the rejected operation remained identical (quantity 4).
- No tab-local fallback mutation occurred.

## Artifact
- Artifact ID: `17873753003`
- Name: `cart-store-option-a-51851366250`
- SHA-256: `b6cfca0412c5df35060b546340e1fdb232524853fedfd93f71c7a42722e34d35`
- Contains the candidate `cart-store.js` and raw Playwright JSON results.

## Conclusion
The candidate passed all three two-page race scenarios for 100 iterations each using the IndexedDB coordination path, and passed the fail-closed test when both coordination mechanisms were unavailable. This is isolated candidate evidence only; it is not authorization to merge or deploy. The Web Locks primary path was not the path under test in this run because Web Locks was intentionally disabled to stress the IndexedDB fallback.
