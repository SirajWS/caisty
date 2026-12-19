import { describe, expect, it } from "vitest";
import { activeNavPath } from "./adminNavActive";

const PATHS = ["/", "/customers", "/licenses", "/devices", "/pos-releases", "/licenses/portal"];

describe("activeNavPath (CLOUD.01)", () => {
  it("highlights only the most specific entry", () => {
    expect(activeNavPath("/licenses/portal", PATHS)).toBe("/licenses/portal");
    expect(activeNavPath("/licenses", PATHS)).toBe("/licenses");
    expect(activeNavPath("/licenses/abc-123", PATHS)).toBe("/licenses");
  });
  it("matches detail routes on segment boundaries only", () => {
    expect(activeNavPath("/customers/42", PATHS)).toBe("/customers");
    expect(activeNavPath("/devices-legacy", PATHS)).toBeNull();
  });
  it("dashboard only on /", () => {
    expect(activeNavPath("/", PATHS)).toBe("/");
    expect(activeNavPath("/account", PATHS)).toBeNull();
  });
});
