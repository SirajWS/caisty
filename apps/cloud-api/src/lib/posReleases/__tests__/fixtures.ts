// POS.UPDATE.1 test fixtures: structurally valid minisign key/signature text built
// from fixed bytes. These are NOT real keys and cannot sign or verify anything.
import type { PosRelease } from "../posReleaseModel.js";

const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64");

export function fakeKeyIdBytes(seed: number): Buffer {
  return Buffer.from([seed, 2, 3, 4, 5, 6, 7, 8]);
}

export function fakePublicKey(seed = 1): string {
  const raw = Buffer.concat([Buffer.from("Ed", "latin1"), fakeKeyIdBytes(seed), Buffer.alloc(32, 7)]);
  return b64(`untrusted comment: minisign public key: TEST\n${b64(raw)}\n`);
}

export function fakeSignature(seed = 1, alg: "ED" | "Ed" = "ED"): string {
  const raw = Buffer.concat([Buffer.from(alg, "latin1"), fakeKeyIdBytes(seed), Buffer.alloc(64, 9)]);
  return b64(
    `untrusted comment: signature from tauri secret key\n${b64(raw)}\ntrusted comment: timestamp:1765000000\tfile:Caisty.PoS_0.4.0_x64-setup.exe\n${b64(Buffer.alloc(64, 3))}\n`,
  );
}

export const SHA = "a".repeat(64);

export function releaseBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: "0.4.0",
    channel: "stable",
    status: "published",
    artifactUrl: "https://downloads.example.test/pos/Caisty.PoS_0.4.0_x64-setup.exe",
    sizeBytes: 4_600_000,
    sha256: SHA,
    signature: fakeSignature(1),
    notes: "Fixes and improvements",
    ...overrides,
  };
}

let n = 0;
export function release(overrides: Partial<PosRelease> = {}): PosRelease {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    version: "0.4.0",
    platform: "windows-x86_64",
    channel: "stable",
    status: "published",
    artifactUrl: "https://downloads.example.test/pos/Caisty.PoS_0.4.0_x64-setup.exe",
    fileName: "Caisty.PoS_0.4.0_x64-setup.exe",
    sizeBytes: 4_600_000,
    sha256: SHA,
    signature: fakeSignature(1),
    signatureKeyId: "0807060504030201",
    notes: "",
    minimumOs: "Windows 10",
    minimumUpdatableVersion: null,
    pubDate: "2026-12-09T10:00:00.000Z",
    createdAt: "2026-12-09T10:00:00.000Z",
    updatedAt: "2026-12-09T10:00:00.000Z",
    createdByAdminId: null,
    updatedByAdminId: null,
    ...overrides,
  };
}
