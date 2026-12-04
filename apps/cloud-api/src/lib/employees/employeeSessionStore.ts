/**
 * EMP.1b.2/1b.3 — Drizzle-backed employee session / login dependencies.
 * Never binds devices, issues licenses, or mutates seat occupancy.
 *
 * EMP.1b.3: atomic same-device session switch + persistent rate-limit hooks.
 */

import { and, eq, isNull, sql } from "drizzle-orm";

import { db } from "../../db/client.js";
import {
  employeeCredentials,
  employeePermissionOverrides,
  employeeSessions,
  employees,
} from "../../db/schema/employees.js";
import {
  checkPersistentEmployeeAuthRateLimit,
  clearPersistentEmployeeAuthFailures,
  recordPersistentEmployeeAuthFailure,
} from "./employeeAuthAttemptStore.js";
import {
  checkEmployeeAuthRateLimit,
  clearEmployeeAuthFailures,
  recordEmployeeAuthFailure,
  type RateLimitDecision,
} from "./employeeAuthRateLimit.js";
import type { EmployeeAuthMiddlewareDeps } from "./employeeAuthMiddleware.js";
import type { EmployeeLoginDeps } from "./employeeLogin.js";
import { isEmployeeAssignedToDevice } from "./employeeDeviceAssignments.js";

async function combinedCheck(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
}): Promise<RateLimitDecision> {
  const mem = checkEmployeeAuthRateLimit(input);
  if (!mem.allowed) return mem;
  try {
    return await checkPersistentEmployeeAuthRateLimit(input);
  } catch {
    // Fail closed on DB errors for auth attempts.
    return { allowed: false, retryAfterMs: 60_000, scope: "device" };
  }
}

async function combinedRecord(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
}): Promise<RateLimitDecision> {
  const mem = recordEmployeeAuthFailure(input);
  try {
    const persistent = await recordPersistentEmployeeAuthFailure(input);
    if (!persistent.allowed) return persistent;
  } catch {
    return { allowed: false, retryAfterMs: 60_000, scope: "device" };
  }
  return mem;
}

async function combinedClear(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
}): Promise<void> {
  clearEmployeeAuthFailures(input);
  try {
    await clearPersistentEmployeeAuthFailures(input);
  } catch {
    // Best-effort clear; next success path will retry.
  }
}

export function createEmployeeLoginDeps(): EmployeeLoginDeps {
  return {
    rateLimit: {
      check: combinedCheck,
      recordFailure: combinedRecord,
      clearFailures: combinedClear,
    },
    isEmployeeAssignedToDevice: (input) => isEmployeeAssignedToDevice(input),
    async findEmployeeById(employeeId) {
      const [row] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, employeeId))
        .limit(1);
      return row ?? null;
    },
    async findCredential(employeeId) {
      const [row] = await db
        .select()
        .from(employeeCredentials)
        .where(eq(employeeCredentials.employeeId, employeeId))
        .limit(1);
      if (!row) return null;
      return {
        employeeId: row.employeeId,
        orgId: row.orgId,
        pinHash: row.pinHash,
        revokedAt: row.revokedAt,
        rotatedAt: row.rotatedAt,
      };
    },
    async listOverrides(employeeId) {
      return db
        .select({
          permission: employeePermissionOverrides.permission,
          effect: employeePermissionOverrides.effect,
        })
        .from(employeePermissionOverrides)
        .where(eq(employeePermissionOverrides.employeeId, employeeId));
    },
    async createSession(input) {
      const [row] = await db
        .insert(employeeSessions)
        .values({
          id: input.id,
          orgId: input.orgId,
          employeeId: input.employeeId,
          deviceId: input.deviceId,
          tokenHash: input.tokenHash,
          issuedAt: input.issuedAt,
          expiresAt: input.expiresAt,
        })
        .returning({ id: employeeSessions.id });
      return { id: row!.id };
    },
    async revokeActiveSessionsOnDevice(input) {
      await db
        .update(employeeSessions)
        .set({
          revokedAt: new Date(),
          revocationReason: input.reason,
        })
        .where(
          and(
            eq(employeeSessions.orgId, input.orgId),
            eq(employeeSessions.deviceId, input.deviceId),
            isNull(employeeSessions.revokedAt),
          ),
        );
    },
    async issueSessionAtomic(input) {
      return db.transaction(async (tx) => {
        // Serialize same-device session switches across concurrent API workers.
        // Transaction-scoped advisory lock keyed by device id (no schema change).
        await tx.execute(
          sql`SELECT pg_advisory_xact_lock(hashtextextended(${input.deviceId}::text, 0))`,
        );
        await tx
          .update(employeeSessions)
          .set({
            revokedAt: new Date(),
            revocationReason: input.switchReason,
          })
          .where(
            and(
              eq(employeeSessions.orgId, input.orgId),
              eq(employeeSessions.deviceId, input.deviceId),
              isNull(employeeSessions.revokedAt),
            ),
          );
        const [row] = await tx
          .insert(employeeSessions)
          .values({
            id: input.id,
            orgId: input.orgId,
            employeeId: input.employeeId,
            deviceId: input.deviceId,
            tokenHash: input.tokenHash,
            issuedAt: input.issuedAt,
            expiresAt: input.expiresAt,
          })
          .returning({ id: employeeSessions.id });
        return { id: row!.id };
      });
    },
  };
}

export function createEmployeeAuthMiddlewareDeps(assertDevice: EmployeeAuthMiddlewareDeps["assertDeviceStillAuthorized"]): EmployeeAuthMiddlewareDeps {
  return {
    async findSessionById(sessionId) {
      const [row] = await db
        .select()
        .from(employeeSessions)
        .where(eq(employeeSessions.id, sessionId))
        .limit(1);
      return row ?? null;
    },
    async findEmployeeById(employeeId) {
      const [row] = await db
        .select()
        .from(employees)
        .where(eq(employees.id, employeeId))
        .limit(1);
      return row ?? null;
    },
    async findCredential(employeeId) {
      const [row] = await db
        .select()
        .from(employeeCredentials)
        .where(eq(employeeCredentials.employeeId, employeeId))
        .limit(1);
      if (!row) return null;
      return {
        employeeId: row.employeeId,
        orgId: row.orgId,
        pinHash: row.pinHash,
        revokedAt: row.revokedAt,
        rotatedAt: row.rotatedAt,
      };
    },
    async listOverrides(employeeId) {
      return db
        .select({
          permission: employeePermissionOverrides.permission,
          effect: employeePermissionOverrides.effect,
        })
        .from(employeePermissionOverrides)
        .where(eq(employeePermissionOverrides.employeeId, employeeId));
    },
    assertDeviceStillAuthorized: assertDevice,
    isEmployeeAssignedToDevice: (input) => isEmployeeAssignedToDevice(input),
  };
}

/** Default assert: device already authenticated at route layer; binding checked via session. */
export const assertDeviceAlreadyAuthenticated: EmployeeAuthMiddlewareDeps["assertDeviceStillAuthorized"] =
  async () => ({ ok: true });

export async function revokeEmployeeSession(input: {
  sessionId: string;
  orgId: string;
  deviceId: string;
  reason: string;
}): Promise<boolean> {
  const result = await db
    .update(employeeSessions)
    .set({
      revokedAt: new Date(),
      revocationReason: input.reason,
    })
    .where(
      and(
        eq(employeeSessions.id, input.sessionId),
        eq(employeeSessions.orgId, input.orgId),
        eq(employeeSessions.deviceId, input.deviceId),
        isNull(employeeSessions.revokedAt),
      ),
    )
    .returning({ id: employeeSessions.id });
  return result.length > 0;
}
