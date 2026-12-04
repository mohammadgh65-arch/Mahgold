# Mahgold Stage API — Host Environment Contract

Status: source-derived configuration contract; values intentionally omitted.
Target application: `migration/api-v2/app.js`.
Target database: `mahgoldi_mahgold_stage` on PostgreSQL 13.23.
Production and the published storefront are out of scope.

## 1. Required for the API process to start

| Variable | Requirement | Purpose / safety |
|---|---|---|
| `DATABASE_URL` | Required | PostgreSQL connection for runtime role `mahgoldi_mahgold_api`; must target only the isolated Stage database. Never use an owner or superuser connection here. |
| `OTP_HMAC_SECRET` | Required, at least 32 bytes | HMAC digest for customer/admin OTP challenges. |
| `RATE_HMAC_SECRET` | Required, at least 32 bytes; independent of OTP key | HMAC digests for rate-limit/IP/CSRF metadata. |
| `MFA_ENCRYPTION_KEY` | Required; Base64 decoding to exactly 32 bytes | AES-256-GCM encryption key for administrator TOTP seeds. |
| `RECOVERY_HMAC_SECRET` | Required, at least 32 bytes; independent key | HMAC digests for administrator recovery codes. |
| `PORT` | Host-provided | cPanel/Passenger listening port. Do not hardcode a public port. |
| `NODE_ENV` | Set to `production` on host | Runtime environment marker. |

The current entrypoint constructs customer authentication and administrator MFA routers unconditionally. Therefore the four cryptographic secrets above are startup requirements even if OTP email delivery is not configured.

## 2. Browser origin and proxy policy

| Variable | Requirement | Purpose / safety |
|---|---|---|
| `ALLOWED_ORIGINS` | Explicit comma-separated HTTPS origins | Exact CORS allow-list; never use `*`. Only add the approved Stage storefront/admin origins after confirming which hostnames actually serve the Stage UI. |
| `TRUST_PROXY` | Keep unset/off for the Passenger deployment | Express proxy trust is not needed for client IP resolution. Do not enable it to silence `X-Forwarded-For` validation. |
| `MAHGOLD_TRUST_PASSENGER_IP_HEADER` | Optional; default off; set to `1` only after confirming the app is reached exclusively through cPanel Passenger and the Passenger header is present | Allows the server-only `!~Passenger-Client-Address` header to supply the client IP for OTP/MFA rate metadata. The application validates it as a single IPv4/IPv6 address. `X-Forwarded-For` remains ignored. If disabled or invalid, the direct socket peer is used. |

The Cloudflare Pages middleware requires a separate `MAHGOLD_API_ORIGIN` in the Pages Preview environment. It must point to a verified isolated Stage API origin, never to `https://api.mah-gold.ir` while that origin may be production-connected.

## 3. Optional integrations and feature gates

| Variable(s) | Effect |
|---|---|
| `RESEND_API_KEY` + `MAHGOLD_EMAIL_FROM` | Both must be present to enable customer/admin email OTP delivery. If either is absent, email delivery is unavailable. SMS delivery is not configured by this adapter. |
| `TALASANJ_KEY` + `TALASANJ_SYNC_SECRET` | Provider key and independent Bearer secret for the internal quote synchronization endpoint. Keep server-side only; never expose either to browser code. |
| `GUEST_SCOPE_HMAC_SECRET` | When present, mounts guest-scope and guest-business routes. Keep independent from all other HMAC keys. |
| `MAHGOLD_MEDIA_STORAGE_DIR` | Enables administrator media inventory/lifecycle routes and gallery UI. Do not set until a private, writable Stage storage directory is verified on the host. |
| `MAHGOLD_WEB_ROOT` | Required by the media upload pipeline to publish generated WebP objects. Do not set until the exact Stage web root is verified; never point it at the published storefront. |
| `MAHGOLD_MEDIA_PUBLIC_READ_ENABLED=1` | Enables public media reads only when `MAHGOLD_MEDIA_STORAGE_DIR` is also configured. Keep disabled until storage paths and access policy are validated. |

## 4. One-time administrator bootstrap variables

These are operational inputs for one-time scripts, not permanent API runtime configuration. Remove them from the execution environment after use.

### Initial administrator identity and password

- `ADMIN_BOOTSTRAP_DATABASE_URL`: privileged Stage connection. For the actual cPanel roles, authenticate as `mahgoldi` (or another explicitly authorized owner member), then the script assumes `mahgoldi_mahgold_stage`.
- `ADMIN_BOOTSTRAP_EMAIL`
- `ADMIN_BOOTSTRAP_FULL_NAME` (identity bootstrap only)
- `ADMIN_BOOTSTRAP_USERNAME` (password bootstrap only)
- `ADMIN_BOOTSTRAP_PASSWORD` (password bootstrap only; never store or send it in chat)

The scripts refuse databases whose names do not end in `_stage`, and refuse to create a second administrator or overwrite existing credentials.

### Google Authenticator MFA bootstrap

- `DATABASE_URL`: must point to the Stage database using the intended Stage runtime connection.
- `ADMIN_EMAIL`
- `MFA_ENCRYPTION_KEY`
- `RECOVERY_HMAC_SECRET`

The MFA bootstrap prints a one-time TOTP provisioning URI and recovery codes. These must never be copied into GitHub or chat. Existing active/recent factors are not replaced.

## 5. Confirmed cPanel Stage role mapping

| Purpose | Exact role | Attributes |
|---|---|---|
| Database/schema owner | `mahgoldi_mahgold_stage` | NOLOGIN; owner privileges |
| API runtime | `mahgoldi_mahgold_api` | LOGIN; no DDL/owner privileges |
| cPanel/phpPgAdmin login | `mahgoldi` | Can assume the owner role on Stage; not the API runtime role |

Do not use the historical generic fixture names `mahgold_owner` or `mahgold_api` in live cPanel connection strings or bootstrap commands.

## 6. Deployment gate

No environment values have been set or changed by this document. Before deployment:
1. Confirm the cPanel Node app is the isolated Stage app and its application root contains this exact API source.
2. Confirm `DATABASE_URL` targets only `mahgoldi_mahgold_stage` and authenticates as `mahgoldi_mahgold_api`.
3. Configure the required cryptographic secrets through the cPanel environment-variable interface; never commit them.
4. Configure optional mail, Talasanj, guest and media features only after their provider/path prerequisites are verified.
5. Check `/api/health` and `/api/ready` on the isolated Stage origin.
6. Verify runtime role restrictions and keep payment disabled.
7. Do not configure Cloudflare Pages `MAHGOLD_API_ORIGIN` until the isolated Stage API origin is independently verified.

Current evidence does not establish that this v2 source is installed in cPanel. The existing host application and its live environment must be reconciled before any restart or deployment.
