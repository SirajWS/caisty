import { describe, expect, it } from "vitest";

import { refundActorLabel } from "./refundActorLabel";

describe("EMP.1e refundActorLabel", () => {
  it("prefers the employee name", () => {
    expect(refundActorLabel({ employeeName: "Khalil", actor: "portal:abc" }, "Owner")).toBe("Khalil");
  });
  it("labels owner-grant actors without exposing the raw id", () => {
    expect(refundActorLabel({ employeeName: null, actor: "portal:1c1d934c" }, "Owner")).toBe("Owner");
  });
  it("falls back to the stored actor, or null", () => {
    expect(refundActorLabel({ actor: "pos-device" }, "Owner")).toBe("pos-device");
    expect(refundActorLabel({}, "Owner")).toBeNull();
  });
});
