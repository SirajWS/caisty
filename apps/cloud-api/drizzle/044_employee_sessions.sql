-- EMP.1b.2: Employee sessions and authentication attempt state.
-- Additive only. Depends on 043_employees_foundation.sql (employees, orgs, devices).
-- Do NOT apply to the shared staging database in this package without isolation.
-- Do not apply to production without a separate authorization.

CREATE TABLE IF NOT EXISTS employee_sessions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  revocation_reason VARCHAR(64),
  token_hash TEXT NOT NULL
  -- Org consistency for employee/device is enforced in application code
  -- (EMP.1b.2 authorizeEmployeeSession / loginEmployeeWithPin). Cross-table
  -- CHECK constraints are not portable without triggers on Postgres.
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_sessions_token_hash
  ON employee_sessions (token_hash);

CREATE INDEX IF NOT EXISTS idx_employee_sessions_org_employee
  ON employee_sessions (org_id, employee_id);

CREATE INDEX IF NOT EXISTS idx_employee_sessions_device
  ON employee_sessions (device_id);

CREATE TABLE IF NOT EXISTS employee_auth_attempts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  employee_id UUID REFERENCES employees(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  failed_count INTEGER NOT NULL DEFAULT 0,
  window_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  locked_until TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_auth_attempts_org_employee_device
  ON employee_auth_attempts (org_id, employee_id, device_id);

CREATE INDEX IF NOT EXISTS idx_employee_auth_attempts_device
  ON employee_auth_attempts (device_id);
