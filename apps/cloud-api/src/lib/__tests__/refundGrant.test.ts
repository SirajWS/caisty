import { describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";

import { env } from "../../config/env.js";
import { signCatalogGrant } from "../catalogGrant.js";
import { signPortalToken } from "../portalJwt.js";
import {
  assertRefundGrantMatchesDevice,
  extractRefundGrantToken,
  signRefundGrant,
  verifyRefundGrant,
} from "../refundGrant.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";

describe("refundGrant", () => {
  it("accepts a refund grant and rejects catalog.write and portal JWTs", () => {
    const signed = signRefundGrant({
      customerId: CUSTOMER,
      orgId: ORG,
      deviceId: DEVICE,
    });
    expect(verifyRefundGrant(signed.token).ok).toBe(true);
    expect(verifyRefundGrant(signCatalogGrant({ customerId: CUSTOMER, orgId: ORG, deviceId: DEVICE }).token).ok).toBe(
      false,
    );
    expect(verifyRefundGrant(signPortalToken({ customerId: CUSTOMER, orgId: ORG })).ok).toBe(false);
  });

  it("rejects missing and expired grants", () => {
    expect(verifyRefundGrant("").ok).toBe(false);
    const expired = jwt.sign(
      {
        typ: "pos_refund_grant",
        scope: "refund.execute",
        customerId: CUSTOMER,
        orgId: ORG,
        deviceId: DEVICE,
        exp: Math.floor(Date.now() / 1000) - 30,
      },
      env.JWT_SECRET,
    );
    const result = verifyRefundGrant(expired);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.code).toBe("GRANT_EXPIRED");
  });

  it("rejects the wrong organization or device", () => {
    const signed = signRefundGrant({
      customerId: CUSTOMER,
      orgId: ORG,
      deviceId: DEVICE,
    });
    const verified = verifyRefundGrant(signed.token);
    expect(verified.ok).toBe(true);
    if (!verified.ok) return;
    expect(
      assertRefundGrantMatchesDevice(verified.payload, {
        orgId: "99999999-9999-9999-9999-999999999999",
        deviceId: DEVICE,
      }).ok,
    ).toBe(false);
    expect(
      assertRefundGrantMatchesDevice(verified.payload, {
        orgId: ORG,
        deviceId: "44444444-4444-4444-4444-444444444444",
      }).ok,
    ).toBe(false);
  });

  it("reads the grant from Authorization", () => {
    expect(extractRefundGrantToken({ headers: { authorization: "Bearer abc" } })).toBe("abc");
    expect(extractRefundGrantToken({ headers: {} })).toBe("");
  });
});
