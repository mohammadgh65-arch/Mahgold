# Independent backend security design (PostgreSQL 13)

Status: security design and Stage role mapping updated from the operator-provided PostgreSQL 13.23 read-only preflight. No migration has been executed on Stage or Production.

## Trust boundaries

1. Browser/mobile clients call the Node API only. They never connect to PostgreSQL directly.
2. The API authenticates an opaque session cookie by digest lookup in `mahgold_private.auth_sessions`.
3. User identity and role are loaded from `app_users` on the server for every privileged request. Never accept user_id, role, admin=true, prices, stock, totals, or payment status from the browser as authority.
4. Database owner/migration credentials are never present in the Node runtime.
5. PostgreSQL 13 core `sha256(bytea)` and `gen_random_uuid()` are used; the migration has no `pgcrypto` extension dependency.
5. The runtime DB role receives only required DML on explicitly named tables and sequence usage. No ownership, superuser, CREATEDB, CREATEROLE, TRUNCATE, REFERENCES, TRIGGER, or schema CREATE.
6. OTP HMAC key, session signing material, provider credentials and MFA secrets are environment secrets, not repository files or database plaintext.
7. Payment processing remains disabled. No route or database role may mark an order paid.

## Verified cPanel Stage role mapping

- Owner/migration role: `mahgoldi_mahgold_stage`. The supplied PostgreSQL 13.23 preflight confirms it is the actual database owner, `NOLOGIN`, `NOSUPERUSER`, `NOCREATEDB`, `NOCREATEROLE`, and `NOREPLICATION`.
- Migration connection: `mahgoldi`. The preflight confirms direct membership in the owner role; `admin_option` is false and the grantor is `postgres`. PostgreSQL 13 role membership permits `SET ROLE`; the migration still must pass the explicit capability checks before DDL.
- Runtime role: `mahgoldi_mahgold_api`. The preflight confirms `LOGIN`, no elevated role attributes, no inherited memberships, no owner inheritance, and database CONNECT plus `public` USAGE without `public` CREATE.
- The API role is never a member of the owner role and never owns application objects.
- Do not rename, weaken, or alter the login capability of either cPanel role. No new alias roles are needed for this verified mapping.
- Optional `mahgold_backup`: only the minimum read/backup capability required by the host's supported pg_dump procedure.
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

- Confirm the Stage database is the intended empty migration target and inventory existing objects before applying DDL.
- Confirm the owner role has CREATE on the target database and both required schemas; the additional read-only check is `migration/000_stage_owner_ddl_preflight_read_only.sql`.
- Apply reviewed DDL only to Stage after the read-only capability and object-inventory gates pass.
- Test direct API role attempts to DDL, TRUNCATE, access private OTP/session tables beyond required paths, and set paid status.
- Test all valid/invalid status transitions and concurrency/idempotency.
- Verify API cannot connect from public internet and PostgreSQL port 5432 remains blocked externally.
- Verify daily encrypted backup plus off-host copy and restore test.
- Production cutover requires owner approval and a tested rollback plan.


## Draft PostgreSQL role and privilege implementation

File: `migration/003_runtime_privileges_pg13_DRAFT.sql` (review-only; not executed).

- Uses the verified cPanel roles `mahgoldi_mahgold_stage` (NOLOGIN owner) and `mahgoldi_mahgold_api` (LOGIN runtime); migrations 003–021, SQL regression fixtures/assertions, Node static assertions, and PostgreSQL integration tests are mapped to these exact names.
- Rejects missing roles, unsafe role attributes, and any direct role memberships granted to `mahgoldi_mahgold_api`.
- Transfers application tables, private tables, private schema and trigger functions to the non-login owner.
- Removes PUBLIC access to the private schema, revokes broad table/sequence grants, and removes PUBLIC EXECUTE from the trigger functions.
- Grants only the current authentication/MFA endpoints' required access plus SELECT on public storefront catalog/configuration tables.
- Does not grant DML on orders, order items, cart, or inventory until their transaction-safe business routes exist.
- Uses column-level privileges for `app_users`: the API cannot insert or update the `role` column. Customer registration SQL was changed to omit role and rely on the database default `customer`.
- Adds default privilege revocations for future tables, sequences and private functions created by `mahgoldi_mahgold_stage`.

A Node static regression test (`migration/api-v2/privileges.test.js`) asserts the customer-only role default, absence of runtime role write grants, absence of order/inventory DML grants, and private-function restrictions. These are source-level assertions, not a substitute for checking effective privileges with `has_table_privilege`, `has_column_privilege`, `has_function_privilege` and attempted SQL statements against PostgreSQL 13.

Remaining deployment gates: run `migration/000_stage_core_crypto_preflight_read_only.sql`, verify owner CREATE on `public` and `mahgold_private` with the additional read-only preflight, and inventory the target Stage objects before migration. PostgreSQL 13 core SHA-256 and UUID functions replace the former `pgcrypto` dependency; no extension installation or hosting-support request is required. CI run 47202034526 passed all 63 steps on PostgreSQL 13.23 with the cPanel-prefixed role names. This is isolated CI evidence only; no role, grant, function owner, or database object has been changed on the host or Production.
