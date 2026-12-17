import { describe, expect, it } from "vitest";

import { demoLoginEmail } from "./demoLogin";

describe("QA-019 demo e-mail button", () => {
  it("hidden outside dev, whatever is configured", () => {
    expect(demoLoginEmail({ DEV: false, VITE_ADMIN_DEMO_EMAIL: "dev@example.test" })).toBeNull();
    expect(demoLoginEmail({})).toBeNull();
  });

  it("hidden in a dev server without explicit opt-in (QA runs a dev server)", () => {
    expect(demoLoginEmail({ DEV: true })).toBeNull();
    expect(demoLoginEmail({ DEV: true, VITE_ADMIN_DEMO_EMAIL: "  " })).toBeNull();
  });

  it("shown only for a local developer who opted in", () => {
    expect(demoLoginEmail({ DEV: true, VITE_ADMIN_DEMO_EMAIL: "dev@example.test" })).toBe("dev@example.test");
  });
});
