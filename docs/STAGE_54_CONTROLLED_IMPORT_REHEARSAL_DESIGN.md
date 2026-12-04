# Stage 54 — Controlled Import Rehearsal Design

Date: 4 December 2026  
Branch: `mahgold-independent-backend-migration`  
Status: **design and safety gates recorded; no import executed**

## Objective

Define a repeatable, fail-closed rehearsal for importing only approved Mahgold business data into a newly created, disposable PostgreSQL 13 database. This stage does not authorize access to the live Supabase project, production hosting, private media, or customer/order data.

## Scope allow-list

Only these five datasets may enter the rehearsal:

- `categories`
- `products`
- `market_quotes`
- `store_settings`
- `site_content`

The import must preserve source values and stable identifiers. Price fields are copied verbatim; no pricing formula, quote refresh, rounding, recalculation, or provider call is permitted during import.

## Hard exclusions

Reject an export containing any order or identity/security dataset, including orders, order items, order status events, inventory reservations, audit records, app users, auth users, sessions, OTPs, MFA factors, recovery codes, guest scopes, carts, or rate-limit state. Unknown tables must fail the entire run. No partial acceptance.

Payment remains disabled. No order rows are imported or created.

## Required execution protocol

1. Obtain a separately authorized, sanitized source export containing only the five allow-listed datasets. No source credentials or secrets may be embedded in the export or repository.
2. Validate the export manifest before opening a destination transaction: exact dataset allow-list, schema/version marker, row counts, duplicate primary keys, required columns, data types, and maximum payload limits.
3. Create a fresh disposable PostgreSQL 13 database/schema in CI. Never point the rehearsal at a host, Supabase, Cloudflare, or production connection string.
4. Apply the reviewed PostgreSQL 13 draft schema in that disposable database only.
5. Import in one transaction, in dependency order: categories, products, market_quotes, store_settings, site_content. Preserve source UUID/integer IDs. For `market_quotes.id`, use `OVERRIDING SYSTEM VALUE` because the destination column is GENERATED ALWAYS identity.
6. Synchronize the market_quotes identity sequence after explicit ID insertion. The next generated value must be greater than the maximum imported ID; empty-table behavior must also be tested.
7. Verify row counts, primary-key uniqueness, constraints, foreign keys, singleton rows, and exact value parity. JSONB comparison must be semantic with respect to object-key order while preserving value and type distinctions.
8. Run the same import a second time only against a reset disposable target, or prove that a second execution is rejected before mutation. Do not silently overwrite an existing destination.
9. Inject failures at each import phase and prove transaction rollback leaves zero partially imported rows.
10. Emit a redacted report containing dataset counts and mismatch categories only. Never log customer information, tokens, credentials, or full content payloads.

## PostgreSQL 13 identity rehearsal requirements

The isolated test must cover:
- explicit identity insertion with `OVERRIDING SYSTEM VALUE`;
- preservation of non-contiguous source IDs;
- sequence synchronization after import;
- generated insert after synchronization produces an ID above the imported maximum;
- empty source table sequence behavior;
- rollback after identity insertion does not leave a partially imported dataset.

## Mapping blockers to resolve before writing the importer

The current draft schema is not yet a proven byte-for-byte representation of the source. In particular:
- source column names, nullability, defaults, generated columns, numeric precision, JSON shapes, and FK semantics must be compared from an authorized export;
- destination `products.category` is currently text with a CHECK constraint, while the intended category relationship and source representation must be verified before mapping;
- source `market_quotes` uses an ALWAYS identity and therefore requires explicit identity handling;
- source media URLs must be inventoried separately; this stage may validate references/manifests but must not copy media objects;
- site-content nested URLs and references need a deterministic inventory before any URL rewriting.

Do not infer a mapping from the old planning inventory (21 products, 6 categories, 7 quotes, one settings row, one content row). Those figures are not a fresh source export and are not an import fixture.

## Exit criteria

Stage 54 implementation can proceed only when:
- a sanitized, authorized source export is available, or fully synthetic fixtures are used for the importer mechanics;
- the destination schema mapping is explicit and reviewed;
- PostgreSQL 13 CI proves identity handling, constraints, rollback, and idempotency behavior;
- the importer is isolated from all production endpoints and secrets.

A successful synthetic rehearsal is not evidence that real data was migrated. Actual data import, media transfer, host restore, and cutover remain separate gated activities requiring explicit authorization.

## Safety result

No Supabase export was requested or read. No production or staging host was contacted. No database was created or modified. No media was copied. No credentials, secrets, customer records, orders, or payment data were accessed. This document is a design gate, not a completed migration.
