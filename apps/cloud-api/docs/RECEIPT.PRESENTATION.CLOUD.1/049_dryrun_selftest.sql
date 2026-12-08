-- RECEIPT.PRESENTATION.CLOUD.1 — functional self-test of migration 049.
-- DISPOSABLE DATABASES ONLY (schema-only copy, --network none). It inserts
-- fixtures and must never run against staging or production.
-- Run as the bootstrap superuser after 049 was applied as caisty_migrator:
--   psql -U <bootstrap> -d caisty -v ON_ERROR_STOP=1 -f 049_dryrun_selftest.sql
-- Every check raises an exception on failure; success prints PASS notices.
\pset pager off
\set ON_ERROR_STOP 1

-- Fixtures (bootstrap role).
INSERT INTO orgs (id, name, slug) VALUES
  ('00000000-0000-4000-8000-00000000000a', 'Org A', 'rpc1-org-a'),
  ('00000000-0000-4000-8000-00000000000b', 'Org B', 'rpc1-org-b');
INSERT INTO devices (id, org_id, name) VALUES
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-00000000000a', 'A1'),
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-00000000000a', 'A2'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-00000000000b', 'B1');
INSERT INTO pos_receipts (id, org_id, device_id, local_receipt_id, net_cents, tax_cents, gross_cents, sold_at) VALUES
  ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 'loc-a-1', 21870, 5130, 27000, now()),
  ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 'loc-a-2', 100, 19, 119, now()),
  ('00000000-0000-4000-8000-000000000a03', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 'loc-a-3', 100, 19, 119, now()),
  ('00000000-0000-4000-8000-000000000b01', '00000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1', 'loc-b-1', 100, 19, 119, now());

CREATE TEMP TABLE rpc1_money AS
  SELECT id, net_cents, tax_cents, gross_cents FROM pos_receipts ORDER BY id;
GRANT SELECT ON rpc1_money TO caisty_app;

SET ROLE caisty_app;

-- T1 insert once as the runtime role; T2 a second insert changes nothing.
DO $$
DECLARE n int; s jsonb;
BEGIN
  INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
  VALUES ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 1,
          '{"v":1,"issuer":{"brand":"Staging Siraj"},"branding":{},"station":{"code":"K19","name":"Caisse secondaire"},"queueNumber":5}', repeat('a', 64));
  INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
  VALUES ('00000000-0000-4000-8000-000000000a01', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 1,
          '{"v":1,"issuer":{"brand":"CHANGED"},"branding":{}}', repeat('b', 64))
  ON CONFLICT (receipt_id) DO NOTHING;
  SELECT count(*), max(snapshot::text)::jsonb INTO n, s FROM pos_receipt_presentation_snapshots WHERE receipt_id = '00000000-0000-4000-8000-000000000a01';
  IF n <> 1 OR s->'issuer'->>'brand' <> 'Staging Siraj' THEN RAISE EXCEPTION 'FAIL T1/T2 insert-once'; END IF;
  RAISE NOTICE 'PASS T1/T2 caisty_app inserts once; a second insert does not change the stored snapshot';
END $$;

-- T3 cross-organization and T4 cross-device writes are refused by the database.
DO $$
BEGIN
  BEGIN
    INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
    VALUES ('00000000-0000-4000-8000-000000000b01', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 1, '{"v":1}', repeat('c', 64));
    RAISE EXCEPTION 'FAIL T3 cross-org insert accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T3 cross-organization presentation refused';
  END;
  BEGIN
    INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
    VALUES ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a2', 1, '{"v":1}', repeat('c', 64));
    RAISE EXCEPTION 'FAIL T4 other-device insert accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T4 presentation from another device refused';
  END;
END $$;

-- T5 size, version and shape checks.
DO $$
BEGIN
  BEGIN
    INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
    VALUES ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 1,
            jsonb_build_object('v', 1, 'pad', repeat('x', 17000)), repeat('d', 64));
    RAISE EXCEPTION 'FAIL T5 oversize accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T5a snapshot over 16 KiB refused';
  END;
  BEGIN
    INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
    VALUES ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 2, '{"v":2}', repeat('d', 64));
    RAISE EXCEPTION 'FAIL T5 version 2 accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T5b unknown schema version refused';
  END;
  BEGIN
    INSERT INTO pos_receipt_presentation_snapshots (receipt_id, org_id, source_device_id, schema_version, snapshot, snapshot_sha256)
    VALUES ('00000000-0000-4000-8000-000000000a02', '00000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 1, '[1]', repeat('d', 64));
    RAISE EXCEPTION 'FAIL T5 array accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T5c non-object snapshot refused';
  END;
END $$;

-- T6 content-addressed images: right hash accepted once per org, wrong hash refused.
DO $$
DECLARE png bytea := decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
        good text := '624fc0a006e31b1610bb226be8b1a87911b9c54a390e789e1f30c2517d64db19';
        n int;
BEGIN
  INSERT INTO org_receipt_assets (org_id, sha256, mime_type, byte_size, bytes)
  VALUES ('00000000-0000-4000-8000-00000000000a', good, 'image/png', octet_length(png), png);
  INSERT INTO org_receipt_assets (org_id, sha256, mime_type, byte_size, bytes)
  VALUES ('00000000-0000-4000-8000-00000000000a', good, 'image/png', octet_length(png), png)
  ON CONFLICT (org_id, sha256) DO NOTHING;
  SELECT count(*) INTO n FROM org_receipt_assets WHERE sha256 = good;
  IF n <> 1 THEN RAISE EXCEPTION 'FAIL T6 asset insert-once'; END IF;
  RAISE NOTICE 'PASS T6a image key = SHA-256 of the canonical data URL (computed in Node, checked by PostgreSQL); stored once';
  BEGIN
    INSERT INTO org_receipt_assets (org_id, sha256, mime_type, byte_size, bytes)
    VALUES ('00000000-0000-4000-8000-00000000000b', repeat('e', 64), 'image/png', octet_length(png), png);
    RAISE EXCEPTION 'FAIL T6 wrong hash accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T6b image with a non-matching hash refused';
  END;
  BEGIN
    INSERT INTO org_receipt_assets (org_id, sha256, mime_type, byte_size, bytes)
    VALUES ('00000000-0000-4000-8000-00000000000b', good, 'image/svg+xml', octet_length(png), png);
    RAISE EXCEPTION 'FAIL T6 svg accepted';
  EXCEPTION WHEN check_violation THEN RAISE NOTICE 'PASS T6c non-raster MIME type refused';
  END;
END $$;

-- T7 the runtime role cannot change or remove anything.
DO $$
BEGIN
  BEGIN UPDATE pos_receipt_presentation_snapshots SET schema_version = 1; RAISE EXCEPTION 'FAIL T7 update';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM pos_receipt_presentation_snapshots; RAISE EXCEPTION 'FAIL T7 delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN UPDATE org_receipt_assets SET byte_size = byte_size; RAISE EXCEPTION 'FAIL T7 asset update';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM org_receipt_assets; RAISE EXCEPTION 'FAIL T7 asset delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS T7 caisty_app: UPDATE/DELETE refused on both tables';
END $$;

-- T8 financial rows untouched by presentation writes.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pos_receipts r JOIN rpc1_money m USING (id)
             WHERE (r.net_cents, r.tax_cents, r.gross_cents) <> (m.net_cents, m.tax_cents, m.gross_cents)) THEN
    RAISE EXCEPTION 'FAIL T8 financial values changed';
  END IF;
  RAISE NOTICE 'PASS T8 receipt totals unchanged';
END $$;

RESET ROLE;

-- T9 append-only also against the table owner (trigger), as the migrator would run.
SET ROLE caisty_owner;
DO $$
BEGIN
  BEGIN UPDATE pos_receipt_presentation_snapshots SET schema_version = 1; RAISE EXCEPTION 'FAIL T9 owner update';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN DELETE FROM pos_receipt_presentation_snapshots; RAISE EXCEPTION 'FAIL T9 owner delete';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN TRUNCATE pos_receipt_presentation_snapshots; RAISE EXCEPTION 'FAIL T9 owner truncate';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  BEGIN TRUNCATE org_receipt_assets; RAISE EXCEPTION 'FAIL T9 owner asset truncate';
  EXCEPTION WHEN insufficient_privilege THEN NULL; END;
  RAISE NOTICE 'PASS T9 owner: UPDATE/DELETE/TRUNCATE rejected by append-only triggers';
END $$;
RESET ROLE;
