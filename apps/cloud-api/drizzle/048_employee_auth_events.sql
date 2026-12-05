-- AUDIT.LOGIN.1: Employee authentication audit (append-only).
-- Additive only. Depends on 043 (employees) and 044 (employee_sessions).
-- Apply to the LOCAL staging database only after approval; never to production
-- in this package.
--
-- Separate from employee_management_events (administrative actions). One row
-- per authentication event, written by the Cloud API from server-verified
-- information only:
--   LOGIN_SUCCESS, LOGIN_FAILED, LOGIN_THROTTLED, UNLOCK_SUCCESS,
--   UNLOCK_FAILED, LOGOUT, SESSION_REVOKED, SESSION_EXPIRED
--
-- Never stored: PINs, PIN hashes, session tokens, authorization headers or raw
-- request bodies. employee_id is set only for an employee verified to belong
-- to the organization (unknown IDs are never copied in). device_id and
-- session_id are server-verified; they are kept as plain UUIDs (no FK) so the
-- audit trail survives later changes to those rows.
--
-- Append-only: UPDATE, DELETE and TRUNCATE are rejected by triggers. The only
-- exception is the ON DELETE CASCADE from orgs when an entire organization is
-- removed. There is no session-setting escape hatch; a future retention job
-- needs its own approved migration. Nothing is deleted automatically.
--
-- Limit: triggers cannot restrain a superuser or the table owner (they can set
-- session_replication_role = replica or disable/drop the triggers). Full
-- protection requires the API to connect as a non-owner, non-superuser role
-- with INSERT/SELECT only on this table (proposal AUDIT.DBROLE.1).
--
-- Growth control: dedupe_key (unique) collapses repeated events for the same
-- expired/revoked session, logout and throttling window; failures are bounded
-- by the existing login throttling; metadata is size-limited.

CREATE TABLE IF NOT EXISTS employee_auth_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  employee_id UUID,
  device_id UUID,
  session_id UUID,
  event_type VARCHAR(32) NOT NULL,
  reason_code VARCHAR(64),
  revocation_reason VARCHAR(64),
  request_id VARCHAR(128),
  dedupe_key VARCHAR(200),
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT employee_auth_events_type_chk CHECK (event_type IN (
    'LOGIN_SUCCESS', 'LOGIN_FAILED', 'LOGIN_THROTTLED',
    'UNLOCK_SUCCESS', 'UNLOCK_FAILED',
    'LOGOUT', 'SESSION_REVOKED', 'SESSION_EXPIRED'
  )),
  CONSTRAINT employee_auth_events_reason_chk
    CHECK (reason_code IS NULL OR reason_code ~ '^[a-z0-9_]{1,64}$'),
  CONSTRAINT employee_auth_events_revocation_chk
    CHECK (revocation_reason IS NULL OR revocation_reason ~ '^[a-z0-9_]{1,64}$'),
  CONSTRAINT employee_auth_events_metadata_size_chk
    CHECK (octet_length(metadata::text) <= 1024)
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_auth_events_dedupe
  ON employee_auth_events (dedupe_key)
  WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_employee_auth_events_org_created
  ON employee_auth_events (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_employee_auth_events_org_employee_created
  ON employee_auth_events (org_id, employee_id, created_at DESC)
  WHERE employee_id IS NOT NULL;

CREATE OR REPLACE FUNCTION employee_auth_events_append_only()
RETURNS trigger AS $$
BEGIN
  -- Depth > 1: the row change comes from the orgs ON DELETE CASCADE.
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'employee_auth_events is append-only (% rejected)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_employee_auth_events_append_only ON employee_auth_events;
CREATE TRIGGER trg_employee_auth_events_append_only
  BEFORE UPDATE OR DELETE ON employee_auth_events
  FOR EACH ROW EXECUTE FUNCTION employee_auth_events_append_only();

DROP TRIGGER IF EXISTS trg_employee_auth_events_no_truncate ON employee_auth_events;
CREATE TRIGGER trg_employee_auth_events_no_truncate
  BEFORE TRUNCATE ON employee_auth_events
  FOR EACH STATEMENT EXECUTE FUNCTION employee_auth_events_append_only();
