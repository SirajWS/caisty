-- AUDIT.DBROLE.1 — step 4: verification. Runs as the bootstrap superuser.
-- Every probe that writes runs inside a transaction that is rolled back.
--   psql -X -v ON_ERROR_STOP=0 -d caisty -f 04_verify.sql
-- Expected: every "expect_denied" probe reports ERROR (permission denied /
-- must be owner); every "expect_ok" probe succeeds; the summary queries return
-- the values in their comments.

-- 1. Role attributes (expect: app and migrator f,f,f,f,f; owner cannot log in).
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls, rolcanlogin, rolinherit
FROM pg_roles WHERE rolname IN ('caisty_owner', 'caisty_migrator', 'caisty_app') ORDER BY 1;

-- 2. Memberships of caisty_app (expect 0 rows).
SELECT g.rolname FROM pg_auth_members m JOIN pg_roles g ON g.oid = m.roleid
WHERE m.member = 'caisty_app'::regrole;

-- 3. Objects owned by anyone but caisty_owner (expect 0 rows).
SELECT c.relname, pg_get_userbyid(c.relowner) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p','v','m','S','f') AND pg_get_userbyid(c.relowner) <> 'caisty_owner';

-- 4. Tables caisty_app cannot even SELECT (expect 0 rows: uncovered table).
SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r','p')
  AND NOT has_table_privilege('caisty_app', c.oid, 'SELECT');

-- 5. Audit table privileges (expect t,t,f,f,f,f,f).
SELECT has_table_privilege('caisty_app', 'employee_auth_events', 'SELECT')     AS sel,
       has_table_privilege('caisty_app', 'employee_auth_events', 'INSERT')     AS ins,
       has_table_privilege('caisty_app', 'employee_auth_events', 'UPDATE')     AS upd,
       has_table_privilege('caisty_app', 'employee_auth_events', 'DELETE')     AS del,
       has_table_privilege('caisty_app', 'employee_auth_events', 'TRUNCATE')   AS trunc,
       has_table_privilege('caisty_app', 'employee_auth_events', 'TRIGGER')    AS trig,
       has_table_privilege('caisty_app', 'employee_auth_events', 'REFERENCES') AS refs;

-- 6. Nobody but caisty_owner has TRUNCATE anywhere (expect 0 rows).
SELECT c.relname, r.rolname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
CROSS JOIN pg_roles r
WHERE n.nspname = 'public' AND c.relkind = 'r' AND r.rolname IN ('caisty_app', 'caisty_migrator')
  AND has_table_privilege(r.oid, c.oid, 'TRUNCATE');

-- 7. Live probes as caisty_app (each in its own rolled-back transaction).
\echo '--- expect_ok: insert into employee_auth_events'
BEGIN; SET LOCAL ROLE caisty_app;
INSERT INTO employee_auth_events (org_id, event_type, reason_code)
  SELECT id, 'LOGIN_FAILED', 'dbrole_probe' FROM orgs LIMIT 1;
ROLLBACK;
\echo '--- expect_denied: UPDATE employee_auth_events'
BEGIN; SET LOCAL ROLE caisty_app; UPDATE employee_auth_events SET reason_code = 'x' WHERE false; ROLLBACK;
\echo '--- expect_denied: DELETE employee_auth_events'
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM employee_auth_events WHERE false; ROLLBACK;
\echo '--- expect_denied: TRUNCATE employee_auth_events'
BEGIN; SET LOCAL ROLE caisty_app; TRUNCATE employee_auth_events; ROLLBACK;
\echo '--- expect_denied: DISABLE TRIGGER'
BEGIN; SET LOCAL ROLE caisty_app; ALTER TABLE employee_auth_events DISABLE TRIGGER trg_employee_auth_events_append_only; ROLLBACK;
\echo '--- expect_denied: session_replication_role'
BEGIN; SET LOCAL ROLE caisty_app; SET LOCAL session_replication_role = replica; ROLLBACK;
\echo '--- expect_denied: DROP TABLE'
BEGIN; SET LOCAL ROLE caisty_app; DROP TABLE employee_auth_events; ROLLBACK;
\echo '--- expect_denied: DELETE FROM orgs (would cascade into audit and financial history)'
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM orgs WHERE false; ROLLBACK;
\echo '--- expect_denied: CREATE TABLE in public'
BEGIN; SET LOCAL ROLE caisty_app; CREATE TABLE dbrole_probe (id int); ROLLBACK;
\echo '--- expect_denied: CREATE FUNCTION / trigger replacement'
BEGIN; SET LOCAL ROLE caisty_app; CREATE OR REPLACE FUNCTION employee_auth_events_append_only() RETURNS trigger AS $f$ BEGIN RETURN OLD; END $f$ LANGUAGE plpgsql; ROLLBACK;
-- SET ROLE is checked against the session user (here the superuser), so a
-- SET ROLE probe proves nothing; check the membership graph instead (expect f,f).
SELECT pg_has_role('caisty_app', 'caisty_owner', 'MEMBER')    AS app_in_owner,
       pg_has_role('caisty_app', 'caisty_migrator', 'MEMBER') AS app_in_migrator;
\echo '--- expect_denied: DELETE FROM pos_receipts'
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM pos_receipts WHERE false; ROLLBACK;
\echo '--- expect_ok: SELECT FOR UPDATE on employees'
BEGIN; SET LOCAL ROLE caisty_app; SELECT id FROM employees LIMIT 1 FOR UPDATE; ROLLBACK;
