import { describe, expect, it } from "vitest";
import { resolvePortalReturnBase } from "./portalReturnBase";

describe("resolvePortalReturnBase (FIX.02)", () => {
  it("uses the configured portal base", () => {
    expect(resolvePortalReturnBase("http://127.0.0.1:5275/", "http://localhost:5173")).toBe("http://127.0.0.1:5275");
  });
  it("falls back to the current origin (QA, dev and production)", () => {
    expect(resolvePortalReturnBase(undefined, "http://127.0.0.1:5275")).toBe("http://127.0.0.1:5275");
    expect(resolvePortalReturnBase("", "http://localhost:5173")).toBe("http://localhost:5173");
    expect(resolvePortalReturnBase("  ", "https://www.caisty.com")).toBe("https://www.caisty.com");
  });
});
