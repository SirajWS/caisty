# EMP.1b.2 — Employee Authentication & Session Security

Cloud-only. **POS read-only. Migrations not applied to shared staging DB in this package.**

## Login contract

`POST /pos/employees/login`

Requires:

1. Valid POS device authorization (`deviceId` + `licenseKey` via `authenticatePosDevice`)
2. Active commercial license + authorized device (existing policy)
3. Organization from device context (never client-claimed)
4. Explicit `employeeId` belonging to that org, status `active`
5. Correct personal PIN (bcrypt verify)

Generic `AUTH_FAILED` responses reduce employee enumeration. PINs are redacted from request logs.

Also:

- `GET /pos/employees/session` — current session + effective permissions
- `POST /pos/employees/logout` — revoke this device’s employee session only

## PIN policy

Recommended commercial POS PIN: **4–8 numeric digits**. Absolute input ceiling 32. Low entropy → mandatory online rate limiting. No plaintext persistence, no production seed PINs, no local plaintext migration.

## Brute-force protection

In-memory limiter keyed by authenticated `(orgId, employeeId, deviceId)` plus device-wide counter.

| Knob | Default |
|---|---|
| Window | 15 minutes |
| Max failures / employee+device | 5 |
| Lockout | 15 minutes |
| Device-wide max failures | 20 |

**Restart / multi-instance:** EMP.1b.3 wires `employee_auth_attempts` as durable source of truth (with in-memory mirror). See `docs/EMP.1b.3.md`.

## Session model

Table `employee_sessions`: `id`, `org_id`, `employee_id`, `device_id`, `created_at`, `issued_at`, `expires_at`, `revoked_at`, `revocation_reason`, `token_hash`.

Session ≠ employee ≠ device. Sessions are device+org bound. Creation never consumes seats.

## Token architecture

**Typed JWT** (`typ=pos_employee_session`, aud=`caisty-pos-employee`, iss=`caisty-cloud`) **plus** server-side session row.

Bearer binding: `token_hash = SHA-256(jwt)`.

Justification: smallest approach compatible with existing JWT grants; enables revocation/expiration/employee-status checks without opaque opaque-token plumbing; cannot be accepted as portal/admin/refund/catalog tokens (`typ` / payload checks).

Default TTL: **12h** (configurable `EMPLOYEE_SESSION_TTL_SECONDS`, max 24h). No sliding inactivity renewal in EMP.1b.2 — reauthenticate after expiry. Documented for EMP.1b.3 POS UX.

## Authorization middleware

`authorizeEmployeeSession` verifies device context, JWT, DB session, hash bind, org/device, employee active, credential rotation/revocation, expiration, revocation, and optional permission from EMP.1b.1 registry. Unknown permissions fail closed. **Not attached to financial execution routes in this package.**

## Logout / switch / revocation

- Login revokes other active sessions **on the same device** (`employee_switch`) — enables POS switching without device activation.
- Same employee may hold independent sessions on other authorized org devices (no global single-session eviction).
- Logout revokes only the presented session; license/device/station unchanged.
- Deactivation / credential rotation / device loss of authorization / license failure block subsequent protected requests.
- Permission changes resolved fresh each request (not frozen in JWT).

## Offline boundary

No insecure local PIN fallback. No PIN hashes in localStorage. Offline auth **not** implemented. Expired/unverifiable sessions must not authorize financial refunds. Offline sales/Outbox remain unchanged here; POS integration packages must keep Cloud employee session as the online authority.

## Migrations

- Preserve `043_employees_foundation.sql`
- Additive `044_employee_sessions.sql` (`employee_sessions`, `employee_auth_attempts`)
- Verify together only on an isolated disposable database — **not** shared staging.

## Feature gates

All financial gates remain FALSE:

- `POS_CHECKOUT_INCLUSIVE_VAT_READY`
- `CLOUD_POS_REFUND_READY`
- `VITE_CLOUD_POS_REFUND_READY`
