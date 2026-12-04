# EMP.1b.4 — Local Staging Migration & Employee API Integration Verification

## Local environment

| Item | Verified value |
|---|---|
| Cloud branch / HEAD | `staging` / `8e72b6ba…` |
| POS branch / HEAD | `staging` / `c257b633…` (read-only, clean) |
| Postgres container | `caisty-postgres` (postgres:16-alpine) |
| Postgres version | 16.14 |
| Database | `caisty` |
| Compose bind | `127.0.0.1:5432:5432` (host TCP was unavailable during this run; API uses Docker network) |
| API | `http://127.0.0.1:3333` — health `ok`, database connected |
| Migration mechanism | Manual additive SQL (no drizzle journal table) |

Proven local/non-production via compose `127.0.0.1` publish intent + container name + DB name `caisty`.

## Backup

| Field | Value |
|---|---|
| Path | `C:\Users\LenovoT560\AppData\Local\CaistyBackups\caisty_staging_emp1b4_20261203_042452.dump` |
| Format | PostgreSQL custom (`-Fc`) |
| Size | 862141 bytes |
| SHA-256 | `182CF49C8AA6C403F4FCA7280EF854B633DE044AB54D4A970A955A5E6BF53109` |
| `pg_restore --list` | Valid (TOC entries present, PG 16.14) |
| Restore verify | Restored into disposable `caisty_emp1b4_restore_verify` (orgs=4, receipts=181, devices=21) then dropped |

Outside Git tree. Credentials not recorded here.

## Migration SQL review

Authorized only:

1. `043_employees_foundation.sql` — employees, credentials, permission_overrides  
2. `044_employee_sessions.sql` — sessions, auth_attempts  
3. `045_employee_management.sql` — audit events + partial unique indexes for auth attempts  

All additive. No financial/license/station/receipt mutations. No other migrations applied.

## Migration execution (local staging `caisty`)

| Migration | Result |
|---|---|
| 043 | BEGIN…COMMIT OK |
| 044 | BEGIN…COMMIT OK |
| 045 | BEGIN…COMMIT OK |

Post-schema: all six employee tables present; **0** rows (no seeded employees/credentials).

## Integrity inventory

Pre → post (unchanged except live heartbeats):

| Table | Pre | Post |
|---|---:|---:|
| orgs | 4 | 4 |
| customers | 6 | 6 |
| subscriptions | 2 | 2 |
| licenses | 5 | 5 |
| devices | 21 | 21 |
| catalog_products | 14 | 14 |
| catalog_categories | 4 | 4 |
| pos_receipts | 181 | 181 |
| pos_receipt_original_lines | 7 | 7 |
| pos_orders | 462 | 462 |
| pos_order_lines | 1118 | 1118 |
| pos_receipt_events | 8 | 8 |
| pos_shifts | 4 | 4 |
| pos_sale_payments | 284 | 284 |
| pos_sync_batches | 955 | 955 |
| pos_sync_events | 795 | 795 |
| license_events | 10676 | 10677+ | 

`license_events` increased due to concurrent POS **heartbeat** events during the window (not migration writes).

Fingerprints unchanged:

- receipts_fp = `651210b48d5eb0e5a7f9787f8da3a572`
- devices_fp = `2a5a15025ab9f8c158f18f0a7e23389c`

Device seats: active=6, released=14, rejected=1. Licenses: business×1 active, pro×4 active.

## API runtime

After `docker compose restart cloud-api` (postgres untouched):

- `GET /health` → ok / database connected  
- `GET /pos/employees/directory` → 400 deviceId/licenseKey required (route live)  
- `GET /portal/employees` → 401 TOKEN_MISSING (route live)  
- `GET /pos/config` → 400 device auth required (unchanged)

## Disposable integration verification

Database: `caisty_emp1b4_itest` (restored pre-migration backup + 043/044/045), then dropped.

Script: `scripts/emp1b4-integration.ts` (isolated org/customer/license/devices; no permanent staging merchant employees).

**Result: 30 passed / 0 failed.**

Covered: merchant-owner bootstrap, inactive/cross-org denial, CRUD-ish create/list/search/overrides, directory isolation, login/session/replay/switch/multi-device, PIN rotate, deactivate/reactivate, persistent rate limit, unknown-ID device bucket, audit sanitization, seats unchanged, employee≠platform admin.

### Concurrency finding and fix

Initial concurrent same-device logins produced **2 active sessions** (transaction alone insufficient under READ COMMITTED).

**Fix (application):** `pg_advisory_xact_lock(hashtextextended(device_id))` inside `issueSessionAtomic` before revoke+insert. Re-test: **active=1**. Recommended follow-up: unique partial index on active `device_id` (requires future authorized migration; not applied in EMP.1b.4).

## Merchant-owner limitation (release risk)

Staging (and restored copy) has **orgs with multiple active Portal customers** (observed `orgs_with_gt1_customer≥1`, including one org with 3 customers). Current EMP.1b.3 model treats each active bound Portal customer as merchant-owner. This can permit unintended shared administrative employee management until an explicit owner/staff model exists. **Release blocker for production; documented, not silently expanded.**

## License / financial

Employee ops did not change license/device seat policy. Financial gates remain FALSE. No sales/refunds executed.

## Remaining limitations

- Host `127.0.0.1:5432` was not accepting TCP during this run (container PortBindings set but not published); host tools used `docker exec` / Docker network.  
- No permanent staging employee fixtures created.  
- Unique DB constraint for single active session per device not yet migrated.  
- Multi Portal customers per org = merchant-owner ambiguity.

## EMP.1c POS contracts

1. `GET /pos/employees/directory?deviceId&licenseKey` → `{ ok, employees:[{id,displayName,role}], deviceId }`  
2. `POST /pos/employees/login` `{ deviceId, licenseKey, employeeId, pin }` → session JWT + public employee + permissions  
3. `GET /pos/employees/session` + Bearer employee JWT  
4. `POST /pos/employees/logout`  
5. Portal merchant-owner CRUD under `/portal/employees*` for admin bootstrap  
6. Never cache PIN hashes on POS; never treat directory as authentication  
7. Same-device switch is server-enforced; do not activate devices on switch  
