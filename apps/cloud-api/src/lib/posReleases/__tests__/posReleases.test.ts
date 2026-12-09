// POS.UPDATE.1 — version order, metadata validation, signature key pinning, feed decisions.
import { describe, expect, it } from "vitest";

import { parseTauriPublicKey, parseTauriSignature } from "../minisign.js";
import { decideUpdate, latestPublishedRelease, platformFromTauri, toPortalRelease, toTauriUpdateResponse } from "../posReleaseFeed.js";
import { isAllowedArtifactUrl, isAllowedStatusTransition, validateNewRelease, validateReleasePatch } from "../posReleaseModel.js";
import { createMemoryPosReleaseStore, loadPosReleaseSeed } from "../posReleaseStore.js";
import { compareVersions, isNewerVersion, parseVersion } from "../posReleaseVersion.js";
import { fakePublicKey, fakeSignature, release, releaseBody } from "./fixtures.js";

describe("versions", () => {
  it("accepts strict semver only", () => {
    for (const ok of ["0.3.8", "1.0.0", "1.0.0-beta.2", "10.20.30-rc.1"]) expect(parseVersion(ok)).not.toBeNull();
    for (const bad of ["v1.0.0", "1.0", "01.0.0", "1.0.0+build.1", "1.0.0-", "", " ", "1.0.0.0", null, 1]) {
      expect(parseVersion(bad)).toBeNull();
    }
  });

  it("orders per SemVer 2.0 including pre-releases", () => {
    const sorted = ["1.0.0", "0.3.10", "1.0.0-beta.11", "0.3.9", "1.0.0-alpha", "1.0.0-beta.2", "1.0.0-beta"];
    sorted.sort(compareVersions);
    expect(sorted).toEqual(["0.3.9", "0.3.10", "1.0.0-alpha", "1.0.0-beta", "1.0.0-beta.2", "1.0.0-beta.11", "1.0.0"]);
  });

  it("isNewerVersion is strict (no same-version, no downgrade)", () => {
    expect(isNewerVersion("0.3.9", "0.3.8")).toBe(true);
    expect(isNewerVersion("0.3.8", "0.3.8")).toBe(false);
    expect(isNewerVersion("0.3.7", "0.3.8")).toBe(false);
    expect(isNewerVersion("1.0.0-beta.1", "1.0.0")).toBe(false);
    expect(() => compareVersions("x", "1.0.0")).toThrow();
  });
});

describe("minisign structure", () => {
  it("extracts matching key ids from public key and signature", () => {
    expect(parseTauriPublicKey(fakePublicKey(1))?.keyId).toBe(parseTauriSignature(fakeSignature(1))?.keyId);
    expect(parseTauriPublicKey(fakePublicKey(1))?.keyId).not.toBe(parseTauriSignature(fakeSignature(2))?.keyId);
    expect(parseTauriSignature(fakeSignature(1, "Ed"))?.algorithm).toBe("Ed");
  });

  it("rejects malformed values", () => {
    for (const bad of ["", "not base64!", Buffer.from("hello").toString("base64"), fakePublicKey(1), "x".repeat(5000)]) {
      expect(parseTauriSignature(bad)).toBeNull();
    }
    expect(parseTauriPublicKey(fakeSignature(1))).toBeNull();
  });
});

describe("validateNewRelease", () => {
  it("accepts a complete release and derives the file name", () => {
    const v = validateNewRelease(releaseBody(), { updaterPublicKey: fakePublicKey(1) });
    expect(v.ok).toBe(true);
    if (v.ok) {
      expect(v.value.fileName).toBe("Caisty.PoS_0.4.0_x64-setup.exe");
      expect(v.value.platform).toBe("windows-x86_64");
      expect(v.warnings).toEqual([]);
    }
  });

  it("requires HTTPS artifact URLs (localhost http only when explicitly allowed)", () => {
    expect(isAllowedArtifactUrl("http://downloads.example.test/a.exe")).toBe(false);
    expect(isAllowedArtifactUrl("http://localhost:8080/a.exe")).toBe(false);
    expect(isAllowedArtifactUrl("http://localhost:8080/a.exe", true)).toBe(true);
    expect(isAllowedArtifactUrl("http://example.test/a.exe", true)).toBe(false);
    expect(isAllowedArtifactUrl("https://user:pw@example.test/a.exe")).toBe(false);
    expect(isAllowedArtifactUrl("file:///C:/a.exe", true)).toBe(false);
    const v = validateNewRelease(releaseBody({ artifactUrl: "http://downloads.example.test/x.exe" }));
    expect(v.ok).toBe(false);
  });

  it("rejects a signature made with a different key than the pinned one", () => {
    const v = validateNewRelease(releaseBody({ signature: fakeSignature(2) }), { updaterPublicKey: fakePublicKey(1) });
    expect(v).toMatchObject({ ok: false, errors: [{ field: "signature", code: "signature_key_mismatch" }] });
  });

  it("without a pinned key: warning outside production, error when required", () => {
    const dev = validateNewRelease(releaseBody());
    expect(dev.ok && dev.warnings).toEqual(["signature_key_unverified"]);
    const prod = validateNewRelease(releaseBody(), { requirePinnedKey: true });
    expect(prod).toMatchObject({ ok: false, errors: [{ code: "updater_public_key_not_configured" }] });
  });

  it("reports every invalid field", () => {
    const v = validateNewRelease({ version: "1.0", channel: "nightly", sha256: "xyz", sizeBytes: -1, signature: "abc", status: "revoked" });
    expect(v.ok).toBe(false);
    if (!v.ok) {
      expect(v.errors.map((e) => e.field).sort()).toEqual(
        ["artifactUrl", "channel", "fileName", "sha256", "signature", "sizeBytes", "status", "version"].sort(),
      );
    }
  });
});

describe("validateReleasePatch", () => {
  it("artifact fields are immutable", () => {
    const v = validateReleasePatch(release(), { sha256: "b".repeat(64), artifactUrl: "https://x.test/y.exe" });
    expect(v.ok).toBe(false);
  });

  it("revoked is final", () => {
    expect(isAllowedStatusTransition("published", "revoked")).toBe(true);
    expect(isAllowedStatusTransition("revoked", "published")).toBe(false);
    expect(isAllowedStatusTransition("published", "draft")).toBe(false);
    const v = validateReleasePatch(release({ status: "revoked" }), { channel: "beta" });
    expect(v.ok).toBe(false);
  });

  it("promotes beta to stable", () => {
    expect(validateReleasePatch(release({ channel: "beta" }), { channel: "stable" })).toEqual({ ok: true, patch: { channel: "stable" } });
  });
});

describe("feed", () => {
  const rs = [
    release({ version: "0.3.9" }),
    release({ version: "0.4.0" }),
    release({ version: "0.5.0-beta.1", channel: "beta" }),
    release({ version: "0.6.0", status: "draft" }),
    release({ version: "0.7.0", status: "revoked" }),
  ];

  it("stable feed ignores beta, draft and revoked", () => {
    expect(latestPublishedRelease(rs, "windows-x86_64", "stable")?.version).toBe("0.4.0");
    expect(latestPublishedRelease(rs, "windows-x86_64", "beta")?.version).toBe("0.5.0-beta.1");
  });

  it("offers only strictly newer versions", () => {
    expect(decideUpdate(rs, { platform: "windows-x86_64", channel: "stable", currentVersion: "0.3.8" })).toMatchObject({ kind: "update", release: { version: "0.4.0" } });
    expect(decideUpdate(rs, { platform: "windows-x86_64", channel: "stable", currentVersion: "0.4.0" })).toEqual({ kind: "none", reason: "up_to_date" });
    // a register on a newer (e.g. revoked or beta) build is never downgraded
    expect(decideUpdate(rs, { platform: "windows-x86_64", channel: "stable", currentVersion: "0.7.0" })).toEqual({ kind: "none", reason: "up_to_date" });
    expect(decideUpdate([], { platform: "windows-x86_64", channel: "stable", currentVersion: "0.3.8" })).toEqual({ kind: "none", reason: "no_release" });
  });

  it("registers below minimumUpdatableVersion must reinstall manually", () => {
    const only = [release({ version: "1.0.0", minimumUpdatableVersion: "0.3.8" })];
    expect(decideUpdate(only, { platform: "windows-x86_64", channel: "stable", currentVersion: "0.3.7" })).toEqual({ kind: "none", reason: "manual_reinstall_required" });
    expect(decideUpdate(only, { platform: "windows-x86_64", channel: "stable", currentVersion: "0.3.8" }).kind).toBe("update");
  });

  it("maps Tauri targets and response shapes", () => {
    expect(platformFromTauri("windows", "x86_64")).toBe("windows-x86_64");
    expect(platformFromTauri("darwin", "aarch64")).toBeNull();
    expect(platformFromTauri("windows", "i686")).toBeNull();
    const r = release();
    expect(Object.keys(toTauriUpdateResponse(r)).sort()).toEqual(["notes", "pub_date", "signature", "url", "version"]);
    const p = toPortalRelease(r) as Record<string, unknown>;
    expect(p.signature).toBeUndefined();
    expect(p.createdByAdminId).toBeUndefined();
  });
});

describe("store + seed", () => {
  it("rejects duplicate (platform, version)", async () => {
    const store = createMemoryPosReleaseStore();
    const v = validateNewRelease(releaseBody());
    if (!v.ok) throw new Error("fixture");
    expect((await store.create(v.value, "admin-1")).ok).toBe(true);
    expect(await store.create(v.value, "admin-1")).toEqual({ ok: false, code: "duplicate_version" });
    expect(store.persistence).toBe("memory");
  });

  it("seed skips invalid and duplicate entries", () => {
    const { releases, rejected } = loadPosReleaseSeed([releaseBody(), releaseBody(), { version: "x" }, null]);
    expect(releases).toHaveLength(1);
    expect(rejected).toBe(3);
  });
});
