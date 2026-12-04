/**
 * EMP.DEVICE.1 — Employee ↔ POS device assignments (migration 047).
 *
 * Many-to-many, org-scoped, managed only by the organization owner.
 * Soft revocation (revokedAt) keeps history; at most one active row per pair.
 * Assignments never touch licenses, seats or device activation.
 */
import { pgTable, uuid, varchar, timestamp, index, uniqueIndex } from "drizzle-orm/pg-core";
import { type InferInsertModel, type InferSelectModel, sql } from "drizzle-orm";

import { orgs } from "./orgs.js";
import { customers } from "./customers.js";
import { devices } from "./devices.js";
import { employees } from "./employees.js";

export const employeeDeviceAssignments = pgTable(
  "employee_device_assignments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    assignedByCustomerId: uuid("assigned_by_customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    assignedAt: timestamp("assigned_at", { withTimezone: true }).notNull().defaultNow(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedByCustomerId: uuid("revoked_by_customer_id").references(() => customers.id, {
      onDelete: "set null",
    }),
    revocationReason: varchar("revocation_reason", { length: 64 }),
  },
  (t) => ({
    uqActivePair: uniqueIndex("uq_employee_device_assignments_active")
      .on(t.employeeId, t.deviceId)
      .where(sql`${t.revokedAt} is null`),
    idxOrgDeviceActive: index("idx_employee_device_assignments_org_device_active")
      .on(t.orgId, t.deviceId)
      .where(sql`${t.revokedAt} is null`),
    idxOrgEmployeeActive: index("idx_employee_device_assignments_org_employee_active")
      .on(t.orgId, t.employeeId)
      .where(sql`${t.revokedAt} is null`),
  }),
);

export type EmployeeDeviceAssignmentRow = InferSelectModel<typeof employeeDeviceAssignments>;
export type NewEmployeeDeviceAssignmentRow = InferInsertModel<typeof employeeDeviceAssignments>;
