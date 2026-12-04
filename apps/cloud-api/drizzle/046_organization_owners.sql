-- EMP.OWNER.1: Explicit merchant-owner of an organization.
-- Additive only. Depends on customers + orgs. No existing row is modified.
-- Do NOT apply to the shared staging database in this package.

-- One verified owner per organization. The owner is a portal customer of that
-- same organization. Employee ADMINs are never owners (separate table).
CREATE TABLE IF NOT EXISTS organization_owners (
  org_id UUID PRIMARY KEY REFERENCES orgs(id) ON DELETE CASCADE,
  customer_id UUID NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
  source VARCHAR(32) NOT NULL,
  assigned_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT organization_owners_source_chk
    CHECK (source IN ('signup', 'backfill_sole_customer', 'sole_customer_claim'))
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_organization_owners_customer
  ON organization_owners (customer_id);

-- Backfill: only organizations with exactly ONE customer get an owner.
-- Organizations with several customers stay unassigned (fail closed) and need
-- an explicit owner assignment; nothing is guessed.
INSERT INTO organization_owners (org_id, customer_id, source)
SELECT c.org_id, MIN(c.id::text)::uuid, 'backfill_sole_customer'
FROM customers c
WHERE c.org_id IS NOT NULL
GROUP BY c.org_id
HAVING COUNT(*) = 1
ON CONFLICT DO NOTHING;
