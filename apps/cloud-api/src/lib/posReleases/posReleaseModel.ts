/**
 * POS.UPDATE.1 / POS.RELEASE.1 — Caisty POS release metadata.
 *
 * A release only REFERENCES an installer (HTTPS URL + SHA-256 + size + updater
 * signature). The Cloud hosts no files. Artifact fields are immutable once a
 * release exists: a different installer is always a new version.
 */
import { parseTauriPublicKey, parseTauriSignature } from "./minisign.js";
import { isValidVersion } from "./posReleaseVersion.js";

export const POS_RELEASE_PLATFORMS = ["windows-x86_64"] as const;
export const POS_RELEASE_CHANNELS = ["stable", "beta"] as const;
export const POS_RELEASE_STATUSES = ["draft", "published", "revoked"] as const;

export type PosReleasePlatform = (typeof POS_RELEASE_PLATFORMS)[number];
export type PosReleaseChannel = (typeof POS_RELEASE_CHANNELS)[number];
export type PosReleaseStatus = (typeof POS_RELEASE_STATUSES)[number];

export type PosRelease = {
  id: string;
  version: string;
  platform: PosReleasePlatform;
  channel: PosReleaseChannel;
  status: PosReleaseStatus;
  artifactUrl: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  signature: string;
  signatureKeyId: string;
  notes: string;
  minimumOs: string;
  /** Registers older than this cannot self-update and must reinstall from Caisty Business. */
  minimumUpdatableVersion: string | null;
  pubDate: string;
  createdAt: string;
  updatedAt: string;
  createdByAdminId: string | null;
  updatedByAdminId: string | null;
};

export type FieldError = { field: string; code: string };

export const MAX_NOTES_LENGTH = 10_000;
export const MAX_MINIMUM_OS_LENGTH = 200;
export const MAX_ARTIFACT_BYTES = 1024 * 1024 * 1024; // 1 GiB
export const DEFAULT_MINIMUM_OS = "Windows 10 (version 1809) or later, 64-bit, Microsoft Edge WebView2";

const SHA256_RE = /^[0-9a-f]{64}$/;
const FILE_NAME_RE = /^[A-Za-z0-9._-]{1,200}\.exe$/;

export type ReleaseValidationOptions = {
  /** Pinned updater public key (base64, as in the POS tauri.conf.json). */
  updaterPublicKey?: string | null;
  /** Local development only: allow http://localhost / 127.0.0.1 artifact URLs. */
  allowInsecureLocalUrls?: boolean;
  /** Production: refuse releases when the pinned key is not configured on the Cloud. */
  requirePinnedKey?: boolean;
};

export function isAllowedArtifactUrl(raw: string, allowInsecureLocalUrls = false): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (allowInsecureLocalUrls && url.protocol === "http:") {
    return url.hostname === "localhost" || url.hostname === "127.0.0.1";
  }
  return false;
}

function fileNameFromUrl(raw: string): string | null {
  try {
    const last = new URL(raw).pathname.split("/").filter(Boolean).pop() ?? "";
    return decodeURIComponent(last) || null;
  } catch {
    return null;
  }
}

function str(v: unknown): string | null {
  return typeof v === "string" ? v.trim() : null;
}

export type NewReleaseInput = Omit<
  PosRelease,
  "id" | "status" | "createdAt" | "updatedAt" | "createdByAdminId" | "updatedByAdminId" | "signatureKeyId"
> & { signatureKeyId: string; status: PosReleaseStatus };

/** Validates an admin "add release" request. Returns normalized values or field errors. */
export function validateNewRelease(
  body: Record<string, unknown>,
  opts: ReleaseValidationOptions = {},
): { ok: true; value: NewReleaseInput; warnings: string[] } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const warnings: string[] = [];

  const version = str(body.version);
  if (!version || !isValidVersion(version)) errors.push({ field: "version", code: "invalid_version" });

  const platform = str(body.platform) ?? "windows-x86_64";
  if (!(POS_RELEASE_PLATFORMS as readonly string[]).includes(platform)) {
    errors.push({ field: "platform", code: "unsupported_platform" });
  }

  const channel = str(body.channel) ?? "beta";
  if (!(POS_RELEASE_CHANNELS as readonly string[]).includes(channel)) {
    errors.push({ field: "channel", code: "invalid_channel" });
  }

  const status = str(body.status) ?? "draft";
  if (status !== "draft" && status !== "published") errors.push({ field: "status", code: "invalid_status" });

  const artifactUrl = str(body.artifactUrl);
  if (!artifactUrl || artifactUrl.length > 2048 || !isAllowedArtifactUrl(artifactUrl, opts.allowInsecureLocalUrls)) {
    errors.push({ field: "artifactUrl", code: "https_url_required" });
  }

  const fileName = str(body.fileName) || (artifactUrl ? fileNameFromUrl(artifactUrl) : null);
  if (!fileName || !FILE_NAME_RE.test(fileName)) errors.push({ field: "fileName", code: "invalid_file_name" });

  const sizeBytes = typeof body.sizeBytes === "number" ? body.sizeBytes : Number(body.sizeBytes);
  if (!Number.isInteger(sizeBytes) || sizeBytes <= 0 || sizeBytes > MAX_ARTIFACT_BYTES) {
    errors.push({ field: "sizeBytes", code: "invalid_size" });
  }

  const sha256 = str(body.sha256)?.toLowerCase() ?? null;
  if (!sha256 || !SHA256_RE.test(sha256)) errors.push({ field: "sha256", code: "invalid_sha256" });

  const signature = str(body.signature);
  const parsedSig = signature ? parseTauriSignature(signature) : null;
  if (!parsedSig) errors.push({ field: "signature", code: "invalid_signature_format" });

  if (parsedSig) {
    const pinned = opts.updaterPublicKey ? parseTauriPublicKey(opts.updaterPublicKey) : null;
    if (opts.updaterPublicKey && !pinned) {
      errors.push({ field: "signature", code: "updater_public_key_misconfigured" });
    } else if (pinned && pinned.keyId !== parsedSig.keyId) {
      errors.push({ field: "signature", code: "signature_key_mismatch" });
    } else if (!pinned) {
      if (opts.requirePinnedKey) errors.push({ field: "signature", code: "updater_public_key_not_configured" });
      else warnings.push("signature_key_unverified");
    }
  }

  const notes = typeof body.notes === "string" ? body.notes.trim() : "";
  if (notes.length > MAX_NOTES_LENGTH) errors.push({ field: "notes", code: "notes_too_long" });

  const minimumOs = (str(body.minimumOs) || DEFAULT_MINIMUM_OS);
  if (minimumOs.length > MAX_MINIMUM_OS_LENGTH) errors.push({ field: "minimumOs", code: "too_long" });

  const minRaw = str(body.minimumUpdatableVersion);
  const minimumUpdatableVersion = minRaw ? minRaw : null;
  if (minimumUpdatableVersion && !isValidVersion(minimumUpdatableVersion)) {
    errors.push({ field: "minimumUpdatableVersion", code: "invalid_version" });
  }

  let pubDate = new Date().toISOString();
  const pubRaw = str(body.pubDate);
  if (pubRaw) {
    const t = Date.parse(pubRaw);
    if (!Number.isFinite(t)) errors.push({ field: "pubDate", code: "invalid_date" });
    else pubDate = new Date(t).toISOString();
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    warnings,
    value: {
      version: version!,
      platform: platform as PosReleasePlatform,
      channel: channel as PosReleaseChannel,
      status: status as PosReleaseStatus,
      artifactUrl: artifactUrl!,
      fileName: fileName!,
      sizeBytes,
      sha256: sha256!,
      signature: signature!,
      signatureKeyId: parsedSig!.keyId,
      notes,
      minimumOs,
      minimumUpdatableVersion,
      pubDate,
    },
  };
}

export type ReleasePatch = Partial<
  Pick<PosRelease, "channel" | "status" | "notes" | "minimumOs" | "minimumUpdatableVersion">
>;

const PATCHABLE = new Set(["channel", "status", "notes", "minimumOs", "minimumUpdatableVersion"]);

/** Allowed status changes. `revoked` is final: a pulled build is never re-offered. */
export function isAllowedStatusTransition(from: PosReleaseStatus, to: PosReleaseStatus): boolean {
  if (from === to) return true;
  if (from === "draft") return to === "published" || to === "revoked";
  if (from === "published") return to === "revoked";
  return false;
}

export function validateReleasePatch(
  current: PosRelease,
  body: Record<string, unknown>,
): { ok: true; patch: ReleasePatch } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = [];
  const patch: ReleasePatch = {};

  for (const key of Object.keys(body)) {
    if (!PATCHABLE.has(key)) errors.push({ field: key, code: "immutable_field" });
  }

  if ("channel" in body) {
    const c = str(body.channel);
    if (!c || !(POS_RELEASE_CHANNELS as readonly string[]).includes(c)) errors.push({ field: "channel", code: "invalid_channel" });
    else patch.channel = c as PosReleaseChannel;
  }
  if ("status" in body) {
    const s = str(body.status);
    if (!s || !(POS_RELEASE_STATUSES as readonly string[]).includes(s)) errors.push({ field: "status", code: "invalid_status" });
    else if (!isAllowedStatusTransition(current.status, s as PosReleaseStatus)) errors.push({ field: "status", code: "invalid_transition" });
    else patch.status = s as PosReleaseStatus;
  }
  if ("notes" in body) {
    const n = typeof body.notes === "string" ? body.notes.trim() : null;
    if (n === null || n.length > MAX_NOTES_LENGTH) errors.push({ field: "notes", code: "invalid_notes" });
    else patch.notes = n;
  }
  if ("minimumOs" in body) {
    const m = str(body.minimumOs);
    if (!m || m.length > MAX_MINIMUM_OS_LENGTH) errors.push({ field: "minimumOs", code: "invalid_minimum_os" });
    else patch.minimumOs = m;
  }
  if ("minimumUpdatableVersion" in body) {
    const v = body.minimumUpdatableVersion;
    if (v === null || v === "") patch.minimumUpdatableVersion = null;
    else if (typeof v === "string" && isValidVersion(v.trim())) patch.minimumUpdatableVersion = v.trim();
    else errors.push({ field: "minimumUpdatableVersion", code: "invalid_version" });
  }
  if (current.status === "revoked" && Object.keys(patch).some((k) => k !== "notes")) {
    errors.push({ field: "status", code: "release_revoked" });
  }

  return errors.length ? { ok: false, errors } : { ok: true, patch };
}
