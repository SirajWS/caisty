-- AUDIT.DBROLE.1 — step 2: move object ownership from the superuser to caisty_owner.
-- NOT APPLIED. Needs approval and a fresh backup first.
--   psql -X -1 -v ON_ERROR_STOP=1 -d caisty -f 02_transfer_ownership.sql
-- REASSIGN OWNED is deliberately NOT used: it would also move the databases
-- "caisty" and "postgres". The database stays owned by the bootstrap superuser, so
-- the public schema (owner pg_database_owner) does not become caisty_owner's.
-- Indexes follow their tables. There are no sequences or views today; the loop
-- covers them anyway.

GRANT CREATE ON SCHEMA public TO caisty_owner;

DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
      AND pg_get_userbyid(c.relowner) <> 'caisty_owner'
  LOOP
    EXECUTE format(
      CASE r.relkind WHEN 'S' THEN 'ALTER SEQUENCE public.%I OWNER TO caisty_owner'
                     WHEN 'v' THEN 'ALTER VIEW public.%I OWNER TO caisty_owner'
                     WHEN 'm' THEN 'ALTER MATERIALIZED VIEW public.%I OWNER TO caisty_owner'
                     WHEN 'f' THEN 'ALTER FOREIGN TABLE public.%I OWNER TO caisty_owner'
                     ELSE 'ALTER TABLE public.%I OWNER TO caisty_owner' END, r.relname);
  END LOOP;
  FOR r IN
    SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND pg_get_userbyid(p.proowner) <> 'caisty_owner'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO caisty_owner', r.sig);
  END LOOP;
END $$;
