# Independent backend security design (PostgreSQL 13)

Status: design specification only. No roles, grants, triggers, or production settings have been changed.

## Trust boundaries

1. Browser/mobile clients call the Node API only. They never connect to PostgreSQL directly.
2. The API authenticates an opaque session cookie by digest lookup in `mahgold_private.auth_sessions`.
3. User identity and role are loaded from `app_users` on the server for every privileged request. Never accept user_id, role, admin=true, prices, stock, totals, or payment status from the browser as authority.
4. Database owner/migration credentials are never present in the Node runtime.
5. The runtime DB role receives only required DML on explicitly named tables and sequence usage. No ownership, superuser, CREATEDB, CREATEROLE, TRUNCATE, REFERENCES, TRIGGER, or schema CREATE.
6. OTP HMAC key, session signing material, provider credentials and MFA secrets are environment secrets, not repository files or database plaintext.
7. Payment processing remains disabled. No route or database role may mark an order paid.

## Role separation to implement after host confirms new database owner

- `mahgold_owner`: owns new database/schema and runs reviewed migrations only; not used by Node.
- `mahgold_api`: LOGIN role used by Node pool; no ownership and no DDL.
- Optional `mahgold_backup`: only the minimum read/backup capability required by the host's supported pg_dump procedure.
- Do not reuse the existing cPanel roles or inherited memberships identified in the host inspection.
- Keep PostgreSQL listening on localhost only; confirm host firewall still blocks public 5432.
- Node pool max 10 initially; connection budget is shared server-wide.

## API authorization requirements

- Public read: active products, active categories, approved market quote, public site content, public store settings.
- Customer: own profile, own cart, own order reads and order status history.
- Admin: product/category/content/settings/order management after server-side role check.
- Financial product pricing, market quote overrides, provider settings, admin creation and order lifecycle changes require a fresh step-up/MFA proof with short expiry and one-time use.
- Admin creation is a separate owner-controlled bootstrap operation; no self-registration or public endpoint can grant admin.
- Customer registration always creates role=customer. Role changes are never accepted from customer profile endpoints.
- Rate-limit OTP issuance and verification by destination, IP digest and account; enforce expiry, cooldown, bounded attempts, single use and generic responses to prevent account enumeration.
- Cookie: Secure, HttpOnly, SameSite=Lax (or stricter where compatible), narrow Path, short-lived session and server-side revocation. Do not store bearer tokens in localStorage.
- Validate CORS to exact storefront/admin origins; no wildcard credentials.
- Validate request body size, types, allow-lists and content; add CSRF protection for cookie-authenticated state-changing requests.
- Log security events without OTP values, session tokens, full payment credentials, or unnecessary personal data.

## Order invariants

- Allowed transitions only:
  - pending -> awaiting_payment, cancelled, payment_failed
  - awaiting_payment -> cancelled, payment_failed
  - paid -> processing
  - processing -> shipped
  - shipped -> completed
- The database must reject `status='paid'` unconditionally while payments are disabled, regardless of API role or caller.
- The API calculates prices from trusted database product/quote data inside a transaction. It ignores client totals and prices.
- Use an idempotency key and request fingerprint; same key + same request returns the original response, same key + different request is rejected.
- Reserve stock atomically; expired/released reservations do not count as available stock. Release on cancellation/payment_failed.
- Insert order, item snapshots, reservations and first status event in one transaction.
- No order/test data is imported at migration time.

## Deployment gates

- Create a new empty staging DB and role; do not touch current DB roles or database.
- Apply reviewed DDL only to staging.
- Install least-privilege grants only after confirming exact role/database names and ownership.
- Test direct API role attempts to DDL, TRUNCATE, access private OTP/session tables beyond required paths, and set paid status.
- Test all valid/invalid status transitions and concurrency/idempotency.
- Verify API cannot connect from public internet and PostgreSQL port 5432 remains blocked externally.
- Verify daily encrypted backup plus off-host copy and restore test.
- Production cutover requires owner approval and a tested rollback plan.
