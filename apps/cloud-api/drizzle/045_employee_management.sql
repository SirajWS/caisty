-- EMP.1b.3: Employee management audit + durable auth-attempt uniqueness.
-- Additive only. Depends on 043 + 044.
-- Do NOT apply to the shared staging database in this package.

-- Device-wide attempt rows use employee_id IS NULL (unknown / enumeration probes).
-- Partial unique indexes avoid unbounded attacker-supplied employee_id growth:
-- only known employee UUIDs (FK) get per-employee rows; probes hit device bucket.

DROP INDEX IF EXISTS uq_employee_auth_attempts_org_employee_device;

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_auth_attempts_org_employee_device
  ON employee_auth_attempts (org_id, employee_id, device_id)
  WHERE employee_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_auth_attempts_org_device_unknown
  ON employee_auth_attempts (org_id, device_id)
  WHERE employee_id IS NULL;

CREATE TABLE IF NOT EXISTS employee_management_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  target_employee_id UUID REFERENCES employees(id) ON DELETE SET NULL,
  actor_type VARCHAR(32) NOT NULL,
  actor_id UUID NOT NULL,
  device_id UUID REFERENCES devices(id) ON DELETE SET NULL,
  action VARCHAR(64) NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT employee_management_events_actor_type_chk
    CHECK (actor_type IN ('merchant_owner', 'employee_admin'))
);

CREATE INDEX IF NOT EXISTS idx_employee_management_events_org_created
  ON employee_management_events (org_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_employee_management_events_target
  ON employee_management_events (target_employee_id, created_at DESC);
