# CART-STORE two-page Chromium race audit — 2026-12-26

## Scope and safety
- Audit-only validation of the current storefront cart store.
- No product source, storefront branch, admin code, backend, database, Stage, Production, payment, customer, or OTP system was modified or accessed.
- No merge, release, or deployment was performed.
- Only test/CI files and this report are present on `audit/cart-store-race-e2e-20261226`.

## Exact source under test
- Source branch: `integration/storefront-six-color-safe-port-20261224`
- Source path: `storefront-v2/cart-store.js`
- Git blob SHA-1: `ab0b3ee9f96bfbb09be9dfc2d88538017b693a97`
- The test artifact's `cart-store.js` was independently checked with `git hash-object`; it matches the expected blob SHA exactly.

## Browser execution
- GitHub Actions run: `51850986995`
- Run commit / workflow revision: `dccb88ed2e7a36e2d1e211073463bfc69d9013d0`
- Runner: Ubuntu GitHub-hosted runner
- Node.js: `v22.24.0`
- Browser: Playwright Chromium (headless)
- Browser contexts: one context with two independent `Page` instances
- Web Locks: disabled
- IndexedDB: `open()` deliberately rejects with `coordination_unavailable`, forcing the production source's `localQueue` fallback.
- Iterations: 100 per scenario (300 scenario executions total)
- The test server was local to the runner; no live Mahgold endpoint was used.

## Results
The scenarios are race-detection tests. A scenario failure means the browser test observed a final cart state inconsistent with any valid serial outcome, reproducing the race.

| Scenario | Iterations | Race observations | Result |
|---|---:|---:|---|
| ADD — two pages add same product | 100 | 15 | FAIL — lost update reproduced |
| PLUS/MINUS — two pages change quantity | 100 | 11 | FAIL — quantity overwrite reproduced |
| REMOVE/ADD — concurrent remove and add | 100 | 8 | FAIL — invalid final quantity 2 reproduced |

### Observed evidence
- ADD: expected quantity `2`; observed quantity `1` in 15/100 iterations.
- PLUS/MINUS: expected quantity `2`; observed quantity `1` or `3` in 11/100 iterations.
- REMOVE/ADD: valid serial outcomes are quantity `0` (add then remove) or `1` (remove then add); observed quantity `2` in 8/100 iterations.
- Raw per-run samples and full result JSON are preserved in the GitHub Actions artifact.

## CI result interpretation
- Run `51850986995` concluded `failure` because the test correctly returned a non-zero exit code after detecting the races. This is the expected red result for a regression/race reproduction suite, not a runner or browser installation failure.
- The workflow uses `set -o pipefail` so the `tee` command cannot mask test failures.
- Earlier run `51850885823` was not valid evidence: a JavaScript syntax error prevented the test from starting, and the then-current pipeline masked the error. It is superseded by run `51850986995`.
- Intermediate run `51850979270` captured a similar result artifact, but its workflow definition predated the `pipefail` correction. The authoritative run is `51850986995`.

## Artifact
- Artifact ID: `17873908103`
- Name: `cart-store-two-page-chromium-51850986995`
- ZIP SHA-256: `f15ae2e1d55626ddeab0d96b40adf24c87b037d5c8fc7497d63daefbb677421e`
- Includes the exact tested `cart-store.js` and `cart-store-race-results.json`.

## Conclusion
The real two-Page Playwright/Chromium run reproduced all three race classes on the exact current storefront `cart-store.js` source. The observed frequencies were 15%, 11%, and 8% respectively in this 100-iteration test sample. This establishes reproducible race exposure in the forced `localQueue` fallback path; it does not estimate production incident rates.

No product fix is included. The next step, if authorized, is to design a narrowly scoped remediation and repeat this same browser suite against a candidate on an isolated branch before considering any merge.
