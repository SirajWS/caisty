// SECURITY.SECRETS.1c — license key generation (CSPRNG, entropy, format).
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createLicenseKey,
  generateLicenseKey,
  LICENSE_KEY_ALPHABET,
  LICENSE_KEY_MIN_ENTROPY_BITS,
  licenseKeyEntropyBits,
} from "../licenseKey.js";

const DEFAULT_SHAPE = /^CSTY-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;

describe("generateLicenseKey", () => {
  afterEach(() => vi.restoreAllMocks());

  it("produces CSTY-XXXX-XXXX-XXXX-XXXX from the unambiguous alphabet (80 bits)", () => {
    for (let i = 0; i < 200; i++) expect(generateLicenseKey()).toMatch(DEFAULT_SHAPE);
    expect(LICENSE_KEY_ALPHABET).toHaveLength(32);
    expect(LICENSE_KEY_ALPHABET).not.toMatch(/[01OI]/);
    expect(licenseKeyEntropyBits(4, 4)).toBe(80);
    expect(createLicenseKey()).toMatch(DEFAULT_SHAPE);
  });

  it("never uses Math.random", () => {
    const spy = vi.spyOn(Math, "random");
    generateLicenseKey("CSTY");
    createLicenseKey();
    expect(spy).not.toHaveBeenCalled();
  });

  it("refuses shapes below the minimum entropy (e.g. the legacy 3x4 shape)", () => {
    expect(LICENSE_KEY_MIN_ENTROPY_BITS).toBe(80);
    expect(() => generateLicenseKey("CSTY", 3, 4)).toThrow(/entropy/);
    expect(() => generateLicenseKey("CSTY", 0, 4)).toThrow();
    expect(generateLicenseKey("TEST", 5, 4)).toMatch(/^TEST(-[A-HJ-NP-Z2-9]{4}){5}$/);
  });

  it("does not repeat and uses the whole alphabet roughly uniformly", () => {
    const keys = new Set<string>();
    const counts = new Map<string, number>();
    for (let i = 0; i < 5000; i++) {
      const k = generateLicenseKey();
      keys.add(k);
      for (const ch of k.slice(5).replace(/-/g, "")) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    }
    expect(keys.size).toBe(5000);
    expect(counts.size).toBe(32);
    const expected = (5000 * 16) / 32;
    for (const n of counts.values()) {
      expect(n).toBeGreaterThan(expected * 0.85);
      expect(n).toBeLessThan(expected * 1.15);
    }
  });
});
