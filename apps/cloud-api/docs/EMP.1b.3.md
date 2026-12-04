# EMP.1b.3 — Employee Management API, Directory & Security Hardening

Cloud-only. **No frontend. Migrations not applied to shared staging DB.**

## Authorization architecture

| Actor | How verified | May manage employees? |
|---|---|---|
| Portal merchant-owner | JWT + reload `customers` (`id`, `orgId`, `portalStatus=active`) | Yes — durable owner path |
| POS device alone | `authenticatePosDevice` | Directory only |
| Employee CASHIER / MANAGER session | EMP.1b.2 session | No management |
| Employee ADMIN session | EMP.1b.2 session | Operational only in future POS; **not** merchant-owner |
| Platform admin | Admin JWT | Out of scope here |

**Limitation:** Portal has no separate owner/staff role table. Merchant-owner = active portal customer bound to the org. Multiple portal customers per org are schema-possible; each active bound customer is treated as merchant-owner for that org.

## Bootstrap & recovery

1. First employee ADMIN is created by verified merchant-owner (`POST /portal/employees` with `role=ADMIN`).
2. No circular dependency on existing employee ADMIN.
3. **Last-admin policy:** employee-admin actors cannot deactivate/demote the last active employee ADMIN. Merchant-owner may. Recovery is always via Portal merchant-owner.
4. Reactivation never restores revoked sessions — fresh PIN login required.

## Merchant-owner required operations

Even if a future POS employee session holds `employees.manage`:

- Create ADMIN
- Assign ADMIN role
- Reset ADMIN PIN
- Bootstrap first ADMIN

Cashier/manager edits and non-admin PIN resets may later use employee-admin + `employees.manage` via the **same** `employeeManagementService` (no duplicated business logic). EMP.1b.3 ships Portal merchant-owner routes only for management writes.

## Endpoints

Portal (merchant-owner):

- `GET /portal/employees` — list/search/filter/paginate
- `POST /portal/employees` — create + initial PIN (atomic)
- `GET /portal/employees/:id`
- `PATCH /portal/employees/:id`
- `POST /portal/employees/:id/deactivate`
- `POST /portal/employees/:id/reactivate`
- `POST /portal/employees/:id/reset-pin`
- `PUT /portal/employees/:id/permissions`

POS (device-authorized):

- `GET /pos/employees/directory` — active employees `{id, displayName, role}` only
- Existing login/session/logout unchanged (atomic switch + persistent rate limit)

## PIN policy (admin reset)

Same as EMP.1b.2: **4–8 numeric digits**, bcrypt, rotation revokes all sessions for that employee in the same transaction. Never returns existing PIN or hash.

## Persistent rate limiting

`employee_auth_attempts` is the durable source of truth (with in-memory mirror).

- Per known employee+device: 5 / 15 min → 15 min lockout
- Device-wide (including unknown employee IDs): 20 / 15 min
- Unknown IDs do **not** create per-employee rows (bounded storage)
- Migration `045` adds partial unique indexes for null-employee device buckets
- Cleanup helper removes expired unlocked rows

## Concurrent session switching

`issueSessionAtomic`: single DB transaction takes `pg_advisory_xact_lock` on the device id, revokes all active sessions on the device, then inserts the new session. Independent sessions on other devices preserved. No device activation. (EMP.1b.4 verified concurrent logins leave exactly one active session per device.)

## Audit

Table `employee_management_events` — actor type (`merchant_owner` | `employee_admin`), actor id, org, target employee, action, sanitized metadata. No PINs/hashes/JWTs/license keys.

## Migrations

Preserve 043 + 044. Additive `045_employee_management.sql`. Verify on disposable DB only. Staging apply deferred to EMP.1b.4.

## Feature gates

Remain FALSE: `POS_CHECKOUT_INCLUSIVE_VAT_READY`, `CLOUD_POS_REFUND_READY`, `VITE_CLOUD_POS_REFUND_READY`.
