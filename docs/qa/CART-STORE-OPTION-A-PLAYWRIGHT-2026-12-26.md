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

## Authoritative Playwright execution
- GitHub Actions run: [51851501332](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51851501332)
- Run head commit: `3613128061d4dd0513a84cef69908bbe4c476170`
- Conclusion: SUCCESS
- Runner: GitHub-hosted Ubuntu
- Node.js: `v22.24.0`
- Browser: headless Chromium
- Two independent Page instances in one browser context
- Web Locks deliberately disabled for the three race scenarios, forcing IndexedDB fallback
- Iterations: 100 per race scenario

## Results

| Scenario | Iterations | Race failures | Result |
|---|---:|---:|---|
| ADD from two pages | 100 | 0 | PASS |
| PLUS/MINUS from two pages | 100 | 0 | PASS |
| REMOVE/ADD from two pages | 100 | 0 | PASS |
| IndexedDB unavailable, Web Locks available | 1 | 0 | PASS — Web Locks write succeeds |
| Both coordination mechanisms unavailable | 1 | 0 unsafe mutations | PASS — update rejects closed |

### IndexedDB-unavailable evidence
- With IndexedDB deliberately disabled and native Web Locks available, the update completed successfully and changed quantity from 4 to 5.
- With both Web Locks and IndexedDB deliberately unavailable, `update()` rejected with `coordination_unavailable`.
- In the fail-closed case, the cart before and after the rejected operation remained identical (quantity 4).

## Artifact
- Artifact ID: `17873158740`
- Name: `cart-store-option-a-51851501332`
- SHA-256: `51203df66851102efc385b96a9fbc505f21d8295cd4ed938143d4aead74bba51`
- Contains the candidate `cart-store.js` and raw Playwright JSON results.

## Conclusion
The candidate passed all three two-page race scenarios for 100 iterations each using the IndexedDB coordination path. It also passed the IndexedDB-outage check with Web Locks still available, and the fail-closed check when both coordination mechanisms were unavailable. This is isolated candidate evidence only; it is not authorization to merge or deploy.
