import Fastify from "fastify";
import { expect, it, vi } from "vitest";
import { fakePublicKey, releaseBody } from "../../lib/posReleases/__tests__/fixtures.js";

vi.mock("../../lib/platformAdminAuth.js", () => ({ assertPlatformSuperadmin: vi.fn() }));
vi.mock("../../lib/portalJwt.js", () => ({ verifyPortalToken: vi.fn() }));

// Run on a fresh declared-disposable database with 056 installed.
async function openApi() {
  vi.resetModules();
  const { registerPosReleaseRoutes } = await import("../pos-releases.js");
  const app = Fastify();
  await registerPosReleaseRoutes(app, {
    assertAdmin: async () => true,
    verifyPortal: () => ({ customerId: "test", orgId: "test" }),
    validation: { updaterPublicKey: fakePublicKey(), requirePinnedKey: true },
  });
  const { default: sql } = await import("../../db/sql.js");
  app.addHook("onClose", async () => { await sql.end(); });
  return app;
}

it.skipIf(process.env.CAISTY_PG_INTEGRATION !== "1")("persists revocation across API instances and database connections", async () => {
  const feed = "/public/pos/updates/windows/x86_64/0.3.8";
  const admin = "/admin/pos/releases";
  const version = "0.4.0";
  const first = await openApi();
  let id: string;
  try {
    const body = releaseBody({ version, status: "draft" });
    const add = await first.inject({ method: "POST", url: admin, payload: body });
    expect(add.statusCode).toBe(201);
    expect(add.json().persistence).toBe("database");
    id = add.json().release.id;
    expect((await first.inject({ method: "POST", url: admin, payload: body })).statusCode).toBe(409);
    const patch = (status: string) => first.inject({ method: "PATCH", url: `${admin}/${id}`, payload: { status } });
    expect((await patch("published")).statusCode).toBe(200);
    expect((await first.inject(feed)).json().version).toBe(version);
    expect((await patch("revoked")).json().release.status).toBe("revoked");
  } finally {
    await first.close();
  }

  const fresh = await openApi();
  try {
    const list = await fresh.inject(admin);
    expect(list.json().releases).toContainEqual(expect.objectContaining({ id, version, status: "revoked" }));
    expect((await fresh.inject(feed)).statusCode).toBe(204);
    const portal = await fresh.inject({ url: "/portal/pos/release", headers: { authorization: "Bearer test" } });
    expect(portal.statusCode).toBe(404);
    expect((await fresh.inject({ method: "PATCH", url: `${admin}/${id}`, payload: { status: "published" } })).statusCode).toBe(409);
  } finally {
    await fresh.close();
  }
});
