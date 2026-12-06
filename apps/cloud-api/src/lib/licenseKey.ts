// apps/cloud-api/src/lib/licenseKey.ts
//
// SECURITY.SECRETS.1c: license keys are bearer credentials for POS devices.
// They are generated with the OS CSPRNG (crypto.randomInt, uniform, no modulo
// bias) — never Math.random(). Existing keys of any earlier format stay valid:
// keys are only ever compared for exact equality, and `licenses.key` carries the
// database UNIQUE constraint `licenses_key_unique`.

import { randomInt } from "node:crypto";

// Character set without 0/O/1/I to avoid confusion (32 symbols = 5 bits each).
export const LICENSE_KEY_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** Default shape: CSTY-XXXX-XXXX-XXXX-XXXX → 16 random symbols = 80 bits. */
export const LICENSE_KEY_DEFAULT_GROUPS = 4;
export const LICENSE_KEY_DEFAULT_GROUP_LENGTH = 4;
/** Generation refuses shapes with less random entropy than this. */
export const LICENSE_KEY_MIN_ENTROPY_BITS = 80;

const BITS_PER_SYMBOL = Math.log2(LICENSE_KEY_ALPHABET.length);

function randomChunk(length: number): string {
  let out = "";
  for (let i = 0; i < length; i++) {
    out += LICENSE_KEY_ALPHABET[randomInt(LICENSE_KEY_ALPHABET.length)];
  }
  return out;
}

/** Random entropy (bits) of a generated key shape. */
export function licenseKeyEntropyBits(groups: number, groupLength: number): number {
  return groups * groupLength * BITS_PER_SYMBOL;
}

/**
 * Generates a license key such as CSTY-ABCD-EFGH-JKLM-NPQR.
 *
 *  - prefix: e.g. "CSTY" or "TEST" (not random, not counted as entropy)
 *  - groups / groupLength: random part shape; must reach 80 bits.
 */
export function generateLicenseKey(
  prefix = "CSTY",
  groups = LICENSE_KEY_DEFAULT_GROUPS,
  groupLength = LICENSE_KEY_DEFAULT_GROUP_LENGTH,
): string {
  if (!Number.isInteger(groups) || !Number.isInteger(groupLength) || groups < 1 || groupLength < 1) {
    throw new Error("Invalid license key shape");
  }
  if (licenseKeyEntropyBits(groups, groupLength) < LICENSE_KEY_MIN_ENTROPY_BITS) {
    throw new Error(`License key shape below ${LICENSE_KEY_MIN_ENTROPY_BITS} bits of entropy`);
  }
  const parts: string[] = [];
  for (let i = 0; i < groups; i++) {
    parts.push(randomChunk(groupLength));
  }
  return `${prefix}-${parts.join("-")}`;
}

/**
 * Alias for existing callers — same signature and defaults.
 */
export function createLicenseKey(
  prefix = "CSTY",
  groups = LICENSE_KEY_DEFAULT_GROUPS,
  groupLength = LICENSE_KEY_DEFAULT_GROUP_LENGTH,
): string {
  return generateLicenseKey(prefix, groups, groupLength);
}
