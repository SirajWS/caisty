// POS.RELEASE.1 (Wave 2 D) — contract test between the POS release script
// (Caisty-Pos scripts/release/build-release-manifest.mjs -> release-manifest.json,
// latest.json) and the Cloud: a manifest body of exactly that shape is accepted by
// "Add release", is served by the Tauri updater feed and the Business download
// route, and is rejected when the shape or the signing key is wrong.
import Fastify from "fastify";
import { describe, expect, it, vi } from "vitest";

import { fakePublicKey, fakeSignature } from "../../lib/posReleases/__tests__/fixtures.js";
import { createMemoryPosReleaseStore } from "../../lib/posReleases/posReleaseStore.js";
import { registerPosReleaseRoutes } from "../pos-releases.js";

vi.mock("../../lib/platformAdminAuth.js", () => ({ assertPlatformSuperadmin: vi.fn(async () => false) }));
vi.mock("../../lib/portalJwt.js", () => ({ verifyPortalToken: vi.fn(() => { throw new Error("no"); }) }));

const SIG = fakeSignature(1);
// Field-for-field what release-manifest.json contains (optional: minimumUpdatableVersion).
const manifest = (over: Record<string, unknown> = {}) => ({
  version: "0.4.0",
  platform: "windows-x86_64",
  channel: "stable",
  status: "published",
  artifactUrl: "https://downloads.example.test/pos/Caisty.PoS_0.4.0_x64-setup.exe",
  fileName: "Caisty.PoS_0.4.0_x64-setup.exe",
  sizeBytes: 4_612_345,
  sha256: "c".repeat(64),
  signature: SIG,
  notes: "Release notes",
  pubDate: "2026-12-09T10:00:00.000Z",
  minimumUpdatableVersion: "0.3.8",
  ...over,
});

async function build() {
  const app = Fastify();
  const store = createMemoryPosReleaseStore();
  await registerPosReleaseRoutes(app, {
    store,
    validation: { updaterPublicKey: fakePublicKey(1), allowInsecureLocalUrls: false, requirePinnedKey: true },
    assertAdmin: async (req: any) => { req.user = { adminUserId: "admin-1" }; return true; },
    verifyPortal: (t: string) => { if (t !== "ok") throw new Error("x"); return { customerId: "c", orgId: "o" }; },
  });
  await app.ready();
  return app;
}

describe("POS release manifest contract (build-release-manifest.mjs)", () => {
  it("add -> update feed (Tauri dynamic format) -> Business download, using the manifest as is", async () => {
    const app = await build();
    const add = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: manifest() });
    expect(add.statusCode).toBe(201);
    expect(add.json().release).toMatchObject({ signatureKeyId: "0807060504030201", sha256: "c".repeat(64), pubDate: "2026-12-09T10:00:00.000Z", minimumUpdatableVersion: "0.3.8" });

    const feed = await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8?channel=stable" });
    expect(feed.statusCode).toBe(200);
    // Same values latest.json carries (version, notes, pub_date, platforms[windows-x86_64].{signature,url}).
    expect(feed.json()).toEqual({ version: "0.4.0", notes: "Release notes", pub_date: "2026-12-09T10:00:00.000Z", url: manifest().artifactUrl, signature: SIG });

    const portal = await app.inject({ method: "GET", url: "/portal/pos/release", headers: { authorization: "Bearer ok" } });
    expect(portal.json().release).toMatchObject({ version: "0.4.0", fileName: "Caisty.PoS_0.4.0_x64-setup.exe", sha256: "c".repeat(64), sizeBytes: 4_612_345 });
    expect(JSON.stringify(portal.json())).not.toContain(SIG);
  });

  it("a register below minimumUpdatableVersion gets no self-update; the same version gets none", async () => {
    const app = await build();
    await app.inject({ method: "POST", url: "/admin/pos/releases", payload: manifest({ minimumUpdatableVersion: "0.3.8" }) });
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.1" })).statusCode).toBe(204);
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.4.0" })).statusCode).toBe(204);
  });

  it("draft default from the script stays out of the feed until published", async () => {
    const app = await build();
    const add = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: manifest({ status: "draft", channel: "beta" }) });
    expect(add.statusCode).toBe(201);
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8?channel=beta" })).statusCode).toBe(204);
    const id = add.json().release.id;
    const pub = await app.inject({ method: "PATCH", url: `/admin/pos/releases/${id}`, payload: { status: "published" } });
    expect(pub.statusCode).toBe(200);
    expect((await app.inject({ method: "GET", url: "/public/pos/updates/windows/x86_64/0.3.8?channel=beta" })).statusCode).toBe(200);
  });

  it("rejects what the script would also refuse: http URL, bad sha, other signing key, extra-spaced file name", async () => {
    const app = await build();
    for (const [over, field] of [
      [{ artifactUrl: "http://downloads.example.test/x.exe" }, "artifactUrl"],
      [{ sha256: "xyz" }, "sha256"],
      [{ signature: fakeSignature(2) }, "signature"],
      [{ fileName: "Caisty PoS_0.4.0_x64-setup.exe" }, "fileName"],
    ] as Array<[Record<string, unknown>, string]>) {
      const res = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: manifest(over) });
      expect(res.statusCode).toBe(400);
      expect(res.json().errors.map((e: { field: string }) => e.field)).toEqual([field]);
    }
  });

  it("reports in-memory persistence on every admin response (pos_releases table 056 not yet wired)", async () => {
    const app = await build();
    const add = await app.inject({ method: "POST", url: "/admin/pos/releases", payload: manifest() });
    expect(add.json().persistence).toBe("memory");
    expect((await app.inject({ method: "GET", url: "/admin/pos/releases" })).json().persistence).toBe("memory");
  });
});
