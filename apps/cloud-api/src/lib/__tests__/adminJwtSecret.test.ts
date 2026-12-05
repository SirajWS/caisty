import { describe, expect, it } from "vitest";

import { resolveAdminJwtSecret } from "../adminJwt.js";

/** SECURITY.SECRETS.1b — admin token secret separation. */
describe("resolveAdminJwtSecret", () => {
  const jwt = "j".repeat(64);
  const admin = "a".repeat(64);

  it("uses a separate ADMIN_JWT_SECRET when configured", () => {
    expect(resolveAdminJwtSecret(admin, jwt, "development")).toBe(admin);
    expect(resolveAdminJwtSecret(`  ${admin}  `, jwt, "production")).toBe(admin);
  });

  it("refuses an ADMIN_JWT_SECRET equal to JWT_SECRET", () => {
    expect(() => resolveAdminJwtSecret(jwt, jwt, "development")).toThrow(/must differ/);
  });

  it("requires ADMIN_JWT_SECRET in production", () => {
    expect(() => resolveAdminJwtSecret(undefined, jwt, "production")).toThrow(/required in production/);
    expect(() => resolveAdminJwtSecret("  ", jwt, "production")).toThrow(/required in production/);
  });

  it("falls back to JWT_SECRET only outside production", () => {
    expect(resolveAdminJwtSecret(undefined, jwt, "development")).toBe(jwt);
    expect(resolveAdminJwtSecret(undefined, jwt, "test")).toBe(jwt);
  });
});
