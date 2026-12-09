-- Rollback of 056_pos_releases.sql. Drops release metadata only (no financial data).
DROP TRIGGER IF EXISTS pos_releases_guard_trg ON pos_releases;
DROP FUNCTION IF EXISTS pos_releases_guard();
DROP TABLE IF EXISTS pos_releases;
