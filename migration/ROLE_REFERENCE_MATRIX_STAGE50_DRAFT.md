# Stage 50 — Complete role-reference matrix (read-only audit)

Date: 2026-12-04
Branch: `mahgold-independent-backend-migration`
Audited branch head before this report: `9771aab7eedd15937a28a2e32635cfc25276b940`

## Scope

All 18 SQL migration files from `004` through `021` were fetched from the active branch and scanned for literal owner transfers and runtime grants/revokes. No database was contacted and no migration was executed.

## Exact reference counts

| Migration | OWNER TO mahgold_owner | GRANT/REVOKE mentioning mahgold_api |
|---|---:|---:|
| 004_customer_business_functions | 5 | 9 |
| 005_customer_checkout | 1 | 2 |
| 006_guest_checkout | 1 | 2 |
| 007_admin_order_status | 1 | 2 |
| 008_reservation_expiry_worker | 1 | 2 |
| 009_admin_reservation_release | 2 | 4 |
| 010_reservation_terminal_semantics | 2 | 4 |
| 011_inventory_reconciliation | 3 | 4 |
| 012_admin_product_mutations | 2 | 3 |
| 013_admin_category_mutations | 2 | 3 |
| 014_talasanj_quote_persistence | 2 | 3 |
| 015_admin_site_content | 2 | 3 |
| 016_media_upload_audit | 2 | 3 |
| 017_admin_public_store_settings | 2 | 3 |
| 018_public_media_read | 1 | 1 |
| 019_media_admin_lifecycle | 5 | 9 |
| 020_admin_order_list | 1 | 2 |
| 021_admin_login_credentials | 1 | 2 |
| **Total** | **36** | **61** |

This confirms the role-name dependency is distributed across every migration in the 004–021 chain. A one-file substitution or a simple text replacement is not a safe remediation.

## Compatibility decision

Known host names:
- Database owner: `mahgoldi_mahgold_stage`
- API runtime: `mahgoldi_mahgold_api`
- Reported phpPgAdmin login: `mahgoldi`

The intended owner contract in Migration 003 is a dedicated `NOLOGIN`, non-privileged owner. The database-owner role's `rolcanlogin` state and the migration principal's effective membership/ability to assume it have not yet been established by a successful complete live preflight.

Therefore this report deliberately does **not** rewrite the 36 owner transfers or 61 runtime grants/revokes. Mapping the cPanel database-owner login directly to the security owner without proving it satisfies the owner contract would weaken the security boundary. The runtime role must remain separate and must not own application objects.

## Next safe engineering step

1. Obtain the complete read-only role preflight result from the actual Stage connection.
2. If the host owner is already a suitable NOLOGIN role and the migration principal can assume it, define one explicit role mapping and update the full 003–021 chain, CI fixtures, and assertions in a single reviewed change.
3. If not, provision a dedicated NOLOGIN owner through the hosting provider or select a host-supported ownership model without granting owner membership to the API runtime.
4. Test the exact host-role names and privilege boundaries in PostgreSQL 13.23 before any Stage migration is considered.

## Safety boundary

No Stage or Production SQL was executed. No customer/order/payment data was changed. The main branch and published storefront were not modified.
