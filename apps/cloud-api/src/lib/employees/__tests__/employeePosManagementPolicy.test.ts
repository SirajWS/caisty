import { describe, expect, it } from "vitest";

import {
  evaluatePosEmployeeManagement,
  evaluatePosRequestedRole,
} from "../employeePosManagementPolicy.js";

const ACTOR = "admin-1";

describe("EMP.1f POS employee management policy", () => {
  it("allows CASHIER and MANAGER targets", () => {
    for (const role of ["CASHIER", "MANAGER"]) {
      for (const operation of ["deactivate", "reactivate", "reset_pin", "permissions", "update"] as const) {
        expect(
          evaluatePosEmployeeManagement({ actorEmployeeId: ACTOR, target: { id: "e2", role }, operation }),
        ).toEqual({ allowed: true });
      }
    }
  });

  it("never changes ADMIN accounts from the POS", () => {
    const res = evaluatePosEmployeeManagement({
      actorEmployeeId: ACTOR,
      target: { id: "admin-2", role: "ADMIN" },
      operation: "deactivate",
    });
    expect(res).toMatchObject({ allowed: false, statusCode: 403, code: "ADMIN_OWNER_ONLY" });
  });

  it("never changes the acting employee", () => {
    const res = evaluatePosEmployeeManagement({
      actorEmployeeId: ACTOR,
      target: { id: ACTOR, role: "ADMIN" },
      operation: "permissions",
    });
    expect(res).toMatchObject({ allowed: false, code: "SELF_MANAGEMENT_FORBIDDEN" });
  });

  it("only creates or assigns CASHIER and MANAGER", () => {
    expect(evaluatePosRequestedRole("CASHIER")).toEqual({ allowed: true });
    expect(evaluatePosRequestedRole("MANAGER")).toEqual({ allowed: true });
    expect(evaluatePosRequestedRole(undefined)).toEqual({ allowed: true });
    expect(evaluatePosRequestedRole("ADMIN")).toMatchObject({ allowed: false, code: "ADMIN_OWNER_ONLY" });
    expect(
      evaluatePosEmployeeManagement({
        actorEmployeeId: ACTOR,
        target: { id: "e2", role: "CASHIER" },
        operation: "update",
        requestedRole: "ADMIN",
      }),
    ).toMatchObject({ allowed: false, code: "ADMIN_OWNER_ONLY" });
  });
});
