-- AUDIT.DBROLE.1 — step 1: create the three roles. NOT APPLIED. Needs approval.
-- Run once as the bootstrap superuser, in one transaction:
--   psql -X -1 -v ON_ERROR_STOP=1 -d caisty -f 01_create_roles.sql
-- No password appears in this file or on any command line. The two LOGIN roles are
-- created without a password (they cannot log in yet); set the passwords afterwards
-- interactively with psql's \password, which sends only a SCRAM hash:
--   \password caisty_app
--   \password caisty_migrator
-- (password_encryption is already scram-sha-256.)

-- Owner of every schema object. Nobody logs in as it.
CREATE ROLE caisty_owner NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS NOINHERIT;

-- Runs migrations. Each session starts as caisty_owner, so new objects are owned by
-- caisty_owner, never by a login role. Used only by an operator, never by the API.
CREATE ROLE caisty_migrator LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  NOINHERIT CONNECTION LIMIT 3;
GRANT caisty_owner TO caisty_migrator WITH INHERIT FALSE, SET TRUE, ADMIN FALSE;
ALTER ROLE caisty_migrator SET role = 'caisty_owner';

-- Runtime role of the Cloud API: table DML from 03_grants.sql only, no memberships,
-- no ownership, no DDL. Pool max is 10; the limit leaves room for a dev-server reload.
CREATE ROLE caisty_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS
  NOINHERIT CONNECTION LIMIT 25;
ALTER ROLE caisty_app SET idle_in_transaction_session_timeout = '60s';
ALTER ROLE caisty_app SET search_path = public;
