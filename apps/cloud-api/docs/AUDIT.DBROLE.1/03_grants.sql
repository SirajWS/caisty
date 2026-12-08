-- AUDIT.DBROLE.1 — step 3: privileges for the runtime role caisty_app.
-- NOT APPLIED. Needs approval. Idempotent: it first revokes, then grants.
--   psql -X -1 -v ON_ERROR_STOP=1 -d caisty -f 03_grants.sql
-- The matrix comes from every insert/update/delete/select/FOR UPDATE call site in
-- apps/cloud-api/src (tests, db/seed.ts, scripts/ and the untracked nested
-- lib/employees/employees/ copy excluded). See README.md, "Permission matrix".

-- Database and schema: connect and use, never create.
REVOKE ALL ON DATABASE caisty FROM PUBLIC;
-- The maintenance database "postgres" is empty; nobody but the superuser needs it.
REVOKE CONNECT, TEMPORARY ON DATABASE postgres FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE caisty TO caisty_owner;
GRANT CONNECT ON DATABASE caisty TO caisty_app, caisty_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO caisty_app;

REVOKE ALL ON ALL TABLES IN SCHEMA public FROM caisty_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM caisty_app;

-- SELECT, INSERT, UPDATE (rows change state; never deleted by the API).
GRANT SELECT, INSERT, UPDATE ON
  admin_password_resets, admin_permissions, admin_users, business_profiles,
  catalog_categories, catalog_products, customers, devices,
  employee_credentials, employee_device_assignments, employee_sessions, employees,
  fiscal_configurations, idempotency_keys, licenses, notifications,
  org_station_counters, orgs, pos_channels, pos_orders, pos_receipts,
  pos_sale_payments, pos_shifts, pos_sync_batches, pos_sync_events, webhooks
TO caisty_app;

-- SELECT, INSERT, UPDATE, DELETE (short-lived security records).
GRANT SELECT, INSERT, UPDATE, DELETE ON
  employee_auth_attempts, portal_email_verifications, portal_password_resets
TO caisty_app;

-- SELECT, INSERT, DELETE (rows replaced as a set, never edited).
GRANT SELECT, INSERT, DELETE ON
  catalog_product_devices, employee_permission_overrides, invoices,
  pos_order_lines, subscriptions
TO caisty_app;

-- SELECT, INSERT only (append-only in the application).
GRANT SELECT, INSERT ON
  catalog_product_images, catalog_product_sources, customer_auth_providers,
  employee_management_events, license_events, organization_owners, payments,
  pos_receipt_events, pos_receipt_original_lines, support_messages, users
TO caisty_app;

-- Authentication audit: INSERT and SELECT only. No UPDATE, DELETE, TRUNCATE,
-- REFERENCES or TRIGGER; ownership stays with caisty_owner.
GRANT SELECT, INSERT ON employee_auth_events TO caisty_app;

-- RECEIPT.PRESENTATION.CLOUD.1 (migration 049, once applied): append-only
-- receipt presentation snapshots and receipt images, INSERT and SELECT only.
DO $$
BEGIN
  IF to_regclass('public.pos_receipt_presentation_snapshots') IS NOT NULL THEN
    GRANT SELECT, INSERT ON pos_receipt_presentation_snapshots, org_receipt_assets TO caisty_app;
  END IF;
END $$;

-- RECEIPT.BRANDING.CLOUD.1 (migration 050, once applied): versioned organization
-- branding (no DELETE); its history is written by a trigger and read-only here.
DO $$
BEGIN
  IF to_regclass('public.org_receipt_branding') IS NOT NULL THEN
    GRANT SELECT, INSERT, UPDATE ON org_receipt_branding TO caisty_app;
    GRANT SELECT ON org_receipt_branding_history TO caisty_app;
  END IF;
END $$;

-- Read-only reference or currently unused by the API.
GRANT SELECT ON billing_customers, country_config, invoice_lines TO caisty_app;

-- Future objects. Sequences only: a new table gets NO automatic DML for the
-- runtime role; every migration must state its own GRANT (migration template),
-- and 04_verify.sql / dbRole1.pg.integration.test.ts fail on an uncovered table.
ALTER DEFAULT PRIVILEGES FOR ROLE caisty_owner IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO caisty_app;
ALTER DEFAULT PRIVILEGES FOR ROLE caisty_owner IN SCHEMA public
  REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
