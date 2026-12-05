# AUDIT.DBROLE.1 — Database least privilege and runtime security

Status: **applied on local staging 2026-12-05** (user-approved), not committed. Production: not applied (§9). Rollout record, test results and rollback state: Caisty-Pos `docs/STAGING.CHECKPOINT.3.md`, "AUDIT.DBROLE.1 — local staging rollout". Local deviation from §6 step 5 (user decision): the old API container was kept stopped as `caisty-cloud-api-pre-dbrole1`, which preserves its historical log; the replacement container gets only the `caisty_app` URL. Do not `docker compose up` cloud-api until OPS.LOG.1.
The scripts in this folder were dry-run only against a disposable `postgres:16-alpine` container with `--network none`, loaded with a schema-only dump of local staging. That container has been removed.

## 1. Findings (local staging)

| # | Finding | Severity |
|---|---|---|
| F1 | One role, `caisty`, is used for everything. It is SUPERUSER, CREATEROLE, CREATEDB, REPLICATION and BYPASSRLS. The API runtime, migrations, tests and psql all use it. | High |
| F2 | `caisty` owns all 49 tables, 149 indexes and both trigger functions. The runtime role can therefore DISABLE TRIGGER, DROP, TRUNCATE, or `SET session_replication_role = replica` and bypass `employee_auth_events` append-only protection. | High |
| F3 | `docker-compose.yml` (tracked since d342119) contains the DB password, the full `DATABASE_URL` and `JWT_SECRET` in plain text. The values are dev-only. | Medium (staging) / High if reused |
| F4 | Migrations are hand-run SQL files (`drizzle/NNN_*.sql`, `psql -1`). There is no tracking table, and the same superuser `DATABASE_URL` is used. `drizzle.config.ts` also reads `DATABASE_URL`. | Medium |
| F5 | The pg integration tests run inside the API container with `DATABASE_URL`. Their cleanup deletes `orgs`, which cascades into financial tables and the audit table, so tests need a privileged connection. | Info |
| F6 | `ON DELETE CASCADE` from `orgs`/`devices`/`employees` reaches the audit table and financial history. Referential actions run as the table owner, so **DELETE on `orgs` alone would erase audit rows** even without DELETE on `employee_auth_events`. The runtime role therefore gets no DELETE on `orgs`, `devices`, `customers`, `users` or `employees` (only `db/seed.ts` deletes them). | High (design) |
| F7 | The docker `json-file` log driver has no rotation. The `caisty-cloud-api` log is 261 MB and about 894k lines. | Medium |
| F8 | Historical license-key logging: see section 7. | Medium (staging) |
| F9 | `/debug/db/test` exposes column metadata, and is registered only when `NODE_ENV=development`. | Info |
| F10 | The public schema has PUBLIC USAGE (PG16 default, CREATE not granted). There are no sequences, views, RLS, event triggers, SECURITY DEFINER functions or extensions beyond plpgsql. | Info |

## 2. Role architecture

| Role | Login | Attributes | Purpose |
|---|---|---|---|
| `caisty` (bootstrap, existing) | yes | superuser | Break-glass and container init only. It is never in any app or tool configuration. Rotate its password at rollout. |
| `caisty_owner` | **no** | NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS | Owns all tables and functions; holds CREATE on `public`. |
| `caisty_migrator` | yes, limit 3 | same as owner; member of `caisty_owner` with SET only (`INHERIT FALSE`); `ALTER ROLE … SET role = caisty_owner` | Operator-only migrations. New objects are owned by `caisty_owner`. |
| `caisty_app` | yes, limit 25 | NOSUPERUSER, NOCREATEDB, NOCREATEROLE, NOREPLICATION, NOBYPASSRLS, NOINHERIT, **no memberships, owns nothing** | Cloud API runtime: table DML only; `idle_in_transaction_session_timeout=60s`. |

The database stays owned by `caisty`. This keeps the `public` schema (owner `pg_database_owner`) out of the owner role's hands, and `REASSIGN OWNED` is avoided because it would also move `caisty`/`postgres`.

## 3. Permission matrix for `caisty_app`

The matrix is derived from every `insert`/`update`/`delete`/`from`/`join`/`FOR UPDATE`/`onConflictDoUpdate` call site in `src/`. Excluded: tests, `db/seed.ts`, `scripts/`, and the untracked nested `lib/employees/employees/`. No dynamic table writes, raw DML, runtime DDL, LISTEN/NOTIFY or COPY exist. The only raw SQL is `SELECT 1`, `information_schema` (debug), and `pg_advisory_xact_lock` (needs no grant).

| Privileges | Tables |
|---|---|
| SELECT, INSERT, UPDATE (26) | admin_password_resets, admin_permissions, admin_users, business_profiles, catalog_categories, catalog_products, customers, devices, employee_credentials, employee_device_assignments, employee_sessions, employees, fiscal_configurations, idempotency_keys, licenses, notifications, org_station_counters, orgs, pos_channels, pos_orders, pos_receipts, pos_sale_payments, pos_shifts, pos_sync_batches, pos_sync_events, webhooks |
| SELECT, INSERT, UPDATE, DELETE (3) | employee_auth_attempts, portal_email_verifications, portal_password_resets |
| SELECT, INSERT, DELETE (5) | catalog_product_devices, employee_permission_overrides, invoices, pos_order_lines, subscriptions |
| SELECT, INSERT (12) | catalog_product_images, catalog_product_sources, customer_auth_providers, employee_management_events, license_events, organization_owners, payments, pos_receipt_events, pos_receipt_original_lines, support_messages, users, **employee_auth_events** |
| SELECT (3) | billing_customers, country_config, invoice_lines |

TRUNCATE, REFERENCES and TRIGGER are granted nowhere. There are no sequences today. Default privileges give `caisty_app` USAGE/SELECT on future sequences only: **a new table gets no DML automatically**. Each migration must state its own GRANT, and `04_verify.sql` plus `dbRole1.pg.integration.test.ts` fail on an uncovered table.

## 4. Files in this folder

| File | What it does |
|---|---|
| `00_preflight_readonly.sql` | Inventory of roles, owners, ACLs and triggers; lists tables missing from the matrix (must be 0). |
| `01_create_roles.sql` | Creates the three roles without passwords. Passwords are then set with psql `\password` (client-side SCRAM; nothing on disk or command line). |
| `02_transfer_ownership.sql` | Moves tables, sequences, views and functions in `public` to `caisty_owner`; grants CREATE on `public`. |
| `03_grants.sql` | Idempotent revoke-then-grant of the matrix, plus default privileges. |
| `04_verify.sql` | Attribute, ownership and coverage checks, and rolled-back live probes as `caisty_app`. |
| `../../src/db/__tests__/dbRole1.pg.integration.test.ts` | The same checks in vitest (14 tests). It skips until the roles exist. |

Dry-run result (disposable DB): 01–03 applied cleanly. Results as `caisty_app`:
- Allowed: INSERT and SELECT on the audit table; SELECT … FOR UPDATE on employees.
- Denied:
  - UPDATE, DELETE, TRUNCATE (audit table): *permission denied*
  - DISABLE TRIGGER, DROP: *must be owner*
  - `session_replication_role`: *permission denied to set parameter*
  - DELETE on `orgs` and on `pos_receipts`: *permission denied*
  - CREATE TABLE and replacing the trigger function: *permission denied for schema public*
- Memberships: none in owner or migrator.

Migrator: the session runs as `caisty_owner`; new tables are owned by `caisty_owner`; `session_replication_role` is denied. An owner-side org delete still cascades.

## 5. Configuration changes (proposed, not applied)

1. `docker-compose.yml`: replace the literals with variables from an untracked root `.env`. `.env*` is already gitignored except `.env.example`/`.env.production`, and a committed `.env.docker.example` would hold placeholders:
   - `POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:?}`
   - `DATABASE_URL: ${CAISTY_APP_DATABASE_URL:?}` (user `caisty_app`)
   - `JWT_SECRET: ${JWT_SECRET:?}`
   - `logging: { driver: json-file, options: { max-size: "20m", max-file: "5" } }` on both services
2. The API container gets **only** the `caisty_app` URL. No migrator or superuser URL is in its environment.
3. Migrations run as the migrator from the postgres container. Plan to add `MIGRATION_DATABASE_URL` to `drizzle.config.ts` (preferred over `DATABASE_URL`) and to `scripts/apply-migration-*.ts`, so tools never fall back to the runtime role:
   `docker exec -it caisty-postgres psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f /path/NNN.sql`
4. pg integration tests: pass a privileged URL only for the test run, without storing it in the container env (`docker exec -e DATABASE_URL=… caisty-cloud-api …`), using the bootstrap role on local staging only.
5. Migration template: every new table ends with its explicit `GRANT … TO caisty_app;` and a matrix entry in the test.
6. `apps/cloud-api/.env` (host runs): switch `DATABASE_URL` to `caisty_app`.

## 6. Rollout on local staging (after approval)

1. Preflight: `00_preflight_readonly.sql`; `git status` clean; gates false; lock OFF.
2. Backup: run `pg_dump -Fc -U caisty -d caisty -f /tmp/caisty-<date>-pre-dbrole1.dump` inside `caisty-postgres`. Then `docker cp` it to `Desktop\caisty-backups\`, and check it with `pg_restore -l` (count of TABLE DATA entries = 49). Also save `pg_dumpall --roles-only --no-role-passwords`.
3. Apply `01` → `\password caisty_app` / `\password caisty_migrator` → `02` → `03`. Each runs in its own `psql -1` transaction.
4. `04_verify.sql` and `dbRole1.pg.integration.test.ts`: all 14 must pass.
5. Write the secrets into the untracked `.env`, switch `DATABASE_URL` to `caisty_app`, add log rotation, and recreate `caisty-cloud-api` (**one restart**).
6. Regression:
   - API unit/inject suites;
   - all `*.pg.integration.test.ts` with the privileged test URL;
   - a short run of the pg suites with `caisty_app` to surface missing grants (expect failures only in fixture setup/cleanup, not in route code).
   - Browser on 5174: login, licensing, catalog sync, sale/order, receipt, refund (gates stay false), reports, employee management, unlock, logout.
   - Watch the API log for `permission denied`: any hit in route code is a missing grant. Fix it with a reviewed GRANT, never by restoring superuser.
7. Rotate the bootstrap `caisty` password (`\password caisty`) and the dev `JWT_SECRET`. The JWT rotation ends all sessions, so it is a separate approval.

**Rollback** (minutes, no data loss):
- Point `DATABASE_URL` back to the bootstrap role and recreate the API container.
- If needed, `ALTER TABLE/FUNCTION … OWNER TO caisty` (mirror of 02), then `DROP OWNED BY caisty_app, caisty_migrator; DROP ROLE caisty_app, caisty_migrator; REASSIGN OWNED BY caisty_owner TO caisty; DROP OWNED BY caisty_owner; DROP ROLE caisty_owner;`
- Last resort: `pg_restore --clean` from the pre-dbrole1 dump. This loses writes made after the backup.

## 7. Historical license-key logging (F8)

The values were counted, classified and hashed in memory; none were printed or stored. Before the AUDIT.LOGIN.1 restart (2026-12-05 09:28 UTC), `POST /pos/employees/login` logged the request body with only the PIN redacted.

- Exposure: **44 log entries, 1 distinct license key** (the local staging device's), from 2026-12-04 01:41 to 2026-12-05 ≈09:28 UTC. All are in the `caisty-cloud-api` docker json log on this machine (bound to 127.0.0.1, not shipped anywhere).
- Since the restart: 6 entries, all `"licenseKey":"[redacted]"`.
- No other route logs request bodies containing license keys. `billing.ts` logs a checkout body on error, and `pos-employee-management.ts` logs a redacted body.

Remediation proposal:
1. Clear the history: recreating `caisty-cloud-api` at rollout step 5 discards the old json log. This needs restart approval; until then, no copy of the log should be made.
2. Rotating the key is optional on staging (local-only, dev key). If wanted, reissue the license and re-activate the device under a separate approval, because it touches device activation.
3. Defence in depth: Fastify `logger.redact` paths covering `req.body.pin`, `*.licenseKey`, `*.password`, `*.token` and `req.headers.authorization`, plus a unit test. Also review the `billing.ts` error body log. This goes in a separate small code package.
4. Production: check whether any pre-fix build ever served `/pos/employees/login` there. If so, rotate the affected keys and purge the log store per its retention policy. This needs production access, which is not part of this package.

## 8. Risks

- **A grant missing from the matrix breaks a flow at runtime.** Mitigations: the matrix is code-derived, the full staging regression runs, the API log is watched for `permission denied`, and rollback takes one env change.
- **The owner/migrator credential can still disable triggers** (inherent to owners). It is operator-only and never in the API env. In production, add `log_statement = 'ddl'` (or pgaudit) and two-person approval.
- **Superuser remains for break-glass.** Its password must be rotated and stored outside the repo.
- **`DELETE` on `invoices`/`subscriptions`** remains for existing admin/portal routes (`invoices` cascades `invoice_lines`). Whether invoices should become non-deletable is a separate product decision.
- **ALTER TABLE OWNER takes brief ACCESS EXCLUSIVE locks.** Run it while POS traffic is idle.
- **Integration tests need a privileged URL**, which must never be configured in production.

- **Runtime isolation is incomplete on local staging.** The bootstrap superuser password and `JWT_SECRET` (in `docker-compose.yml`) and the payment/OAuth keys (in `apps/cloud-api/.env`) are readable inside the API container through the repository bind mount. The restricted role limits what the running API does, but a compromised process could read those credentials. This is tracked as SECURITY.SECRETS.1.
- **Practical acceptance is still pending:** a real POS sale and refund through the UI against `caisty_app`, native Desktop, and offline.

## 9. Production rollout proposal (separate approval; no production access in this package)

1. Inventory the production roles and owners with `00` (read-only). Compare the table list with the matrix; production may be behind (048 not yet released).
2. Release order: migration 048 → `01`–`03` in a maintenance window → `04` → switch the runtime secret in the hosting secret store (not compose literals) → rolling restart.
3. Production credentials are generated in and kept only in the secret manager; they differ from staging; the runtime role has no migration URL.
4. Enable DDL statement logging, log rotation and retention, and Fastify redact paths. Settle the license-key exposure check from section 7.
5. Rollback: the same steps as staging, with a verified backup taken immediately before.
