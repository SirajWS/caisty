/**
 * EMP.DEVICE.1 — Employee ↔ device assignments (in-memory store, no database).
 */

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

import {
  assignEmployeeToDevice,
  evaluateDeviceAssignability,
  isEmployeeAssignedToDevice,
  listDeviceEmployeeAssignments,
  listEmployeeDeviceAssignments,
  unassignEmployeeFromDevice,
  type ActiveAssignment,
  type AssignmentDevice,
  type AssignmentEmployee,
  type AssignmentLicense,
  type EmployeeDeviceAssignmentStore,
} from "../employeeDeviceAssignments.js";
import { hashEmployeePin } from "../employeeCredentials.js";
import { loginEmployeeWithPin, type EmployeeLoginDeps } from "../employeeLogin.js";
import {
  authorizeEmployeeSession,
  type EmployeeAuthMiddlewareDeps,
} from "../employeeAuthMiddleware.js";
import { EMPLOYEE_AUDIT_ACTIONS } from "../employeeAudit.js";

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const OWNER = "11111111-1111-4111-8111-111111111111";
const EMP_A = "e0000000-0000-4000-8000-00000000000a";
const EMP_B = "e0000000-0000-4000-8000-00000000000b";
const EMP_FOREIGN = "e0000000-0000-4000-8000-0000000000ff";
const EMP_OFF = "e0000000-0000-4000-8000-00000000000c";
const DEV_1 = "d0000000-0000-4000-8000-000000000001";
const DEV_2 = "d0000000-0000-4000-8000-000000000002";
const DEV_FOREIGN = "d0000000-0000-4000-8000-0000000000ff";
const DEV_BLOCKED = "d0000000-0000-4000-8000-000000000003";

const owner = {
  actorType: "merchant_owner" as const,
  customerId: OWNER,
  orgId: ORG,
  email: null,
  ownership: "organization_owner" as const,
};

function employee(id: string, orgId = ORG, status = "active"): AssignmentEmployee {
  return {
    id,
    orgId,
    displayName: id.slice(-2),
    role: "CASHIER",
    status,
    deactivatedAt: status === "active" ? null : new Date(),
  };
}

function device(id: string, orgId = ORG, overrides: Partial<AssignmentDevice> = {}): AssignmentDevice {
  return {
    id,
    orgId,
    name: id.slice(-2),
    status: "active",
    licenseId: orgId === ORG ? "lic-1" : "lic-b",
    archivedAt: null,
    stationCode: null,
    ...overrides,
  };
}

type Session = { id: string; orgId: string; employeeId: string; deviceId: string; revokedAt: Date | null };

function memoryStore() {
  const employees = new Map<string, AssignmentEmployee>([
    [EMP_A, employee(EMP_A)],
    [EMP_B, employee(EMP_B)],
    [EMP_OFF, employee(EMP_OFF, ORG, "inactive")],
    [EMP_FOREIGN, employee(EMP_FOREIGN, ORG_B)],
  ]);
  const devices = new Map<string, AssignmentDevice>([
    [DEV_1, device(DEV_1)],
    [DEV_2, device(DEV_2)],
    [DEV_BLOCKED, device(DEV_BLOCKED, ORG, { status: "blocked" })],
    [DEV_FOREIGN, device(DEV_FOREIGN, ORG_B)],
  ]);
  const licenses = new Map<string, AssignmentLicense>([
    ["lic-1", { id: "lic-1", orgId: ORG, status: "active" }],
    ["lic-b", { id: "lic-b", orgId: ORG_B, status: "active" }],
  ]);
  const rows: (ActiveAssignment & { revokedAt: Date | null })[] = [];
  const sessions: Session[] = [];
  const audits: { action: string; employeeId: string; deviceId: string; metadata?: unknown }[] = [];
  let seq = 0;
  const active = (o: string, e: string, d: string) =>
    rows.find((r) => r.orgId === o && r.employeeId === e && r.deviceId === d && !r.revokedAt) ?? null;

  const store: EmployeeDeviceAssignmentStore = {
    findEmployee: vi.fn(async (id) => employees.get(id) ?? null),
    findDevice: vi.fn(async (id) => devices.get(id) ?? null),
    findLicense: vi.fn(async (id) => licenses.get(id) ?? null),
    findActiveAssignment: vi.fn(async ({ orgId, employeeId, deviceId }) => active(orgId, employeeId, deviceId)),
    insertAssignment: vi.fn(async ({ orgId, employeeId, deviceId }) => {
      const existing = active(orgId, employeeId, deviceId);
      if (existing) return existing;
      const row = { id: `as-${++seq}`, orgId, employeeId, deviceId, assignedAt: new Date(), revokedAt: null };
      rows.push(row);
      return row;
    }),
    revokeAssignment: vi.fn(async ({ orgId, employeeId, deviceId }) => {
      const row = active(orgId, employeeId, deviceId);
      if (!row) return null;
      row.revokedAt = new Date();
      let n = 0;
      for (const s of sessions) {
        if (s.orgId === orgId && s.employeeId === employeeId && s.deviceId === deviceId && !s.revokedAt) {
          s.revokedAt = new Date();
          n += 1;
        }
      }
      return { sessionsRevoked: n };
    }),
    listActiveForDevice: vi.fn(async (o, d) => rows.filter((r) => r.orgId === o && r.deviceId === d && !r.revokedAt)),
    listActiveForEmployee: vi.fn(async (o, e) => rows.filter((r) => r.orgId === o && r.employeeId === e && !r.revokedAt)),
    audit: vi.fn(async (input) => {
      audits.push(input);
    }),
  };
  return { store, rows, sessions, audits, devices, licenses };
}

describe("EMP.DEVICE.1 owner assignment management", () => {
  it("owner assigns an employee to a licensed device (idempotent, audited once)", async () => {
    const { store, audits } = memoryStore();
    const first = await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store);
    expect(first).toMatchObject({ ok: true, created: true, assignment: { employeeId: EMP_A, deviceId: DEV_1 } });
    const again = await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store);
    expect(again).toMatchObject({ ok: true, created: false });
    expect(audits.map((a) => a.action)).toEqual(["employee.device_assigned"]);
  });

  it("supports many employees per device and many devices per employee", async () => {
    const { store } = memoryStore();
    for (const [e, d] of [
      [EMP_A, DEV_1],
      [EMP_B, DEV_1],
      [EMP_A, DEV_2],
    ]) {
      expect((await assignEmployeeToDevice({ actor: owner, employeeId: e, deviceId: d }, store)).ok).toBe(true);
    }
    const byDevice = await listDeviceEmployeeAssignments({ actor: owner, deviceId: DEV_1 }, store);
    expect(byDevice.ok && byDevice.assignments.map((a) => a.employeeId).sort()).toEqual([EMP_A, EMP_B].sort());
    const byEmployee = await listEmployeeDeviceAssignments({ actor: owner, employeeId: EMP_A }, store);
    expect(byEmployee.ok && byEmployee.assignments.map((a) => a.deviceId).sort()).toEqual([DEV_1, DEV_2].sort());
  });

  it("only the verified organization owner may manage assignments", async () => {
    const { store } = memoryStore();
    const notOwners = [
      null,
      { actorType: "employee_admin", employeeId: EMP_A, orgId: ORG, role: "ADMIN" },
      { ...owner, ownership: undefined }, // pre-EMP.OWNER.1 shape
      { ...owner, actorType: "device" },
      { ...owner, orgId: "" },
    ];
    for (const actor of notOwners) {
      for (const call of [
        () => assignEmployeeToDevice({ actor, employeeId: EMP_A, deviceId: DEV_1 }, store),
        () => unassignEmployeeFromDevice({ actor, employeeId: EMP_A, deviceId: DEV_1 }, store),
        () => listDeviceEmployeeAssignments({ actor, deviceId: DEV_1 }, store),
        () => listEmployeeDeviceAssignments({ actor, employeeId: EMP_A }, store),
      ]) {
        expect(await call()).toMatchObject({ ok: false, statusCode: 403, code: "OWNER_REQUIRED" });
      }
    }
    expect(store.findEmployee).not.toHaveBeenCalled();
    expect(store.insertAssignment).not.toHaveBeenCalled();
  });

  it("enforces organization isolation with 404 (no cross-org disclosure)", async () => {
    const { store } = memoryStore();
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_FOREIGN, deviceId: DEV_1 }, store)).toMatchObject({
      statusCode: 404,
      code: "EMPLOYEE_NOT_FOUND",
    });
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_FOREIGN }, store)).toMatchObject({
      statusCode: 404,
      code: "DEVICE_NOT_FOUND",
    });
    expect(await listDeviceEmployeeAssignments({ actor: owner, deviceId: DEV_FOREIGN }, store)).toMatchObject({
      statusCode: 404,
    });
    expect(await listEmployeeDeviceAssignments({ actor: owner, employeeId: EMP_FOREIGN }, store)).toMatchObject({
      statusCode: 404,
    });
    expect(store.insertAssignment).not.toHaveBeenCalled();
  });

  it("rejects inactive employees and invalid ids", async () => {
    const { store } = memoryStore();
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_OFF, deviceId: DEV_1 }, store)).toMatchObject({
      statusCode: 409,
      code: "EMPLOYEE_INACTIVE",
    });
    for (const bad of ["", "x", "1; drop", null, undefined]) {
      expect(await assignEmployeeToDevice({ actor: owner, employeeId: bad, deviceId: DEV_1 }, store)).toMatchObject({
        statusCode: 400,
        code: "INVALID_ID",
      });
    }
  });

  it("rejects unlicensed, blocked, pending, released, rejected or archived devices", async () => {
    const { store, devices, licenses } = memoryStore();
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_BLOCKED }, store)).toMatchObject({
      statusCode: 409,
      code: "DEVICE_NOT_ASSIGNABLE",
    });
    const cases: Partial<AssignmentDevice>[] = [
      { status: "pending_approval" },
      { status: "released" },
      { status: "rejected" },
      { status: "weird" },
      { archivedAt: new Date() },
      { licenseId: null },
      { licenseId: "missing" },
    ];
    for (const c of cases) {
      devices.set(DEV_2, device(DEV_2, ORG, c));
      expect(
        await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_2 }, store),
        JSON.stringify(c),
      ).toMatchObject({ code: "DEVICE_NOT_ASSIGNABLE" });
    }
    devices.set(DEV_2, device(DEV_2));
    licenses.set("lic-1", { id: "lic-1", orgId: ORG, status: "revoked" });
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_2 }, store)).toMatchObject({
      code: "DEVICE_NOT_ASSIGNABLE",
    });
    licenses.set("lic-1", { id: "lic-1", orgId: ORG_B, status: "active" });
    expect(await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_2 }, store)).toMatchObject({
      code: "DEVICE_NOT_ASSIGNABLE",
    });
    expect(store.insertAssignment).not.toHaveBeenCalled();
  });

  it("assignability rule matches POS device authentication", () => {
    const lic = { id: "lic-1", orgId: ORG, status: "active" };
    expect(evaluateDeviceAssignability({ orgId: ORG, device: device(DEV_1), license: lic })).toEqual({ ok: true });
    expect(evaluateDeviceAssignability({ orgId: ORG_B, device: device(DEV_1), license: lic })).toEqual({
      ok: false,
      reason: "DEVICE_NOT_FOUND",
    });
  });

  it("unassign revokes the employee's live sessions on that device only", async () => {
    const { store, sessions, audits } = memoryStore();
    await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store);
    await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_2 }, store);
    await assignEmployeeToDevice({ actor: owner, employeeId: EMP_B, deviceId: DEV_1 }, store);
    sessions.push(
      { id: "s1", orgId: ORG, employeeId: EMP_A, deviceId: DEV_1, revokedAt: null },
      { id: "s2", orgId: ORG, employeeId: EMP_A, deviceId: DEV_2, revokedAt: null },
      { id: "s3", orgId: ORG, employeeId: EMP_B, deviceId: DEV_1, revokedAt: null },
    );
    const r = await unassignEmployeeFromDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store);
    expect(r).toEqual({ ok: true, sessionsRevoked: 1 });
    expect(sessions.find((s) => s.id === "s1")!.revokedAt).not.toBeNull();
    expect(sessions.find((s) => s.id === "s2")!.revokedAt).toBeNull();
    expect(sessions.find((s) => s.id === "s3")!.revokedAt).toBeNull();
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: EMP_A, deviceId: DEV_1 }, store)).toBe(false);
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: EMP_A, deviceId: DEV_2 }, store)).toBe(true);
    expect(audits.at(-1)).toMatchObject({ action: "employee.device_unassigned", metadata: { sessionsRevoked: 1 } });

    expect(await unassignEmployeeFromDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store)).toMatchObject({
      statusCode: 404,
      code: "ASSIGNMENT_NOT_FOUND",
    });
  });

  it("isEmployeeAssignedToDevice is default deny", async () => {
    const { store } = memoryStore();
    await assignEmployeeToDevice({ actor: owner, employeeId: EMP_A, deviceId: DEV_1 }, store);
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: EMP_A, deviceId: DEV_1 }, store)).toBe(true);
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: EMP_B, deviceId: DEV_1 }, store)).toBe(false);
    expect(await isEmployeeAssignedToDevice({ orgId: ORG_B, employeeId: EMP_A, deviceId: DEV_1 }, store)).toBe(false);
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: "", deviceId: DEV_1 }, store)).toBe(false);
    const broken = {
      findActiveAssignment: async () => {
        throw new Error("relation does not exist");
      },
    };
    expect(await isEmployeeAssignedToDevice({ orgId: ORG, employeeId: EMP_A, deviceId: DEV_1 }, broken)).toBe(false);
  });

  it("audit actions are registered", () => {
    expect(EMPLOYEE_AUDIT_ACTIONS).toContain("employee.device_assigned");
    expect(EMPLOYEE_AUDIT_ACTIONS).toContain("employee.device_unassigned");
  });
});

describe("EMP.DEVICE.1 server-side enforcement in login and sessions", () => {
  const noRateLimit = {
    check: () => ({ allowed: true as const, retryAfterMs: 0, scope: "device" as const }),
    recordFailure: vi.fn(() => ({ allowed: true as const, retryAfterMs: 0, scope: "device" as const })),
    clearFailures: () => {},
  };

  async function setup(assigned: boolean | undefined) {
    const { pinHash } = await hashEmployeePin("4321");
    const sessions = new Map<string, {
      id: string; orgId: string; employeeId: string; deviceId: string;
      tokenHash: string; issuedAt: Date; expiresAt: Date; revokedAt: Date | null;
    }>();
    const emp = {
      id: EMP_A,
      orgId: ORG,
      displayName: "Ada",
      role: "CASHIER",
      status: "active",
      createdAt: new Date(),
      updatedAt: new Date(),
      deactivatedAt: null,
    };
    const findCredential = vi.fn(async () => ({
      employeeId: EMP_A,
      orgId: ORG,
      pinHash,
      revokedAt: null,
      rotatedAt: null,
    }));
    const deps: EmployeeLoginDeps = {
      rateLimit: noRateLimit,
      findEmployeeById: async () => emp,
      findCredential,
      listOverrides: async () => [],
      createSession: async (input) => {
        sessions.set(input.id, { ...input, revokedAt: null });
        return { id: input.id };
      },
      ...(assigned === undefined ? {} : { isEmployeeAssignedToDevice: async () => assigned }),
    };
    return { deps, sessions, emp, findCredential, pinHash };
  }

  const loginInput = {
    device: { orgId: ORG, deviceId: DEV_1, licenseId: "lic-1" },
    employeeId: EMP_A,
    pin: "4321",
  };

  it("login succeeds only with an active assignment to the device", async () => {
    const { deps } = await setup(true);
    expect(await loginEmployeeWithPin(loginInput, deps)).toMatchObject({ ok: true });
  });

  it("unassigned employee gets the generic failure before any PIN check", async () => {
    const { deps, findCredential } = await setup(false);
    expect(await loginEmployeeWithPin(loginInput, deps)).toMatchObject({ ok: false, code: "AUTH_FAILED" });
    expect(findCredential).not.toHaveBeenCalled();
    expect(noRateLimit.recordFailure).toHaveBeenCalled();
  });

  it("login without an assignment hook is denied (no implicit device access)", async () => {
    const { deps } = await setup(undefined);
    expect(await loginEmployeeWithPin(loginInput, deps)).toMatchObject({ ok: false, code: "AUTH_FAILED" });
  });

  it("an existing session stops working once the assignment is revoked", async () => {
    const { deps, sessions, emp, pinHash } = await setup(true);
    const login = await loginEmployeeWithPin(loginInput, deps);
    expect(login.ok).toBe(true);
    if (!login.ok) return;
    let assigned = true;
    const authDeps: EmployeeAuthMiddlewareDeps = {
      findSessionById: async (id) => sessions.get(id) ?? null,
      findEmployeeById: async () => emp,
      findCredential: async () => ({ employeeId: EMP_A, orgId: ORG, pinHash, revokedAt: null, rotatedAt: null }),
      listOverrides: async () => [],
      assertDeviceStillAuthorized: async () => ({ ok: true }),
      isEmployeeAssignedToDevice: async () => assigned,
    };
    const input = { bearerToken: login.token, deviceOrgId: ORG, deviceId: DEV_1 };
    expect((await authorizeEmployeeSession(input, authDeps)).ok).toBe(true);
    assigned = false;
    expect(await authorizeEmployeeSession(input, authDeps)).toMatchObject({
      ok: false,
      statusCode: 401,
      code: "SESSION_ASSIGNMENT_REVOKED",
    });
    const { isEmployeeAssignedToDevice: _omit, ...withoutHook } = authDeps;
    expect(await authorizeEmployeeSession(input, withoutHook)).toMatchObject({
      ok: false,
      code: "SESSION_ASSIGNMENT_REVOKED",
    });
  });
});

describe("EMP.DEVICE.1 migration and wiring (static)", () => {
  const root = path.resolve(__dirname, "../../../..");
  const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

  it("migration 047 is additive and grants nothing implicitly", () => {
    const sql = read("drizzle/047_employee_device_assignments.sql");
    expect(sql).toMatch(/CREATE TABLE IF NOT EXISTS employee_device_assignments/);
    expect(sql).toMatch(/WHERE revoked_at IS NULL/);
    expect(sql).not.toMatch(/^\s*(INSERT|UPDATE|DELETE|DROP|TRUNCATE)\b/im);
    expect(sql).not.toMatch(/ALTER TABLE\s+(customers|licenses|devices|employees|orgs)\b/i);
  });

  it("POS directory is scoped by the authenticated device and DB deps enforce assignments", () => {
    expect(read("src/routes/pos-employees.ts")).toMatch(/deviceId: auth\.context\.deviceId,\s*\}\);/);
    const store = read("src/lib/employees/employeeSessionStore.ts");
    expect(store.match(/isEmployeeAssignedToDevice: \(input\) => isEmployeeAssignedToDevice\(input\)/g)).toHaveLength(2);
    expect(read("src/lib/employees/employeeManagementService.ts")).toMatch(
      /innerJoin\(\s*employeeDeviceAssignments/,
    );
    expect(read("src/server.ts")).toMatch(/await registerPortalEmployeeDeviceRoutes\(app\)/);
  });
});
