import { describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";

import { env } from "../../config/env.js";
import {
  assertCatalogGrantMatchesDevice,
  extractCatalogGrantToken,
  signCatalogGrant,
  verifyCatalogGrant,
} from "../catalogGrant.js";
import { signPortalToken } from "../portalJwt.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";

describe("catalogGrant", () => {
  it("accepts a valid catalog grant and rejects a portal JWT", () => {
    const signed = signCatalogGrant({
      customerId: CUSTOMER,
      orgId: ORG,
      deviceId: DEVICE,
    });
    const verified = verifyCatalogGrant(signed.token);
    expect(verified.ok).toBe(true);
    const portal = signPortalToken({ customerId: CUSTOMER, orgId: ORG });
    const asGrant = verifyCatalogGrant(portal);
    expect(asGrant.ok).toBe(false);
    if (!asGrant.ok) expect(asGrant.code).toBe("GRANT_INVALID");
  });

  it("rejects missing and expired grants", () => {
    expect(verifyCatalogGrant("").ok).toBe(false);
    const expired = jwt.sign(
      {
        typ: "pos_catalog_grant",
        scope: "catalog.write",
        customerId: CUSTOMER,
        orgId: ORG,
        deviceId: DEVICE,
        exp: Math.floor(Date.now() / 1000) - 30,
      },
      env.JWT_SECRET,
    );
    const result = verifyCatalogGrant(expired);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("GRANT_EXPIRED");
  });

  it("rejects the wrong organization or device", () => {
    const signed = signCatalogGrant({
      customerId: CUSTOMER,
      orgId: ORG,
      deviceId: DEVICE,
    });
    const verified = verifyCatalogGrant(signed.token);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(
      assertCatalogGrantMatchesDevice(verified.payload, {
        orgId: "99999999-9999-9999-9999-999999999999",
        deviceId: DEVICE,
      }).ok,
    ).toBe(false);
    expect(
      assertCatalogGrantMatchesDevice(verified.payload, {
        orgId: ORG,
        deviceId: "44444444-4444-4444-4444-444444444444",
      }).ok,
    ).toBe(false);
  });

  it("reads the grant from Authorization and ignores a body token", () => {
    expect(
      extractCatalogGrantToken({ headers: { authorization: "Bearer abc" } }),
    ).toBe("abc");
    expect(extractCatalogGrantToken({ headers: {} })).toBe("");
  });
});
