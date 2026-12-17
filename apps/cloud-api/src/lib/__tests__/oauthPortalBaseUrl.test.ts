import { describe, expect, it } from "vitest";
import { resolveOAuthPortalBaseUrl } from "../oauthPortalBaseUrl.js";

describe("resolveOAuthPortalBaseUrl (FIX.02)", () => {
  it("respects a configured QA portal in development instead of forcing localhost:5173", () => {
    expect(resolveOAuthPortalBaseUrl("http://127.0.0.1:5275", "development")).toBe("http://127.0.0.1:5275");
  });

  it("keeps the standard development default", () => {
    expect(resolveOAuthPortalBaseUrl("http://localhost:5173", "development")).toBe("http://localhost:5173");
    expect(resolveOAuthPortalBaseUrl("", "development")).toBe("http://localhost:5173");
  });

  it("keeps the configured production portal and its default", () => {
    expect(resolveOAuthPortalBaseUrl("https://www.caisty.com", "production")).toBe("https://www.caisty.com");
    expect(resolveOAuthPortalBaseUrl("", "production")).toBe("https://www.caisty.com");
  });

  it("never redirects to the admin app", () => {
    expect(resolveOAuthPortalBaseUrl("http://localhost:5175", "development")).toBe("http://localhost:5173");
    expect(resolveOAuthPortalBaseUrl("https://admin.caisty.com", "production")).toBe("https://www.caisty.com");
  });

  it("strips trailing slashes", () => {
    expect(resolveOAuthPortalBaseUrl("http://127.0.0.1:5275/", "development")).toBe("http://127.0.0.1:5275");
  });
});
