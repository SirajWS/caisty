-- EMP.1b.1: Organization-scoped merchant employees, credentials, permission overrides.
-- Additive only. No changes to licenses, devices, station codes, seats, or financial tables.
-- Employees are independent of commercial licenses and device activations.
-- Do NOT apply to the shared staging database in this package without isolation.
-- Do not apply to production without a separate authorization.

CREATE TABLE IF NOT EXISTS employees (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  display_name VARCHAR(255) NOT NULL,
  role TEXT NOT NULL,
  status VARCHAR(16) NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  deactivated_at TIMESTAMPTZ,
  CONSTRAINT employees_role_check CHECK (role IN ('CASHIER', 'MANAGER', 'ADMIN')),
  CONSTRAINT employees_status_check CHECK (status IN ('active', 'inactive'))
);

CREATE INDEX IF NOT EXISTS idx_employees_org_status
  ON employees (org_id, status);

CREATE INDEX IF NOT EXISTS idx_employees_org_updated
  ON employees (org_id, updated_at, id);

-- Active display names unique per org (case-insensitive). Inactive rows may reuse names.
CREATE UNIQUE INDEX IF NOT EXISTS uq_employees_org_lower_display_active
  ON employees (org_id, lower(display_name))
  WHERE status = 'active';

CREATE TABLE IF NOT EXISTS employee_credentials (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL UNIQUE REFERENCES employees(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  pin_hash TEXT,
  pin_algorithm VARCHAR(32),
  rotated_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_employee_credentials_org_employee
  ON employee_credentials (org_id, employee_id);

CREATE TABLE IF NOT EXISTS employee_permission_overrides (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  effect VARCHAR(8) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT employee_permission_overrides_effect_check
    CHECK (effect IN ('allow', 'deny'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_permission_overrides_employee_permission
  ON employee_permission_overrides (employee_id, permission);

CREATE INDEX IF NOT EXISTS idx_employee_permission_overrides_org_employee
  ON employee_permission_overrides (org_id, employee_id);
