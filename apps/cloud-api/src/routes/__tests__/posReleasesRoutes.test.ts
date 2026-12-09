// POS.UPDATE.1 / POS.RELEASE.1 — update feed, Business download metadata, admin release management.
import Fastify from "fastify";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { fakePublicKey, fakeSignature, release, releaseBody } from "../../lib/posReleases/__tests__/fixtures.js";
import { createMemoryPosReleaseStore, type PosReleaseStore } from "../../lib/posReleases/posReleaseStore.js";
import { registerPosReleaseRoutes } from "../pos-releases.js";

vi.mock("../../lib/platformAdminAuth.js", () => ({ assertPlatformSuperadmin: vi.fn(async () => false) }));
vi.mock("../../lib/portalJwt.js", () => ({ verifyPortalToken: vi.fn(() => { throw new Error("no"); }) }));

let adminAllowed = true;
const assertAdmin = vi.fn(async (request: any, reply: any) => {
  if (!adminAllowed) {
    reply.code(403);
    await reply.send({ error: "Forbidden" });
    return false;
  }
  request.user = { adminUserId: "admin-1" };
  return true;
});
const verifyPortal = vi.fn((token: string) => {
  if (token !== "good-portal-token") throw new Error("invalid");
  return { customerId: "c1", orgId: "o1" };
});

async function build(store: PosReleaseStore, validation = { updaterPublicKey: fakePublicKey(1), allowInsecureLocalUrls: false, requirePinnedKey: true }) {
  const app = Fastify();
  await registerPosReleaseRoutes(app, { store, validation, assertAdmin, verifyPortal });
  await app.ready();
  return app;
}

beforeEach(() => {
  adminAllowed = true;
  vi.clearAllMocks();
});

describe("GET /public/pos/updates/:target/:arch/:currentVersion", () => {
  it("200 with Tauri update JSON for an older register", async () => {
    const app = await build(createMemoryPosReleaseStore([release({ version: "0.4.0" })]));
    const res = await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ version: "0.4.0", url: expect.stringMatching(/^https:\/\//), signature: expect.any(String) });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("204 when up to date, on a newer build (no downgrade), or for other platforms", async () => {
    const app = await build(createMemoryPosReleaseStore([release({ version: "0.4.0" })]));
    for (const url of [
      "/public/pos/updates/windows/x86_64/0.4.0",
      "/public/pos/updates/windows/x86_64/0.9.0",
      "/public/pos/updates/darwin/aarch64/0.3.8",
    ]) {
      expect((await app.inject({ method: "GET", url })).statusCode).toBe(204);
    }
  });

  it("beta only on the beta channel; invalid inputs are 400", async () => {
    const app = await build(createMemoryPosReleaseStore([release({ version: "0.5.0-beta.1", channel: "beta" })]));
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8" })).statusCode).toBe(204);
    const beta = await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8?channel=beta" });
    expect(beta.json().version).toBe("0.5.0-beta.1");
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8?channel=nightly" })).statusCode).toBe(400);
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/latest" })).statusCode).toBe(400);
  });
});

describe("GET /portal/pos/release", () => {
  it("requires a portal token", async () => {
    const app = await build(createMemoryPosReleaseStore([release()]));
    expect((await app.inject({ method: "GET", url: "/portal/pos/release" })).statusCode).toBe(401);
    expect((await app.inject({ method: "GET", url: "/portal/pos/release", headers: { authorization: "Bearer bad" } })).statusCode).toBe(401);
  });

  it("returns the latest stable installer metadata without signature internals", async () => {
    const app = await build(createMemoryPosReleaseStore([release({ version: "0.4.0" }), release({ version: "0.5.0", channel: "beta" })]));
    const res = await app.inject({ method: "GET", url: "/portal/pos/release", headers: { authorization: "Bearer good-portal-token" } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.release).toMatchObject({ version: "0.4.0", sizeBytes: 4_600_000, sha256: "a".repeat(64), fileName: "Caisty.PoS_0.4.0_x64-setup.exe" });
    expect(body.release.signature).toBeUndefined();
  });

  it("404 no_release when nothing stable is published", async () => {
    const app = await build(createMemoryPosReleaseStore([release({ status: "draft" })]));
    const res = await app.inject({ method: "GET", url: "/portal/pos/release", headers: { authorization: "Bearer good-portal-token" } });
    expect(res.statusCode).toBe(404);
    expect(res.json().code).toBe("no_release");
  });
});

describe("admin release management", () => {
  it("non-admins get 403 and nothing is stored", async () => {
    adminAllowed = false;
    const store = createMemoryPosReleaseStore();
    const app = await build(store);
    expect((await app.inject({ method: "GET", url: "/admin/pos/releases" })).statusCode).toBe(403);
    expect((await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody() })).statusCode).toBe(403);
    expect(await store.list()).toHaveLength(0);
  });

  it("add → list → promote → revoke; feed follows", async () => {
    const store = createMemoryPosReleaseStore();
    const app = await build(store);
    const add = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody({ channel: "beta" }) });
    expect(add.statusCode).toBe(201);
    const { release: created, persistence } = add.json();
    expect(persistence).toBe("memory");
    expect(created).toMatchObject({ version: "0.4.0", channel: "beta", createdByAdminId: "admin-1" });

    expect((await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody() })).statusCode).toBe(409);

    const list = await app.inject({ method: "GET", url: "/admin/pos/releases" });
    expect(list.json()).toMatchObject({ ok: true, persistence: "memory", updaterKeyId: "0807060504030201" });
    expect(list.json().releases).toHaveLength(1);

    const feed = () => app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8" });
    expect((await feed()).statusCode).toBe(204);
    const promote = await app.inject({ method: "PATCH", url: `/admin/pos/releases/${created.id}`, payload: { channel: "stable" } });
    expect(promote.statusCode).toBe(200);
    expect((await feed()).statusCode).toBe(200);

    expect((await app.inject({ method: "PATCH", url: `/admin/pos/releases/${created.id}`, payload: { status: "revoked" } })).statusCode).toBe(200);
    expect((await feed()).statusCode).toBe(204);
    expect((await app.inject({ method: "PATCH", url: `/admin/pos/releases/${created.id}`, payload: { status: "published" } })).statusCode).toBe(409);
  });

  it("rejects wrong-key signatures, http URLs and artifact edits", async () => {
    const store = createMemoryPosReleaseStore([release()]);
    const app = await build(store);
    const wrongKey = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody({ version: "0.5.0", signature: fakeSignature(2) }) });
    expect(wrongKey.statusCode).toBe(400);
    expect(wrongKey.json().errors).toEqual([{ field: "signature", code: "signature_key_mismatch" }]);
    const http = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody({ version: "0.5.0", artifactUrl: "http://evil.test/x.exe" }) });
    expect(http.statusCode).toBe(400);
    const [existing] = await store.list();
    const edit = await app.inject({ method: "PATCH", url: `/admin/pos/releases/${existing.id}`, payload: { sha256: "b".repeat(64) } });
    expect(edit.statusCode).toBe(400);
    expect((await app.inject({ method: "PATCH", url: "/admin/pos/releases/not-a-uuid", payload: {} })).statusCode).toBe(400);
  });

  it("production without a pinned key cannot add releases", async () => {
    const app = await build(createMemoryPosReleaseStore(), { updaterPublicKey: null as unknown as string, allowInsecureLocalUrls: false, requirePinnedKey: true });
    const res = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: releaseBody() });
    expect(res.statusCode).toBe(400);
    expect(res.json().errors[0].code).toBe("updater_public_key_not_configured");
  });
});
