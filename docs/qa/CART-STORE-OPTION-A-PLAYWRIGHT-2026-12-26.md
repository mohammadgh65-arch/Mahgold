# CART-STORE option A — isolated Chromium verification (2026-12-26)

## Scope and safeguards
- Candidate implementation is isolated on `fix/cart-store-coordination-option-a-20261226`.
- Base/source branch: `integration/storefront-six-color-safe-port-20261224`.
- The source branch remains unchanged.
- The candidate branch contains the implementation, its dedicated Playwright test and workflow, and this QA report.
- This report update changes this documentation file only.
- No merge, deployment, Stage, Production, API, database, customer, payment, or OTP system was touched.

## Candidate behavior
- Web Locks API is the primary cross-tab write coordinator when available.
- When Web Locks is unavailable, an IndexedDB `readwrite` transaction serializes the read-modify-write operation across tabs.
- IndexedDB is authoritative for the fallback path; the cart items and revision are written in the same transaction.
- `localStorage` and the `mahgold:cart-change` event are published only after the IndexedDB transaction completes successfully.
- The unsafe tab-local `localQueue` fallback is removed.
- When neither coordination mechanism is available, the update rejects and leaves the previous cart state unchanged.
- A rejected IndexedDB open promise is cleared so a later operation can retry opening the database.

## Exact candidate
- Branch: `fix/cart-store-coordination-option-a-20261226`
- Candidate path: `storefront-v2/cart-store.js`
- Candidate blob SHA at the verified CI commit: `1ad1a8485aaf73d27d7a5c72c39a17879701334b`
- Baseline blob SHA on `integration/storefront-six-color-safe-port-20261224`: `ab0b3ee9f96bfbb09be9dfc2d88538017b693a97`
- CI head commit: `6a82e9b6bffa35d7a235864c0f36fbc8d299ad20`

## Authoritative Playwright execution
- GitHub Actions run: [51853112869](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51853112869)
- Run head branch: `fix/cart-store-coordination-option-a-20261226`
- Run head commit: `6a82e9b6bffa35d7a235864c0f36fbc8d299ad20`
- Conclusion: SUCCESS
- Job: `chromium-two-page-race` (all steps completed successfully)
- Runner: GitHub-hosted Ubuntu
- Node.js: `v22.24.0`
- Browser: headless Chromium
- Pages: two independent Page instances in one browser context
- Race iterations: 100 per scenario per coordination mechanism

## Results

| Coordination path | Scenario | Iterations | Failures | Result |
|---|---|---:|---:|---|
| IndexedDB readwrite transaction (Web Locks disabled) | ADD from two pages | 100 | 0 | PASS |
| IndexedDB readwrite transaction (Web Locks disabled) | PLUS/MINUS from two pages | 100 | 0 | PASS |
| IndexedDB readwrite transaction (Web Locks disabled) | REMOVE/ADD from two pages | 100 | 0 | PASS |
| Web Locks API | ADD from two pages | 100 | 0 | PASS |
| Web Locks API | PLUS/MINUS from two pages | 100 | 0 | PASS |
| Web Locks API | REMOVE/ADD from two pages | 100 | 0 | PASS |

- Total: 600 race iterations across the six scenario/coordinator combinations; zero failures.
- IndexedDB transaction abort after the Put request: PASS. The update rejected, the prior cart (quantity 4) remained unchanged, and zero `mahgold:cart-change` events were dispatched.
- IndexedDB unavailable while Web Locks remained available: PASS. The update succeeded and quantity changed from 4 to 5.
- Both coordination mechanisms unavailable: PASS. The update rejected with `coordination_unavailable` and the prior cart (quantity 4) remained unchanged.

## Artifact
- Artifact ID: `17875400119`
- Name: `cart-store-option-a-51853112869`
- ZIP SHA-256: `bd4019328755f7a6e916e66fdde695b9173febe95feeaf3af4c7d317d798eac1`
- Contains the candidate `cart-store.js` and raw Playwright JSON results.
- [Download/view artifact from the successful run](https://github.com/mohammadgh65-arch/Mahgold/actions/runs/51853112869/artifacts/17875400119)

## Non-blocking runner warnings
- The successful run emitted dependency deprecation warnings (including Node.js 20 deprecation notices for GitHub Actions using v4 and Node package deprecations).
- These warnings did not fail any step and did not change the successful test conclusion. They are recorded for a separate maintenance review; no workflow or dependency changes are part of this documentation-only update.

## Conclusion
The exact candidate implementation identified above passed all six two-page race combinations (600 iterations total, zero failures), the abort/no-publication check, the Web-Locks-only check, and the fail-closed check when both coordination mechanisms were unavailable. The authoritative evidence is GitHub Actions run 51853112869 and artifact 17875400119.

This is isolated candidate verification only. It is not authorization to merge or deploy.
