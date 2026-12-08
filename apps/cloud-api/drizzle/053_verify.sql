-- REPORTS.PRODUCT.IDENTITY.1: read-only verification of migration 053.
--   psql -U <bootstrap or migrator> -d caisty -v ON_ERROR_STOP=1 -f 053_verify.sql
\pset pager off

-- 1. Column: uuid, nullable, no default.
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_name = 'pos_receipt_original_lines' AND column_name = 'catalog_product_id';

-- 2. Index on (org_id, catalog_product_id).
SELECT indexname, indexdef FROM pg_indexes
WHERE tablename = 'pos_receipt_original_lines'
  AND indexname = 'idx_pos_receipt_original_lines_org_catalog_product';

-- 3. No backfill: expected with_catalog_product = 0 right after the migration.
SELECT count(*) AS lines, count(catalog_product_id) AS with_catalog_product
FROM pos_receipt_original_lines;

-- 4. Runtime role unchanged: SELECT and INSERT true; UPDATE, DELETE, TRUNCATE false.
SELECT p AS privilege,
       has_table_privilege('caisty_app', 'public.pos_receipt_original_lines', p) AS granted
FROM unnest(ARRAY['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) p
ORDER BY 1;
SELECT has_column_privilege('caisty_app', 'public.pos_receipt_original_lines',
                            'catalog_product_id', 'INSERT') AS app_can_insert_column;

-- 5. Stored ids that do not belong to the line's organization (expected 0).
SELECT count(*) AS cross_org_catalog_ids
FROM pos_receipt_original_lines l
WHERE l.catalog_product_id IS NOT NULL
  AND NOT EXISTS (
    SELECT 1 FROM catalog_products p
    WHERE p.id = l.catalog_product_id AND p.org_id = l.org_id
  );
