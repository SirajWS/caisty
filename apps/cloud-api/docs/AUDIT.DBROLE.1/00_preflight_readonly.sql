-- AUDIT.DBROLE.1 — preflight inventory (READ-ONLY).
-- Run as the current bootstrap superuser before any change:
--   psql -X -v ON_ERROR_STOP=1 -c "SET default_transaction_read_only = on" -f 00_preflight_readonly.sql
-- Expected on local staging (2026-12-05): one role "caisty" (superuser), 49 tables,
-- 2 functions, all owned by "caisty", no sequences, no explicit ACLs.

SELECT version();

SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolreplication, rolbypassrls,
       rolcanlogin, rolconnlimit
FROM pg_roles WHERE rolname !~ '^pg_' ORDER BY 1;

SELECT r.rolname AS member, g.rolname AS member_of
FROM pg_auth_members m JOIN pg_roles r ON r.oid = m.member JOIN pg_roles g ON g.oid = m.roleid
WHERE r.rolname !~ '^pg_' ORDER BY 1, 2;

SELECT c.relkind, pg_get_userbyid(c.relowner) AS owner, count(*)
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' GROUP BY 1, 2 ORDER BY 1, 2;

SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' ORDER BY 1;

SELECT nspname, pg_get_userbyid(nspowner) AS owner, nspacl FROM pg_namespace WHERE nspname = 'public';
SELECT datname, pg_get_userbyid(datdba) AS owner, datacl FROM pg_database WHERE datname = current_database();

-- Append-only protection still in place.
SELECT tgname, tgenabled FROM pg_trigger
WHERE tgrelid = 'public.employee_auth_events'::regclass AND NOT tgisinternal ORDER BY 1;

-- Tables the role matrix (03_grants.sql) does not cover must be 0 rows before rollout.
SELECT c.relname AS uncovered_table
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND c.relname NOT IN (
    'admin_password_resets','admin_permissions','admin_users','billing_customers','business_profiles',
    'catalog_categories','catalog_product_devices','catalog_product_images','catalog_product_sources',
    'catalog_products','country_config','customer_auth_providers','customers','devices',
    'employee_auth_attempts','employee_auth_events','employee_credentials','employee_device_assignments',
    'employee_management_events','employee_permission_overrides','employee_sessions','employees',
    'fiscal_configurations','idempotency_keys','invoice_lines','invoices','license_events','licenses',
    'notifications','org_station_counters','organization_owners','orgs','payments',
    'portal_email_verifications','portal_password_resets','pos_channels','pos_order_lines','pos_orders',
    'pos_receipt_events','pos_receipt_original_lines','pos_receipts','pos_sale_payments','pos_shifts',
    'pos_sync_batches','pos_sync_events','subscriptions','support_messages','users','webhooks')
ORDER BY 1;
