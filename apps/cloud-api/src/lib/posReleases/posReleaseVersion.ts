/**
 * POS.UPDATE.1 — strict semantic versions for Caisty POS releases.
 *
 * Accepted: MAJOR.MINOR.PATCH with an optional pre-release (`1.0.0-beta.2`).
 * Rejected: build metadata (`+build`), leading "v", leading zeros, anything
 * else. Ordering follows SemVer 2.0 §11, the same order the Tauri updater
 * (Rust `semver` crate) uses on the device.
 */

export type ParsedVersion = {
  major: number;
  minor: number;
  patch: number;
  prerelease: Array<string | number>;
};

const NUM = "(0|[1-9]\\d{0,8})";
const PRE_ID = "(?:0|[1-9]\\d*|\\d*[A-Za-z-][0-9A-Za-z-]*)";
const VERSION_RE = new RegExp(`^${NUM}\\.${NUM}\\.${NUM}(?:-(${PRE_ID}(?:\\.${PRE_ID})*))?$`);

export const MAX_VERSION_LENGTH = 64;

export function parseVersion(raw: unknown): ParsedVersion | null {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s || s.length > MAX_VERSION_LENGTH) return null;
  const m = VERSION_RE.exec(s);
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4]
      ? m[4].split(".").map((id) => (/^\d+$/.test(id) ? Number(id) : id))
      : [],
  };
}

export function isValidVersion(raw: unknown): raw is string {
  return parseVersion(raw) !== null;
}

function comparePre(a: Array<string | number>, b: Array<string | number>): number {
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1; // release > pre-release
  if (b.length === 0) return -1;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i += 1) {
    if (i >= a.length) return -1;
    if (i >= b.length) return 1;
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (typeof x === "number" && typeof y === "number") return x < y ? -1 : 1;
    if (typeof x === "number") return -1; // numeric < alphanumeric
    if (typeof y === "number") return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

/** -1 / 0 / 1; throws on invalid input so callers never compare garbage. */
export function compareVersions(a: string, b: string): number {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error("invalid_version");
  for (const k of ["major", "minor", "patch"] as const) {
    if (pa[k] !== pb[k]) return pa[k] < pb[k] ? -1 : 1;
  }
  return comparePre(pa.prerelease, pb.prerelease);
}

/** Strictly newer. Downgrades and re-installs of the same version are never offered. */
export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}
