/**
 * EMP.1b.3 — Persistent authentication attempt tracking (DB-backed).
 *
 * Source of truth for multi-instance / restart durability.
 * Complements in-memory limiter; login uses both (fail closed on either).
 *
 * Unknown / non-existent employee IDs only increment the device-wide bucket
 * (employee_id NULL) to prevent unbounded storage from attacker IDs.
 */

import { and, eq, isNull, lt, or } from "drizzle-orm";

import { db } from "../../db/client.js";
import { employeeAuthAttempts, employees } from "../../db/schema/employees.js";
import {
  EMPLOYEE_AUTH_DEVICE_MAX_FAILURES,
  EMPLOYEE_AUTH_LOCKOUT_MS,
  EMPLOYEE_AUTH_MAX_FAILURES,
  EMPLOYEE_AUTH_WINDOW_MS,
  type RateLimitDecision,
} from "./employeeAuthRateLimit.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

function decisionFromRow(
  row: { failedCount: number; windowStartedAt: Date; lockedUntil: Date | null } | null,
  now: Date,
  maxFailures: number,
  scope: "employee" | "device",
): RateLimitDecision {
  if (!row) return { allowed: true };
  if (row.lockedUntil && row.lockedUntil.getTime() > now.getTime()) {
    return {
      allowed: false,
      retryAfterMs: row.lockedUntil.getTime() - now.getTime(),
      scope,
    };
  }
  if (now.getTime() - row.windowStartedAt.getTime() > EMPLOYEE_AUTH_WINDOW_MS) {
    return { allowed: true };
  }
  if (row.failedCount >= maxFailures && row.lockedUntil && row.lockedUntil.getTime() > now.getTime()) {
    return {
      allowed: false,
      retryAfterMs: row.lockedUntil.getTime() - now.getTime(),
      scope,
    };
  }
  return { allowed: true };
}

async function loadBucket(input: {
  orgId: string;
  deviceId: string;
  employeeId: string | null;
}) {
  if (input.employeeId) {
    const [row] = await db
      .select()
      .from(employeeAuthAttempts)
      .where(
        and(
          eq(employeeAuthAttempts.orgId, input.orgId),
          eq(employeeAuthAttempts.deviceId, input.deviceId),
          eq(employeeAuthAttempts.employeeId, input.employeeId),
        ),
      )
      .limit(1);
    return row ?? null;
  }
  const [row] = await db
    .select()
    .from(employeeAuthAttempts)
    .where(
      and(
        eq(employeeAuthAttempts.orgId, input.orgId),
        eq(employeeAuthAttempts.deviceId, input.deviceId),
        isNull(employeeAuthAttempts.employeeId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function checkPersistentEmployeeAuthRateLimit(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
  now?: Date;
}): Promise<RateLimitDecision> {
  const now = input.now ?? new Date();
  const empId = isUuid(input.employeeId) ? input.employeeId : null;

  if (empId) {
    const emp = await loadBucket({
      orgId: input.orgId,
      deviceId: input.deviceId,
      employeeId: empId,
    });
    const empDecision = decisionFromRow(
      emp,
      now,
      EMPLOYEE_AUTH_MAX_FAILURES,
      "employee",
    );
    if (!empDecision.allowed) return empDecision;
  }

  const device = await loadBucket({
    orgId: input.orgId,
    deviceId: input.deviceId,
    employeeId: null,
  });
  return decisionFromRow(
    device,
    now,
    EMPLOYEE_AUTH_DEVICE_MAX_FAILURES,
    "device",
  );
}

async function upsertFailure(input: {
  orgId: string;
  deviceId: string;
  employeeId: string | null;
  maxFailures: number;
  now: Date;
}): Promise<RateLimitDecision> {
  const scope: "employee" | "device" = input.employeeId ? "employee" : "device";
  return db.transaction(async (tx) => {
    const existing = input.employeeId
      ? (
          await tx
            .select()
            .from(employeeAuthAttempts)
            .where(
              and(
                eq(employeeAuthAttempts.orgId, input.orgId),
                eq(employeeAuthAttempts.deviceId, input.deviceId),
                eq(employeeAuthAttempts.employeeId, input.employeeId),
              ),
            )
            .limit(1)
            .for("update")
        )[0]
      : (
          await tx
            .select()
            .from(employeeAuthAttempts)
            .where(
              and(
                eq(employeeAuthAttempts.orgId, input.orgId),
                eq(employeeAuthAttempts.deviceId, input.deviceId),
                isNull(employeeAuthAttempts.employeeId),
              ),
            )
            .limit(1)
            .for("update")
        )[0];

    let failures = 0;
    let windowStartedAt = input.now;
    let lockedUntil: Date | null = null;

    if (
      existing &&
      input.now.getTime() - existing.windowStartedAt.getTime() <=
        EMPLOYEE_AUTH_WINDOW_MS &&
      !(existing.lockedUntil && existing.lockedUntil.getTime() <= input.now.getTime())
    ) {
      failures = existing.failedCount;
      windowStartedAt = existing.windowStartedAt;
      lockedUntil = existing.lockedUntil;
    }

    failures += 1;
    if (failures >= input.maxFailures) {
      lockedUntil = new Date(input.now.getTime() + EMPLOYEE_AUTH_LOCKOUT_MS);
    }

    if (existing) {
      await tx
        .update(employeeAuthAttempts)
        .set({
          failedCount: failures,
          windowStartedAt,
          lockedUntil,
          updatedAt: input.now,
        })
        .where(eq(employeeAuthAttempts.id, existing.id));
    } else {
      await tx.insert(employeeAuthAttempts).values({
        orgId: input.orgId,
        employeeId: input.employeeId,
        deviceId: input.deviceId,
        failedCount: failures,
        windowStartedAt,
        lockedUntil,
        updatedAt: input.now,
      });
    }

    if (lockedUntil && lockedUntil.getTime() > input.now.getTime()) {
      return {
        allowed: false as const,
        retryAfterMs: lockedUntil.getTime() - input.now.getTime(),
        scope,
      };
    }
    return { allowed: true as const };
  });
}

export async function recordPersistentEmployeeAuthFailure(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
  now?: Date;
}): Promise<RateLimitDecision> {
  const now = input.now ?? new Date();

  // Always bump device-wide bucket.
  const deviceDecision = await upsertFailure({
    orgId: input.orgId,
    deviceId: input.deviceId,
    employeeId: null,
    maxFailures: EMPLOYEE_AUTH_DEVICE_MAX_FAILURES,
    now,
  });

  // Per-employee only when the employee exists (FK-safe, bounded storage).
  let employeeDecision: RateLimitDecision = { allowed: true };
  if (isUuid(input.employeeId)) {
    const [exists] = await db
      .select({ id: employees.id })
      .from(employees)
      .where(
        and(
          eq(employees.id, input.employeeId),
          eq(employees.orgId, input.orgId),
        ),
      )
      .limit(1);
    if (exists) {
      employeeDecision = await upsertFailure({
        orgId: input.orgId,
        deviceId: input.deviceId,
        employeeId: input.employeeId,
        maxFailures: EMPLOYEE_AUTH_MAX_FAILURES,
        now,
      });
    }
  }

  if (!employeeDecision.allowed) return employeeDecision;
  if (!deviceDecision.allowed) return deviceDecision;
  return checkPersistentEmployeeAuthRateLimit(input);
}

export async function clearPersistentEmployeeAuthFailures(input: {
  orgId: string;
  employeeId: string;
  deviceId: string;
}): Promise<void> {
  if (!isUuid(input.employeeId)) return;
  await db
    .delete(employeeAuthAttempts)
    .where(
      and(
        eq(employeeAuthAttempts.orgId, input.orgId),
        eq(employeeAuthAttempts.deviceId, input.deviceId),
        eq(employeeAuthAttempts.employeeId, input.employeeId),
      ),
    );
}

/** Remove expired attempt rows (safe cleanup; never deletes active lockouts). */
export async function cleanupExpiredEmployeeAuthAttempts(
  now = new Date(),
): Promise<number> {
  const cutoff = new Date(now.getTime() - EMPLOYEE_AUTH_WINDOW_MS);
  const deleted = await db
    .delete(employeeAuthAttempts)
    .where(
      and(
        lt(employeeAuthAttempts.windowStartedAt, cutoff),
        or(
          isNull(employeeAuthAttempts.lockedUntil),
          lt(employeeAuthAttempts.lockedUntil, now),
        ),
      ),
    )
    .returning({ id: employeeAuthAttempts.id });
  return deleted.length;
}

/** Test helper — wipe attempts for an org/device (isolated fixtures only). */
export async function _deleteEmployeeAuthAttemptsForTests(input: {
  orgId: string;
  deviceId?: string;
}): Promise<void> {
  if (input.deviceId) {
    await db
      .delete(employeeAuthAttempts)
      .where(
        and(
          eq(employeeAuthAttempts.orgId, input.orgId),
          eq(employeeAuthAttempts.deviceId, input.deviceId),
        ),
      );
    return;
  }
  await db
    .delete(employeeAuthAttempts)
    .where(eq(employeeAuthAttempts.orgId, input.orgId));
}
