# EMP.1b.1 — Employee Data Model & Permission Foundation

Cloud-only foundation. **No login endpoints. No POS changes. Migration not applied to staging DB in this package.**

## Separation

| Concept | Table / mechanism | Seat impact |
|---|---|---|
| Commercial license | `licenses` + `subscriptions` | Defines `max_devices` |
| Activated device | `devices` bind/approve | Consumes seat when active/blocked |
| Station code | `devices.station_code` (1 per device) | None |
| Employee | `employees` | **None** |
| Credential | `employee_credentials` | **None** |
| Permission override | `employee_permission_overrides` | **None** |

## Roles

`CASHIER` | `MANAGER` | `ADMIN` (merchant-only). Unknown roles fail closed. Merchant ADMIN ≠ platform admin.

## Permissions

Registry and resolution: `src/lib/employees/employeePermissions.ts`.

- Default deny; inactive denied; cross-org denied.
- Cashier refunds off by default; overridable allow/deny for a limited set.
- `employees.manage`, `permissions.manage`, `terminal.manage`, `cloud.manage`, `system.manage` are role-locked (ADMIN defaults), not overridable.

## Credential prep

PIN hashes only (`bcrypt`, 12 rounds). Never migrate local plaintext POS PINs. Public employee DTOs exclude hashes.

## EMP.1b.2

Implemented in this Cloud tree — see `docs/EMP.1b.2.md`.

Employee session: `{ sessionId, orgId, employeeId, deviceId, issuedAt, expiresAt, revokedAt }`.

Requires existing authorized device; must **not** call device bind/approve/license issue.

## Attribution (later EMP)

New records may eventually store org / device / station / employee / shift / transaction / receipt independently. No historical backfill in EMP.1b.1.

## Migration

`drizzle/043_employees_foundation.sql` — additive. Apply only in an isolated disposable database until explicitly authorized for staging.
