-- RECEIPT.IMMUTABILITY.DB.1: read-only verification of migration 054.
-- Run as the bootstrap superuser (needs SET ROLE caisty_app / caisty_owner).
-- Every probe runs in a transaction that is rolled back; nothing is written.
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 054_verify.sql
\pset pager off

-- 1. Triggers and functions (expected: 6 triggers, 2 functions owned by caisty_owner).
SELECT tgrelid::regclass AS tbl, tgname, tgenabled
FROM pg_trigger
WHERE tgrelid IN ('pos_receipts'::regclass, 'pos_sale_payments'::regclass,
                  'pos_receipt_original_lines'::regclass, 'pos_receipt_events'::regclass)
  AND NOT tgisinternal
ORDER BY 1, 2;
SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef AS security_definer
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname LIKE 'receipt_immutability%' ORDER BY 1;

-- 2. Runtime role table privileges (expected: SELECT, INSERT true; UPDATE false
--    at table level on all four tables; DELETE, TRUNCATE false).
SELECT t AS tbl, p AS privilege, has_table_privilege('caisty_app', 'public.' || t, p) AS granted
FROM unnest(ARRAY['pos_receipts', 'pos_sale_payments', 'pos_receipt_original_lines', 'pos_receipt_events']) t,
     unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
ORDER BY 1, 2;

-- 3. Column-level UPDATE of the runtime role (expected exactly:
--    pos_receipts: fiscal_status, local_order_id, receipt_number, status, sync_batch_id, updated_at;
--    pos_sale_payments: local_order_id, local_receipt_id, method, sync_batch_id, updated_at).
SELECT c.table_name, string_agg(c.column_name, ', ' ORDER BY c.column_name) AS updatable_columns
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name IN ('pos_receipts', 'pos_sale_payments')
  AND has_column_privilege('caisty_app', 'public.' || c.table_name, c.column_name, 'UPDATE')
GROUP BY 1 ORDER BY 1;

-- 4. Live probes (rolled back). Expected: the "allowed" probes report UPDATE 1;
--    every "forbidden" probe fails with permission denied (grant) or
--    "receipt immutability: ..." (SQLSTATE 42501, trigger).
\set ON_ERROR_STOP 0
\echo '--- allowed as caisty_app: status / updated_at / sync replay columns'
BEGIN; SET LOCAL ROLE caisty_app;
UPDATE pos_receipts SET status = status, updated_at = NOW(), local_order_id = local_order_id,
  receipt_number = receipt_number, fiscal_status = fiscal_status, sync_batch_id = sync_batch_id
  WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1);
UPDATE pos_sale_payments SET method = method, updated_at = NOW(), local_order_id = local_order_id,
  local_receipt_id = local_receipt_id, sync_batch_id = sync_batch_id
  WHERE id = (SELECT id FROM pos_sale_payments ORDER BY id LIMIT 1);
ROLLBACK;
\echo '--- forbidden as caisty_app (column grants)'
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_receipts SET gross_cents = gross_cents + 1 WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_receipts SET sold_at = sold_at WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_sale_payments SET amount_cents = amount_cents WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_sale_payments SET paid_at = paid_at WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; UPDATE pos_receipt_original_lines SET sku = sku WHERE false; ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_app; DELETE FROM pos_receipt_events WHERE false; ROLLBACK;
\echo '--- forbidden as caisty_owner (triggers)'
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_receipts SET gross_cents = gross_cents + 1 WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_receipts SET currency = 'XXX' WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_receipts SET receipt_number = receipt_number || '-X' WHERE id = (SELECT id FROM pos_receipts WHERE receipt_number IS NOT NULL ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_sale_payments SET paid_at = paid_at + interval '1 second' WHERE id = (SELECT id FROM pos_sale_payments ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_receipt_original_lines SET final_gross_cents = final_gross_cents WHERE id = (SELECT id FROM pos_receipt_original_lines ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; DELETE FROM pos_receipt_original_lines WHERE id = (SELECT id FROM pos_receipt_original_lines ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; UPDATE pos_receipt_events SET payload = payload WHERE id = (SELECT id FROM pos_receipt_events ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; DELETE FROM pos_receipt_events WHERE id = (SELECT id FROM pos_receipt_events ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; SET LOCAL ROLE caisty_owner; TRUNCATE pos_receipt_events; ROLLBACK;
\echo '--- forbidden as the bootstrap superuser (triggers)'
BEGIN; UPDATE pos_receipts SET net_cents = net_cents - 1 WHERE id = (SELECT id FROM pos_receipts ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; UPDATE pos_sale_payments SET amount_cents = amount_cents + 1 WHERE id = (SELECT id FROM pos_sale_payments ORDER BY id LIMIT 1); ROLLBACK;
BEGIN; DELETE FROM pos_receipt_original_lines WHERE id = (SELECT id FROM pos_receipt_original_lines ORDER BY id LIMIT 1); ROLLBACK;
\set ON_ERROR_STOP 1

-- 5. Data unchanged by the probes (compare with the counts before the run).
SELECT (SELECT count(*) FROM pos_receipts) AS receipts,
       (SELECT sum(gross_cents) FROM pos_receipts) AS gross_cents,
       (SELECT count(*) FROM pos_sale_payments) AS payments,
       (SELECT count(*) FROM pos_receipt_original_lines) AS original_lines,
       (SELECT count(*) FROM pos_receipt_events) AS receipt_events;
