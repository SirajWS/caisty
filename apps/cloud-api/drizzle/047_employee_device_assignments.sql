-- EMP.DEVICE.1: Employee ↔ POS device assignments (owner-managed).
-- Additive only. Depends on 043 (employees) + 046 (organization_owners).
-- Do NOT apply to the shared staging database in this package.
--
-- No backfill: existing employees get NO implicit device access. After this
-- migration an employee can sign in only on devices the org owner assigned.
-- Assignments are many-to-many (one device ↔ many employees and vice versa).
-- Revocation is soft (revoked_at) to keep the audit trail.

CREATE TABLE IF NOT EXISTS employee_device_assignments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES orgs(id) ON DELETE CASCADE,
  employee_id UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  device_id UUID NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
  assigned_by_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  revoked_by_customer_id UUID REFERENCES customers(id) ON DELETE SET NULL,
  revocation_reason VARCHAR(64)
);

-- At most one ACTIVE assignment per employee/device pair.
CREATE UNIQUE INDEX IF NOT EXISTS uq_employee_device_assignments_active
  ON employee_device_assignments (employee_id, device_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_employee_device_assignments_org_device_active
  ON employee_device_assignments (org_id, device_id)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_employee_device_assignments_org_employee_active
  ON employee_device_assignments (org_id, employee_id)
  WHERE revoked_at IS NULL;
