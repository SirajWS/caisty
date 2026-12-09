import { describe, expect, it } from "vitest";

import { getPosReleaseConfig } from "../../config/posConfig";
import { mergeCloudRelease, parseCloudPosRelease } from "./posReleaseCloud";

const cloud = {
  ok: true,
  release: {
    version: "0.4.0",
    channel: "stable",
    platform: "windows-x86_64",
    pubDate: "2026-12-09T10:00:00.000Z",
    notes: "Signed updates",
    downloadUrl: "https://downloads.example.test/Caisty.PoS_0.4.0_x64-setup.exe",
    fileName: "Caisty.PoS_0.4.0_x64-setup.exe",
    sizeBytes: 4_600_000,
    sha256: "a".repeat(64),
    minimumOs: "Windows 10 (version 1809) or later, 64-bit",
  },
};

describe("parseCloudPosRelease", () => {
  it("accepts a complete HTTPS release", () => {
    expect(parseCloudPosRelease(cloud)?.version).toBe("0.4.0");
  });

  it("rejects incomplete or non-HTTPS answers", () => {
    expect(parseCloudPosRelease({ ok: false, code: "no_release" })).toBeNull();
    expect(parseCloudPosRelease({ release: { ...cloud.release, downloadUrl: "http://x.test/a.exe" } })).toBeNull();
    expect(parseCloudPosRelease({ release: { ...cloud.release, sha256: "abc" } })).toBeNull();
    expect(parseCloudPosRelease({ release: { ...cloud.release, version: "latest" } })).toBeNull();
    expect(parseCloudPosRelease({ release: { ...cloud.release, fileName: "a.msi" } })).toBeNull();
    expect(parseCloudPosRelease(null)).toBeNull();
  });
});

describe("mergeCloudRelease", () => {
  const base = getPosReleaseConfig();

  it("keeps the build configuration without Cloud data", () => {
    expect(mergeCloudRelease(base, null)).toEqual({ release: base, source: "build", minimumOs: null });
  });

  it("uses Cloud version, URL, size and SHA-256 and keeps web/desktop settings", () => {
    const v = mergeCloudRelease(base, parseCloudPosRelease(cloud));
    expect(v.source).toBe("cloud");
    expect(v.minimumOs).toContain("Windows 10");
    expect(v.release.latestVersion).toBe("0.4.0");
    expect(v.release.installer).toMatchObject({ downloadUrl: cloud.release.downloadUrl, sizeBytes: 4_600_000, sha256: "a".repeat(64) });
    expect(v.release.web).toEqual(base.web);
    expect(v.release.desktop).toEqual(base.desktop);
  });
});
