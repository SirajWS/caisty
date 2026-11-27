import Fastify from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const ORG_A = "11111111-1111-1111-1111-111111111111";
const ORG_B = "99999999-9999-9999-9999-999999999999";
const CUSTOMER_A = "22222222-2222-2222-2222-222222222222";

const mocks = vi.hoisted(() => ({
  verifyPortalToken: vi.fn(),
  assertActivePortalCatalogAccount: vi.fn(),
  storePosCatalogImage: vi.fn(),
}));

vi.mock("../../lib/portalJwt.js", () => ({
  verifyPortalToken: mocks.verifyPortalToken,
}));

vi.mock("../../lib/posCatalogGrantService.js", () => ({
  assertActivePortalCatalogAccount: mocks.assertActivePortalCatalogAccount,
}));

vi.mock("../../lib/catalogImageService.js", () => ({
  storePosCatalogImage: mocks.storePosCatalogImage,
}));

import { registerPortalCatalogImageRoutes } from "../portal-catalog-images.js";

describe("portal catalog image routes", () => {
  const app = Fastify();

  beforeAll(async () => {
    await registerPortalCatalogImageRoutes(app);
    await app.ready();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.verifyPortalToken.mockReturnValue({
      customerId: CUSTOMER_A,
      orgId: ORG_A,
    });
    mocks.assertActivePortalCatalogAccount.mockResolvedValue({
      ok: true,
      orgId: ORG_A,
    });
    mocks.storePosCatalogImage.mockResolvedValue({
      ok: true,
      data: {
        imageId: "img-1",
        contentType: "image/jpeg",
        byteSize: 1200,
        imageUrl: "http://127.0.0.1:3333/public/catalog-media/img-1",
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it("requires portal authorization", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      payload: { dataUrl: "data:image/jpeg;base64,xx" },
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.storePosCatalogImage).not.toHaveBeenCalled();
  });

  it("rejects an invalid portal token", async () => {
    mocks.verifyPortalToken.mockImplementationOnce(() => {
      throw new Error("bad");
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer bad" },
      payload: { dataUrl: "data:image/jpeg;base64,xx" },
    });
    expect(res.statusCode).toBe(401);
    expect(mocks.storePosCatalogImage).not.toHaveBeenCalled();
  });

  it("stores an image for the authenticated organization", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer portal-token" },
      payload: { dataUrl: "data:image/jpeg;base64,xx" },
    });
    expect(res.statusCode).toBe(201);
    expect(mocks.storePosCatalogImage).toHaveBeenCalledWith({
      orgId: ORG_A,
      dataUrl: "data:image/jpeg;base64,xx",
      bytesBase64: undefined,
    });
    expect(res.json().image.imageUrl).toContain("/public/catalog-media/");
  });

  it("rejects a client-controlled organization override", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer portal-token" },
      payload: { orgId: ORG_B, dataUrl: "data:image/jpeg;base64,xx" },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().code).toBe("forbidden_field");
    expect(mocks.storePosCatalogImage).not.toHaveBeenCalled();
  });

  it("rejects an inactive portal account", async () => {
    mocks.assertActivePortalCatalogAccount.mockResolvedValueOnce({
      ok: false,
      code: "ACCOUNT_INACTIVE",
      message: "Portal account is not permitted to manage the catalog.",
      statusCode: 403,
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer portal-token" },
      payload: { dataUrl: "data:image/jpeg;base64,xx" },
    });
    expect(res.statusCode).toBe(403);
    expect(mocks.storePosCatalogImage).not.toHaveBeenCalled();
  });

  it("rejects an unsupported image type", async () => {
    mocks.storePosCatalogImage.mockResolvedValueOnce({
      ok: false,
      code: "unsupported_image_type",
      message: "Only JPEG, PNG, WebP, and GIF images are allowed.",
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer portal-token" },
      payload: { dataUrl: "data:image/svg+xml;base64,PHN2Zz4=" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("unsupported_image_type");
  });

  it("rejects an oversized image", async () => {
    mocks.storePosCatalogImage.mockResolvedValueOnce({
      ok: false,
      code: "image_too_large",
      message: "Image must be at most 1500000 bytes.",
    });
    const res = await app.inject({
      method: "POST",
      url: "/portal/catalog/images",
      headers: { authorization: "Bearer portal-token" },
      payload: { bytesBase64: "AAA" },
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().code).toBe("image_too_large");
  });
});
