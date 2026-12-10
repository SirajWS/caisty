-- WAVE2-A: organization subscription lifecycle and 30-day Free Trial.
-- WRITTEN ONLY — not applied to any shared database. Depends on orgs,
-- admin_users, the 049 function receipt_presentation_append_only() and the
-- AUDIT.DBROLE.1 roles. Design: Caisty-Pos docs/WAVE2-A-SUBSCRIPTION-DESIGN.md.
--
-- Additive. No backfill: no organization gets a row, so every existing
-- organization stays "unmanaged" (never blocked). The lifecycle never touches
-- licences, devices, receipts or sales; it only decides whether a register may
-- START a new sale (GET /pos/entitlement). Completed sales always synchronize.
--
-- org_subscription_lifecycle — current state of an organization (one row):
--   state: trialing | active | past_due | suspended | cancelled | expired
--   plan:  trial | starter | pro | business (trial only while trialing, or
--          suspended/cancelled/expired from the trial)
--   trial_started_at / trial_ends_at: set together, exactly 720 hours apart
--          (30 × 24 h in UTC; an interval in days would follow the session
--          time zone across DST), and immutable once set (one trial per
--          organization).
--   enforced: the decision blocks new sales only when TRUE. Admin-created
--          rows start FALSE; self-service trials (new organizations) TRUE.
--   change_source: 'admin' (platform superadmin, admin id required) or
--          'self_service' (Business Portal trial start, revision 1 only).
-- org_subscription_lifecycle_events — every revision with the previous state,
-- written by the database (trigger, SECURITY DEFINER); append-only.
--
-- Errors: SQLSTATE 23514 (check_violation), message prefix "subscription lifecycle:".
--
-- Apply only after explicit approval, as the migrator (objects owned by caisty_owner):
--   psql -U caisty_migrator -d caisty -1 -v ON_ERROR_STOP=1 -f 058_org_subscription_lifecycle.sql
-- Verify with 058_verify.sql; roll back with 058_org_subscription_lifecycle.down.sql.

CREATE TABLE IF NOT EXISTS org_subscription_lifecycle (
  org_id UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  state VARCHAR(16) NOT NULL,
  plan VARCHAR(16) NOT NULL,
  trial_started_at TIMESTAMPTZ NULL,
  trial_ends_at TIMESTAMPTZ NULL,
  current_period_start TIMESTAMPTZ NULL,
  current_period_end TIMESTAMPTZ NULL,
  grace_ends_at TIMESTAMPTZ NULL,
  access_ends_at TIMESTAMPTZ NULL,
  suspended_from VARCHAR(16) NULL,
  enforced BOOLEAN NOT NULL DEFAULT FALSE,
  last_action VARCHAR(32) NOT NULL,
  revision INTEGER NOT NULL,
  change_source VARCHAR(16) NOT NULL DEFAULT 'admin',
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NULL REFERENCES admin_users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT org_subscription_lifecycle_state_chk CHECK (
    state IN ('trialing', 'active', 'past_due', 'suspended', 'cancelled', 'expired')),
  CONSTRAINT org_subscription_lifecycle_plan_chk CHECK (plan IN ('trial', 'starter', 'pro', 'business')),
  CONSTRAINT org_subscription_lifecycle_trial_plan_chk CHECK (
    (state = 'trialing' AND plan = 'trial')
    OR (state IN ('active', 'past_due') AND plan <> 'trial')
    OR state IN ('suspended', 'cancelled', 'expired')),
  CONSTRAINT org_subscription_lifecycle_trial_window_chk CHECK (
    (trial_started_at IS NULL AND trial_ends_at IS NULL)
    OR (trial_started_at IS NOT NULL AND trial_ends_at = trial_started_at + interval '720 hours')),
  CONSTRAINT org_subscription_lifecycle_trialing_dates_chk CHECK (
    state <> 'trialing' OR trial_ends_at IS NOT NULL),
  CONSTRAINT org_subscription_lifecycle_past_due_chk CHECK (
    state <> 'past_due' OR grace_ends_at IS NOT NULL),
  CONSTRAINT org_subscription_lifecycle_suspended_chk CHECK (
    (state = 'suspended' AND suspended_from IN ('trialing', 'active', 'past_due'))
    OR (state <> 'suspended' AND suspended_from IS NULL)),
  CONSTRAINT org_subscription_lifecycle_period_chk CHECK (
    current_period_end IS NULL OR current_period_start IS NULL OR current_period_end > current_period_start),
  CONSTRAINT org_subscription_lifecycle_revision_chk CHECK (revision >= 1),
  CONSTRAINT org_subscription_lifecycle_reason_chk CHECK (char_length(btrim(change_reason)) >= 10),
  CONSTRAINT org_subscription_lifecycle_action_chk CHECK (last_action IN (
    'start_trial', 'activate', 'mark_past_due', 'suspend', 'resume', 'cancel', 'expire',
    'change_plan', 'set_enforcement')),
  CONSTRAINT org_subscription_lifecycle_source_chk CHECK (
    (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
    OR (change_source = 'self_service' AND updated_by_admin_user_id IS NULL AND revision = 1
        AND state = 'trialing' AND last_action = 'start_trial'))
);

CREATE TABLE IF NOT EXISTS org_subscription_lifecycle_events (
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  action VARCHAR(32) NOT NULL,
  state VARCHAR(16) NOT NULL,
  previous_state VARCHAR(16) NULL,
  plan VARCHAR(16) NOT NULL,
  previous_plan VARCHAR(16) NULL,
  enforced BOOLEAN NOT NULL,
  previous_enforced BOOLEAN NULL,
  trial_ends_at TIMESTAMPTZ NULL,
  current_period_end TIMESTAMPTZ NULL,
  grace_ends_at TIMESTAMPTZ NULL,
  access_ends_at TIMESTAMPTZ NULL,
  change_source VARCHAR(16) NOT NULL,
  change_reason VARCHAR(500) NOT NULL,
  updated_by_admin_user_id UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL,
  recorded_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (org_id, revision),
  CONSTRAINT org_subscription_lifecycle_events_source_chk CHECK (
    (change_source = 'admin' AND updated_by_admin_user_id IS NOT NULL)
    OR (change_source = 'self_service' AND updated_by_admin_user_id IS NULL))
);

CREATE OR REPLACE FUNCTION org_subscription_lifecycle_versioning()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.revision <> 1 THEN
      RAISE EXCEPTION 'subscription lifecycle: starts at revision 1' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state = 'trialing' AND NEW.trial_started_at IS NULL THEN
      RAISE EXCEPTION 'subscription lifecycle: a trial needs its start' USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := NOW();
  ELSE
    IF NEW.org_id <> OLD.org_id THEN
      RAISE EXCEPTION 'subscription lifecycle: organization cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.revision <> OLD.revision + 1 THEN
      RAISE EXCEPTION 'subscription lifecycle: revision must increase by one' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.change_source <> 'admin' THEN
      RAISE EXCEPTION 'subscription lifecycle: changes after the start are superadmin changes'
        USING ERRCODE = 'check_violation';
    END IF;
    -- One trial per organization: dates are immutable once set, never cleared.
    IF OLD.trial_started_at IS NOT NULL AND (
         NEW.trial_started_at IS DISTINCT FROM OLD.trial_started_at
         OR NEW.trial_ends_at IS DISTINCT FROM OLD.trial_ends_at) THEN
      RAISE EXCEPTION 'subscription lifecycle: trial dates cannot change' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.trial_started_at IS NULL AND NEW.trial_started_at IS NOT NULL THEN
      RAISE EXCEPTION 'subscription lifecycle: a trial can only start with the lifecycle' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.state = 'trialing' AND OLD.state NOT IN ('trialing', 'suspended') THEN
      RAISE EXCEPTION 'subscription lifecycle: cannot return to the trial' USING ERRCODE = 'check_violation';
    END IF;
    NEW.created_at := OLD.created_at;
  END IF;
  NEW.updated_at := NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION org_subscription_lifecycle_record_event()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  INSERT INTO org_subscription_lifecycle_events (
    org_id, revision, action, state, previous_state, plan, previous_plan, enforced, previous_enforced,
    trial_ends_at, current_period_end, grace_ends_at, access_ends_at,
    change_source, change_reason, updated_by_admin_user_id, updated_at
  ) VALUES (
    NEW.org_id, NEW.revision, NEW.last_action, NEW.state,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.state END,
    NEW.plan,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.plan END,
    NEW.enforced,
    CASE WHEN TG_OP = 'INSERT' THEN NULL ELSE OLD.enforced END,
    NEW.trial_ends_at, NEW.current_period_end, NEW.grace_ends_at, NEW.access_ends_at,
    NEW.change_source, NEW.change_reason, NEW.updated_by_admin_user_id, NEW.updated_at
  );
  RETURN NULL;
END;
$$;

-- No DELETE / TRUNCATE (only the cascade of an organization removal).
CREATE OR REPLACE FUNCTION org_subscription_lifecycle_no_delete()
RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rejects %', TG_TABLE_NAME, TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_versioning ON org_subscription_lifecycle;
CREATE TRIGGER trg_org_subscription_lifecycle_versioning
  BEFORE INSERT OR UPDATE ON org_subscription_lifecycle
  FOR EACH ROW EXECUTE FUNCTION org_subscription_lifecycle_versioning();

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_event ON org_subscription_lifecycle;
CREATE TRIGGER trg_org_subscription_lifecycle_event
  AFTER INSERT OR UPDATE ON org_subscription_lifecycle
  FOR EACH ROW EXECUTE FUNCTION org_subscription_lifecycle_record_event();

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_no_delete ON org_subscription_lifecycle;
CREATE TRIGGER trg_org_subscription_lifecycle_no_delete
  BEFORE DELETE ON org_subscription_lifecycle
  FOR EACH ROW EXECUTE FUNCTION org_subscription_lifecycle_no_delete();

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_no_truncate ON org_subscription_lifecycle;
CREATE TRIGGER trg_org_subscription_lifecycle_no_truncate
  BEFORE TRUNCATE ON org_subscription_lifecycle
  FOR EACH STATEMENT EXECUTE FUNCTION org_subscription_lifecycle_no_delete();

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_events_append_only ON org_subscription_lifecycle_events;
CREATE TRIGGER trg_org_subscription_lifecycle_events_append_only
  BEFORE UPDATE OR DELETE ON org_subscription_lifecycle_events
  FOR EACH ROW EXECUTE FUNCTION receipt_presentation_append_only();

DROP TRIGGER IF EXISTS trg_org_subscription_lifecycle_events_no_truncate ON org_subscription_lifecycle_events;
CREATE TRIGGER trg_org_subscription_lifecycle_events_no_truncate
  BEFORE TRUNCATE ON org_subscription_lifecycle_events
  FOR EACH STATEMENT EXECUTE FUNCTION receipt_presentation_append_only();

-- Runtime role: current state SELECT / INSERT / UPDATE; events SELECT only.
REVOKE ALL ON org_subscription_lifecycle, org_subscription_lifecycle_events FROM PUBLIC;
REVOKE ALL ON org_subscription_lifecycle, org_subscription_lifecycle_events FROM caisty_app;
GRANT SELECT, INSERT, UPDATE ON org_subscription_lifecycle TO caisty_app;
GRANT SELECT ON org_subscription_lifecycle_events TO caisty_app;
REVOKE ALL ON FUNCTION org_subscription_lifecycle_versioning() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_subscription_lifecycle_record_event() FROM PUBLIC;
REVOKE ALL ON FUNCTION org_subscription_lifecycle_no_delete() FROM PUBLIC;
