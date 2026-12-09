import { describe, expect, it } from "vitest";

import {
  EMPTY_POS_RELEASE_FORM,
  releaseRowActions,
  toCreatePayload,
  validatePosReleaseForm,
  type PosReleaseForm,
} from "./posReleasesAdmin";

const good: PosReleaseForm = {
  ...EMPTY_POS_RELEASE_FORM,
  version: "0.4.0",
  artifactUrl: "https://downloads.example.test/Caisty.PoS_0.4.0_x64-setup.exe",
  sizeBytes: "4600000",
  sha256: "A".repeat(64),
  signature: "dW50cnVzdGVkIGNvbW1lbnQ6IHRlc3Q=",
};

describe("validatePosReleaseForm", () => {
  it("accepts a complete form", () => {
    expect(validatePosReleaseForm(good)).toEqual({});
  });

  it("flags http URLs, bad versions, hashes and empty signatures", () => {
    const e = validatePosReleaseForm({
      ...good,
      version: "v1",
      artifactUrl: "http://downloads.example.test/x.exe",
      sha256: "123",
      signature: "",
      sizeBytes: "0",
      minimumUpdatableVersion: "latest",
    });
    expect(Object.keys(e).sort()).toEqual(["artifactUrl", "minimumUpdatableVersion", "sha256", "signature", "sizeBytes", "version"]);
  });
});

describe("toCreatePayload", () => {
  it("always creates drafts and normalizes the hash", () => {
    const p = toCreatePayload(good);
    expect(p.status).toBe("draft");
    expect(p.sha256).toBe("a".repeat(64));
    expect(p.sizeBytes).toBe(4_600_000);
    expect("minimumUpdatableVersion" in p).toBe(false);
  });
});

describe("releaseRowActions", () => {
  it("revoked is final; drafts can be published", () => {
    expect(releaseRowActions({ status: "revoked", channel: "stable" })).toEqual([]);
    expect(releaseRowActions({ status: "draft", channel: "beta" })).toEqual(["publish", "promote_stable", "revoke"]);
    expect(releaseRowActions({ status: "published", channel: "stable" })).toEqual(["move_beta", "revoke"]);
  });
});
