# Mahgold — Unified Storefront Administration Requirements

Status: active product requirements  
Date: 2026-12-11  
Target branch: `mahgold-independent-backend-migration`  
Scope: Stage and isolated development only

## Product direction

Mahgold must be operated from one coherent, Persian RTL, mobile-first administration workspace. The admin must not have to discover separate URLs, repeat login, edit JSON by hand, or ask a developer to perform ordinary store operations.

The experience must be modern, visually consistent with the approved Mahgold identity (black, gold, restrained glass surfaces, Shabnam typography), fast on mobile, and deliberately simple. Do not redesign or alter the approved public storefront appearance as part of admin work.

## Non-negotiable operating rules

- Work only on the isolated Stage environment and the `mahgold-independent-backend-migration` branch.
- Do not modify `main`, Production, live DNS, Production Cloudflare, live Supabase, live databases, customer/order/payment data, or the approved public storefront appearance.
- Do not execute draft SQL migrations against a real database. Validate schema and transaction changes only in disposable PostgreSQL 13 CI until a separate Stage-only approval and backup gate.
- Payment and checkout remain disabled.
- Do not add a new hosting support ticket, paid service, or TinyFish dependency.
- Keep the existing Node 22 / PostgreSQL 13 hosting compatibility for Stage. Prefer stable, low-dependency browser-native UI and the existing Express/API architecture over introducing a framework or build pipeline that cPanel cannot support.
- Keep the implementation understandable and maintainable. Avoid repeated diagnostic loops and unnecessary package churn.

## Administration information architecture

One entry point: `/admin`. One authenticated workspace with a persistent sidebar/navigation and shared session.

1. Dashboard — operational overview, pending orders, product counts, inventory warnings, latest activity. Only show metrics backed by real API data; never invent totals.
2. Products — list, search/filter, create, edit, activate/deactivate, images, stock, weight, karat, and manually confirmed price.
3. Categories — the four approved public categories only: انگشتر، گردنبند، دستبند، النگو.
4. Pricing and gold market — current quote, quote source/status/time, manual quote controls, pricing rules and price explanations. Private financial settings stay server-side. Automatic pricing remains disabled until its recovered formula, private configuration, transaction behavior, and migration gates are fully tested; do not infer that legacy `default_markup_percent` equals seller profit.
5. Orders — search/filter, order details, customer/shipping details, and allowed status transitions. Never mark an order paid or enable a payment gateway.
6. Customers — customer list/search, profile, contact details, order history, and account status, with strict session authorization and data minimization. This section is not complete until protected admin read APIs and tests exist.
7. Store content — editable forms for homepage slides, category imagery, special offers, and common page content. Ordinary edits must not require JSON editing.
8. Media library — upload, preview, copy URL, usage information, and safe deletion. Ordinary uploads must not request a second TOTP code.
9. Store settings — public store name/contact/shipping/display settings and a separate, restricted area for private financial settings.
10. Administration — current admin identity, session/logout, password reset and future owner handover. No public admin registration.

## Authentication and routine work

- One login per session: username + password + Google Authenticator TOTP.
- After login, the same administrator session must work across all admin sections and full-page navigation. Do not show a new login form while the session is valid.
- Routine product edits, content saves, image uploads, and ordinary order operations must not request a second six-digit TOTP code.
- Keep server-side administrator session validation, secure HttpOnly cookie, CSRF protection, input validation, rate limits, audit records, and explicit confirmation for destructive or consequential actions.
- TOTP remains for initial login and deliberate account security actions (for example changing MFA credentials or transferring administrator ownership), not routine content or media work.
- A session expiry or explicit logout returns the user to the single login screen.

## Implementation and quality standards

- Reuse existing protected APIs and admin modules; do not rebuild completed functionality.
- Build a single shared admin shell, navigation, session bootstrap, notification pattern, form controls, and responsive design system.
- Replace raw JSON content editing with validated field-based forms while retaining a safe advanced mode only if genuinely needed.
- Add missing customer administration and any missing settings/pricing UI only after defining the exact API contract and tests.
- All UI actions must have loading, success, empty, validation, and error states. Prevent duplicate submissions.
- Use semantic HTML, keyboard accessibility, visible focus, adequate contrast, responsive tables/cards, and Persian number/date formatting.
- Keep financial arithmetic decimal-safe and server-authoritative; do not calculate sellable gold prices using browser floating-point arithmetic.
- Every admin endpoint must enforce the admin session and CSRF. Database writes must remain transactional and audited.
- Keep API and browser tests for each module; run the existing Node and disposable PostgreSQL 13 CI suites on the exact commit before packaging Stage.

## Existing implementation inventory (source review on 2026-12-11)

| Area | Current source evidence | Required next work |
|---|---|---|
| Products/categories | Independent catalog page and protected list/write APIs exist | Integrate into shared shell; remove routine action TOTP only after server/DB contract is safely updated |
| Orders | Independent order queue and protected list/status APIs exist | Integrate into shared shell; use session + CSRF for routine transitions |
| Store content | Independent editor and protected content API exist | Integrate; replace raw JSON-only editing with friendly forms |
| Media | Independent upload/gallery APIs and pages exist | Integrate; remove routine upload TOTP while retaining session + CSRF and audit |
| Gold quote | Manual quote/provider-handoff API contracts exist | Add clear pricing workspace and safe quote status display |
| Store settings | Admin API route exists | Add a simple settings form and field-level validation |
| Customers | Customer-facing business APIs exist; no dedicated admin customer list route was found in the reviewed admin route inventory | Design and implement protected, privacy-minimized admin read APIs and UI |
| Financial pricing configuration | Historical formula and draft design exist; business mapping for legacy markup remains unresolved | Keep automatic pricing disabled; resolve and test the private settings contract before enabling |

## Delivery sequence

### Increment 1 — Unified admin entry and shared session
- Make `/admin` the actual dashboard, not a redirect to one tool.
- Add shared navigation and a consistent responsive admin shell.
- Establish a single login/session bootstrap that survives navigation between admin modules.
- Verify logout and session expiry centrally.

### Increment 2 — Integrate existing tools
- Bring catalog, orders, content, and media into the shared workspace/navigation.
- Remove repeated TOTP prompts from routine actions only after the backend and database authorization contracts are updated and tested.
- Preserve current data and existing approved storefront design.

### Increment 3 — Complete missing business sections
- Add customer administration with privacy-minimized APIs.
- Add store settings forms.
- Add pricing/market workspace; keep automatic repricing fail-closed until all financial gates pass.

### Increment 4 — Stage acceptance
- Build a reviewed Stage-only package, verify its manifest/hash, back up Stage, deploy only to Stage, and test the complete admin journey on mobile and desktop.
- No Production cutover is implied by Stage acceptance.

## Definition of done

A store administrator can sign in once, land on a unified dashboard, and navigate to all available store-management areas without re-entering credentials or TOTP during ordinary work. Products, categories, orders, content, media, customers, prices, and settings are either fully operational or clearly identified as not yet enabled. Every operation is backed by a tested API, permissions, and audit behavior. No production data, payment flow, or approved storefront visual is changed.
