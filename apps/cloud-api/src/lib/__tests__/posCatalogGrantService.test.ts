import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  mockSelect: vi.fn(),
  findDeviceById: vi.fn(),
}));

vi.mock("../../db/client.js", () => ({
  db: { select: mocks.mockSelect },
}));

vi.mock("../deviceLifecycleService.js", () => ({
  findDeviceById: mocks.findDeviceById,
}));

import {
  assertActivePortalCatalogAccount,
  assertCatalogGrantAccount,
  issuePosCatalogGrant,
} from "../posCatalogGrantService.js";

const ORG = "11111111-1111-1111-1111-111111111111";
const OTHER = "99999999-9999-9999-9999-999999999999";
const DEVICE = "33333333-3333-3333-3333-333333333333";
const CUSTOMER = "55555555-5555-4555-8555-555555555555";

function selectCustomer(row: unknown) {
  mocks.mockSelect.mockReturnValue({
    from: vi.fn().mockReturnThis(),
    where: vi.fn().mockReturnThis(),
    limit: vi.fn().mockResolvedValue([row]),
  });
}

describe("issuePosCatalogGrant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("issues a device-bound grant for an active portal member", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "active",
      status: "active",
    });
    mocks.findDeviceById.mockResolvedValue({ id: DEVICE, orgId: ORG, status: "active" });
    const result = await issuePosCatalogGrant(
      { customerId: CUSTOMER, orgId: ORG },
      DEVICE,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.deviceId).toBe(DEVICE);
    expect(result.data.orgId).toBe(ORG);
    expect(result.data.scope).toBe("catalog.write");
    expect(result.data.token).toBeTruthy();
  });

  it("rejects a blocked portal account", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "blocked",
      status: "active",
    });
    const result = await issuePosCatalogGrant(
      { customerId: CUSTOMER, orgId: ORG },
      DEVICE,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("GRANT_INSUFFICIENT");
    expect(mocks.findDeviceById).not.toHaveBeenCalled();
  });

  it("rejects a device from another organization", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "active",
      status: "active",
    });
    mocks.findDeviceById.mockResolvedValue({ id: DEVICE, orgId: OTHER, status: "active" });
    const result = await issuePosCatalogGrant(
      { customerId: CUSTOMER, orgId: ORG },
      DEVICE,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("GRANT_WRONG_ORG");
  });

  it("rejects a released or blocked device", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "active",
      status: "active",
    });
    mocks.findDeviceById.mockResolvedValue({ id: DEVICE, orgId: ORG, status: "released" });
    const result = await issuePosCatalogGrant(
      { customerId: CUSTOMER, orgId: ORG },
      DEVICE,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("GRANT_WRONG_DEVICE");
  });
});

describe("assertCatalogGrantAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a blocked portal account after a grant was already issued", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "blocked",
      status: "active",
    });
    const result = await assertCatalogGrantAccount({
      typ: "pos_catalog_grant",
      scope: "catalog.write",
      customerId: CUSTOMER,
      orgId: ORG,
      deviceId: DEVICE,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("GRANT_INSUFFICIENT");
  });
});

describe("assertActivePortalCatalogAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("allows an active portal member of the organization", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "active",
      status: "active",
    });
    const result = await assertActivePortalCatalogAccount({
      customerId: CUSTOMER,
      orgId: ORG,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.orgId).toBe(ORG);
  });

  it("rejects a blocked portal account", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "blocked",
      status: "active",
    });
    const result = await assertActivePortalCatalogAccount({
      customerId: CUSTOMER,
      orgId: ORG,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("ACCOUNT_INACTIVE");
  });

  it("rejects an organization mismatch", async () => {
    selectCustomer({
      id: CUSTOMER,
      orgId: ORG,
      portalStatus: "active",
      status: "active",
    });
    const result = await assertActivePortalCatalogAccount({
      customerId: CUSTOMER,
      orgId: OTHER,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.code).toBe("ACCOUNT_WRONG_ORG");
  });
});
