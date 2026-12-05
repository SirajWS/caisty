/**
 * EMP.1b.1 — Organization-scoped merchant employees.
 *
 * Separate from Portal `users`, platform `admin_users`, commercial `licenses`,
 * and POS `devices`. Employee rows never consume device seats.
 */
import {
  pgTable,
  uuid,
  text,
  varchar,
  timestamp,
  integer,
  index,
  uniqueIndex,
  jsonb,
} from "drizzle-orm/pg-core";
import { type InferInsertModel, type InferSelectModel, sql } from "drizzle-orm";

import { orgs } from "./orgs.js";
import { devices } from "./devices.js";

/** Merchant POS employee roles — never platform administration. */
export const EMPLOYEE_ROLES = ["CASHIER", "MANAGER", "ADMIN"] as const;
export type EmployeeRole = (typeof EMPLOYEE_ROLES)[number];

export const EMPLOYEE_STATUSES = ["active", "inactive"] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export const employees = pgTable(
  "employees",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    displayName: varchar("display_name", { length: 255 }).notNull(),
    role: text("role").notNull().$type<EmployeeRole>(),
    status: varchar("status", { length: 16 })
      .notNull()
      .$type<EmployeeStatus>()
      .default("active"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    deactivatedAt: timestamp("deactivated_at", { withTimezone: true }),
  },
  (t) => ({
    idxOrgStatus: index("idx_employees_org_status").on(t.orgId, t.status),
    idxOrgUpdated: index("idx_employees_org_updated").on(
      t.orgId,
      t.updatedAt,
      t.id,
    ),
    uqOrgDisplayNameActive: uniqueIndex("uq_employees_org_lower_display_active")
      .on(t.orgId, sql`lower(${t.displayName})`)
      .where(sql`${t.status} = 'active'`),
  }),
);

export type Employee = InferSelectModel<typeof employees>;
export type NewEmployee = InferInsertModel<typeof employees>;

/**
 * Credential storage for future EMP.1b.2 authentication.
 * Hashes only — never plaintext PINs. Not exposed on public employee DTOs.
 */
export const employeeCredentials = pgTable(
  "employee_credentials",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" })
      .unique(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    /** Opaque PIN hash (e.g. bcrypt). Never plaintext. */
    pinHash: text("pin_hash"),
    /** Hash algorithm identifier, e.g. "bcrypt". */
    pinAlgorithm: varchar("pin_algorithm", { length: 32 }),
    rotatedAt: timestamp("rotated_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    idxOrgEmployee: index("idx_employee_credentials_org_employee").on(
      t.orgId,
      t.employeeId,
    ),
  }),
);

export type EmployeeCredential = InferSelectModel<typeof employeeCredentials>;
export type NewEmployeeCredential = InferInsertModel<typeof employeeCredentials>;

export const EMPLOYEE_PERMISSION_EFFECTS = ["allow", "deny"] as const;
export type EmployeePermissionEffect =
  (typeof EMPLOYEE_PERMISSION_EFFECTS)[number];

/**
 * Merchant-controlled permission exceptions for a single employee.
 * Precedence is resolved in employeePermissions.ts (deny overrides win).
 */
export const employeePermissionOverrides = pgTable(
  "employee_permission_overrides",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    employeeId: uuid("employee_id")
      .notNull()
      .references(() => employees.id, { onDelete: "cascade" }),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    permission: text("permission").notNull(),
    effect: varchar("effect", { length: 8 })
      .notNull()
      .$type<EmployeePermissionEffect>(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uqEmployeePermission: uniqueIndex(
      "uq_employee_permission_overrides_employee_permission",
    ).on(t.employeeId, t.permission),
    idxOrgEmployee: index("idx_employee_permission_overrides_org_employee").on(
      t.orgId,
      t.employeeId,
    ),
  }),
);

export type EmployeePermissionOverride = InferSelectModel<
  typeof employeePermissionOverrides
>;
export type NewEmployeePermissionOverride = InferInsertModel<
  typeof employeePermissionOverrides
>;

/** EMP.1b.2 — Server-side employee session (device + org bound). */
export const employeeSessions = pgTable(
  "employee_sessions",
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
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    issuedAt: timestamp("issued_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revocationReason: varchar("revocation_reason", { length: 64 }),
    /** SHA-256 of the bearer secret (never store raw token). */
    tokenHash: text("token_hash").notNull(),
  },
  (t) => ({
    idxOrgEmployee: index("idx_employee_sessions_org_employee").on(
      t.orgId,
      t.employeeId,
    ),
    idxDeviceActive: index("idx_employee_sessions_device").on(t.deviceId),
    idxTokenHash: uniqueIndex("uq_employee_sessions_token_hash").on(t.tokenHash),
  }),
);

export type EmployeeSession = InferSelectModel<typeof employeeSessions>;
export type NewEmployeeSession = InferInsertModel<typeof employeeSessions>;

/**
 * EMP.1b.2 — Persistent auth attempt counters (survives process restart).
 * Complements in-memory rate limiting for Core 1.0 single-instance deploys.
 */
export const employeeAuthAttempts = pgTable(
  "employee_auth_attempts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id").references(() => employees.id, {
      onDelete: "cascade",
    }),
    deviceId: uuid("device_id")
      .notNull()
      .references(() => devices.id, { onDelete: "cascade" }),
    failedCount: integer("failed_count").notNull().default(0),
    windowStartedAt: timestamp("window_started_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uqOrgEmployeeDevice: uniqueIndex(
      "uq_employee_auth_attempts_org_employee_device",
    )
      .on(t.orgId, t.employeeId, t.deviceId)
      .where(sql`${t.employeeId} IS NOT NULL`),
    uqOrgDeviceUnknown: uniqueIndex(
      "uq_employee_auth_attempts_org_device_unknown",
    )
      .on(t.orgId, t.deviceId)
      .where(sql`${t.employeeId} IS NULL`),
    idxDevice: index("idx_employee_auth_attempts_device").on(t.deviceId),
  }),
);

export type EmployeeAuthAttempt = InferSelectModel<typeof employeeAuthAttempts>;
export type NewEmployeeAuthAttempt = InferInsertModel<
  typeof employeeAuthAttempts
>;

/** EMP.1b.3 — Management audit trail (no secrets). */
export const employeeManagementEvents = pgTable(
  "employee_management_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    targetEmployeeId: uuid("target_employee_id").references(() => employees.id, {
      onDelete: "set null",
    }),
    actorType: varchar("actor_type", { length: 32 }).notNull(),
    actorId: uuid("actor_id").notNull(),
    deviceId: uuid("device_id").references(() => devices.id, {
      onDelete: "set null",
    }),
    action: varchar("action", { length: 64 }).notNull(),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    idxOrgCreated: index("idx_employee_management_events_org_created").on(
      t.orgId,
      t.createdAt,
    ),
    idxTarget: index("idx_employee_management_events_target").on(
      t.targetEmployeeId,
      t.createdAt,
    ),
  }),
);

export type EmployeeManagementEvent = InferSelectModel<
  typeof employeeManagementEvents
>;
export type NewEmployeeManagementEvent = InferInsertModel<
  typeof employeeManagementEvents
>;

/**
 * AUDIT.LOGIN.1 — Append-only employee authentication audit (migration 048).
 * employee_id / device_id / session_id are server-verified plain UUIDs (no FK)
 * so the trail survives later row changes; org deletion cascades.
 * Never holds PINs, PIN hashes, tokens, authorization headers or request bodies.
 */
export const employeeAuthEvents = pgTable(
  "employee_auth_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orgId: uuid("org_id")
      .notNull()
      .references(() => orgs.id, { onDelete: "cascade" }),
    employeeId: uuid("employee_id"),
    deviceId: uuid("device_id"),
    sessionId: uuid("session_id"),
    eventType: varchar("event_type", { length: 32 }).notNull(),
    reasonCode: varchar("reason_code", { length: 64 }),
    revocationReason: varchar("revocation_reason", { length: 64 }),
    requestId: varchar("request_id", { length: 128 }),
    dedupeKey: varchar("dedupe_key", { length: 200 }),
    metadata: jsonb("metadata")
      .$type<Record<string, unknown>>()
      .notNull()
      .default({}),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => ({
    uqDedupe: uniqueIndex("uq_employee_auth_events_dedupe")
      .on(t.dedupeKey)
      .where(sql`${t.dedupeKey} IS NOT NULL`),
    idxOrgCreated: index("idx_employee_auth_events_org_created").on(
      t.orgId,
      t.createdAt,
    ),
    idxOrgEmployeeCreated: index("idx_employee_auth_events_org_employee_created")
      .on(t.orgId, t.employeeId, t.createdAt)
      .where(sql`${t.employeeId} IS NOT NULL`),
  }),
);

export type EmployeeAuthEvent = InferSelectModel<typeof employeeAuthEvents>;
export type NewEmployeeAuthEvent = InferInsertModel<typeof employeeAuthEvents>;
