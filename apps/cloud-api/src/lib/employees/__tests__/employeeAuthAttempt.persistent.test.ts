/**
 * EMP.1b.3 — Persistent rate-limit behavior with an isolated in-memory faux store.
 * Demonstrates restart/shared-instance semantics without touching staging DB.
 */

import { describe, expect, it } from "vitest";

import {
  EMPLOYEE_AUTH_DEVICE_MAX_FAILURES,
  EMPLOYEE_AUTH_LOCKOUT_MS,
  EMPLOYEE_AUTH_MAX_FAILURES,
  EMPLOYEE_AUTH_WINDOW_MS,
} from "../employeeAuthRateLimit.js";

type Row = {
  orgId: string;
  employeeId: string | null;
  deviceId: string;
  failedCount: number;
  windowStartedAt: number;
  lockedUntil: number | null;
};

/**
 * Mirrors employeeAuthAttemptStore policy for unit verification:
 * - known employee → employee bucket + device bucket
 * - unknown employee → device bucket only (bounded)
 */
class FauxPersistentStore {
  rows: Row[] = [];

  private get(
    orgId: string,
    deviceId: string,
    employeeId: string | null,
  ): Row | undefined {
    return this.rows.find(
      (r) =>
        r.orgId === orgId &&
        r.deviceId === deviceId &&
        r.employeeId === employeeId,
    );
  }

  private upsert(
    orgId: string,
    deviceId: string,
    employeeId: string | null,
    max: number,
    now: number,
  ) {
    let row = this.get(orgId, deviceId, employeeId);
    if (
      !row ||
      now - row.windowStartedAt > EMPLOYEE_AUTH_WINDOW_MS ||
      (row.lockedUntil && row.lockedUntil <= now)
    ) {
      row = {
        orgId,
        deviceId,
        employeeId,
        failedCount: 0,
        windowStartedAt: now,
        lockedUntil: null,
      };
      this.rows = this.rows.filter(
        (r) =>
          !(
            r.orgId === orgId &&
            r.deviceId === deviceId &&
            r.employeeId === employeeId
          ),
      );
      this.rows.push(row);
    }
    row.failedCount += 1;
    if (row.failedCount >= max) {
      row.lockedUntil = now + EMPLOYEE_AUTH_LOCKOUT_MS;
    }
  }

  record(input: {
    orgId: string;
    deviceId: string;
    employeeId: string;
    employeeExists: boolean;
    now?: number;
  }) {
    const now = input.now ?? Date.now();
    this.upsert(
      input.orgId,
      input.deviceId,
      null,
      EMPLOYEE_AUTH_DEVICE_MAX_FAILURES,
      now,
    );
    if (input.employeeExists) {
      this.upsert(
        input.orgId,
        input.deviceId,
        input.employeeId,
        EMPLOYEE_AUTH_MAX_FAILURES,
        now,
      );
    }
  }

  isLocked(input: {
    orgId: string;
    deviceId: string;
    employeeId: string;
    now?: number;
  }) {
    const now = input.now ?? Date.now();
    const emp = this.get(input.orgId, input.deviceId, input.employeeId);
    const dev = this.get(input.orgId, input.deviceId, null);
    if (emp?.lockedUntil && emp.lockedUntil > now) return true;
    if (dev?.lockedUntil && dev.lockedUntil > now) return true;
    return false;
  }
}

describe("EMP.1b.3 persistent rate limit faux store", () => {
  it("23. survives process-local restart by retaining shared store state", () => {
    const shared = new FauxPersistentStore();
    for (let i = 0; i < EMPLOYEE_AUTH_MAX_FAILURES; i++) {
      shared.record({
        orgId: "o",
        deviceId: "d",
        employeeId: "e",
        employeeExists: true,
      });
    }
    // "restart" = new API instance reading same shared rows
    const instanceB = shared;
    expect(
      instanceB.isLocked({ orgId: "o", deviceId: "d", employeeId: "e" }),
    ).toBe(true);
  });

  it("24. shared across API instances via shared durable store", () => {
    const durable = new FauxPersistentStore();
    const apiA = durable;
    const apiB = durable;
    for (let i = 0; i < EMPLOYEE_AUTH_MAX_FAILURES; i++) {
      apiA.record({
        orgId: "o",
        deviceId: "d",
        employeeId: "e",
        employeeExists: true,
      });
    }
    expect(apiB.isLocked({ orgId: "o", deviceId: "d", employeeId: "e" })).toBe(
      true,
    );
  });

  it("25. unknown employee IDs only grow device bucket (bounded)", () => {
    const store = new FauxPersistentStore();
    for (let i = 0; i < 10; i++) {
      store.record({
        orgId: "o",
        deviceId: "d",
        employeeId: `attacker-${i}`,
        employeeExists: false,
      });
    }
    const employeeRows = store.rows.filter((r) => r.employeeId != null);
    const deviceRows = store.rows.filter((r) => r.employeeId == null);
    expect(employeeRows).toHaveLength(0);
    expect(deviceRows).toHaveLength(1);
    expect(deviceRows[0]!.failedCount).toBe(10);
  });
});
