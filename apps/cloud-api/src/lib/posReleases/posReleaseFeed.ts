/**
 * POS.UPDATE.1 — which release a register (Tauri updater) or a customer
 * (Caisty Business download) is offered.
 *
 * Rules:
 * - only `published` releases for the requested platform;
 * - stable feed = stable releases; beta feed = stable + beta (newest wins);
 * - a register is offered a release only if it is STRICTLY newer (no downgrade,
 *   no re-install of the same version) — the device enforces the same rule;
 * - a register below the release's minimumUpdatableVersion is not offered a
 *   self-update (it must reinstall from Caisty Business);
 * - `revoked` releases disappear from every feed. Rollback = publish a newer
 *   version (roll forward); a revoked build is never re-offered.
 */
import type { PosRelease, PosReleaseChannel, PosReleasePlatform } from "./posReleaseModel.js";
import { compareVersions, isNewerVersion, isValidVersion } from "./posReleaseVersion.js";

export function platformFromTauri(target: string, arch: string): PosReleasePlatform | null {
  const t = String(target || "").toLowerCase();
  const a = String(arch || "").toLowerCase();
  if ((t === "windows" || t === "windows-x86_64") && (a === "x86_64" || a === "")) return "windows-x86_64";
  return null;
}

export function latestPublishedRelease(
  releases: PosRelease[],
  platform: PosReleasePlatform,
  channel: PosReleaseChannel,
): PosRelease | null {
  const eligible = releases.filter(
    (r) =>
      r.status === "published" &&
      r.platform === platform &&
      isValidVersion(r.version) &&
      (channel === "beta" ? r.channel === "stable" || r.channel === "beta" : r.channel === "stable"),
  );
  eligible.sort((a, b) => compareVersions(b.version, a.version));
  return eligible[0] ?? null;
}

export type UpdateDecision =
  | { kind: "update"; release: PosRelease }
  | { kind: "none"; reason: "no_release" | "up_to_date" | "manual_reinstall_required" };

export function decideUpdate(
  releases: PosRelease[],
  input: { platform: PosReleasePlatform; channel: PosReleaseChannel; currentVersion: string },
): UpdateDecision {
  const latest = latestPublishedRelease(releases, input.platform, input.channel);
  if (!latest) return { kind: "none", reason: "no_release" };
  if (!isNewerVersion(latest.version, input.currentVersion)) return { kind: "none", reason: "up_to_date" };
  if (latest.minimumUpdatableVersion && compareVersions(input.currentVersion, latest.minimumUpdatableVersion) < 0) {
    return { kind: "none", reason: "manual_reinstall_required" };
  }
  return { kind: "update", release: latest };
}

/** Tauri v2 "dynamic update server" response body. */
export function toTauriUpdateResponse(r: PosRelease) {
  return {
    version: r.version,
    notes: r.notes,
    pub_date: r.pubDate,
    url: r.artifactUrl,
    signature: r.signature,
  };
}

/** Public, customer-facing view (no signature internals, no admin ids). */
export function toPortalRelease(r: PosRelease) {
  return {
    version: r.version,
    channel: r.channel,
    platform: r.platform,
    pubDate: r.pubDate,
    notes: r.notes,
    downloadUrl: r.artifactUrl,
    fileName: r.fileName,
    sizeBytes: r.sizeBytes,
    sha256: r.sha256,
    minimumOs: r.minimumOs,
  };
}
