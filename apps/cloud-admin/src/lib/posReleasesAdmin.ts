// POS.UPDATE.1 — Caisty Admin release management: API calls + pure form checks.
// The server validates again (HTTPS URL, SHA-256, signature key pinning); these
// checks only give the operator early, specific feedback.
import { apiGet, apiPatch, apiPost } from "./api";

export type PosReleaseChannel = "stable" | "beta";
export type PosReleaseStatus = "draft" | "published" | "revoked";

export type AdminPosRelease = {
  id: string;
  version: string;
  platform: string;
  channel: PosReleaseChannel;
  status: PosReleaseStatus;
  artifactUrl: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  signatureKeyId: string;
  notes: string;
  minimumOs: string;
  minimumUpdatableVersion: string | null;
  pubDate: string;
  createdAt: string;
  updatedAt: string;
};

export type AdminPosReleaseList = {
  ok: true;
  persistence: "memory" | "database";
  updaterKeyId: string | null;
  releases: AdminPosRelease[];
};

export type PosReleaseForm = {
  version: string;
  channel: PosReleaseChannel;
  artifactUrl: string;
  sizeBytes: string;
  sha256: string;
  signature: string;
  notes: string;
  minimumOs: string;
  minimumUpdatableVersion: string;
};

export const EMPTY_POS_RELEASE_FORM: PosReleaseForm = {
  version: "",
  channel: "beta",
  artifactUrl: "",
  sizeBytes: "",
  sha256: "",
  signature: "",
  notes: "",
  minimumOs: "",
  minimumUpdatableVersion: "",
};

const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z-]+(\.[0-9A-Za-z-]+)*)?$/;

export type FormErrors = Partial<Record<keyof PosReleaseForm, string>>;

/** Returns human-readable problems per field; empty object = ready to submit. */
export function validatePosReleaseForm(f: PosReleaseForm): FormErrors {
  const e: FormErrors = {};
  if (!VERSION_RE.test(f.version.trim())) e.version = "Version must look like 1.2.3 or 1.2.3-beta.1";
  try {
    const u = new URL(f.artifactUrl.trim());
    if (u.protocol !== "https:") e.artifactUrl = "Installer URL must use HTTPS";
    else if (!u.pathname.toLowerCase().endsWith(".exe")) e.artifactUrl = "Installer URL must point to the .exe";
  } catch {
    e.artifactUrl = "Installer URL is not a valid URL";
  }
  const size = Number(f.sizeBytes.trim());
  if (!Number.isInteger(size) || size <= 0) e.sizeBytes = "Size must be a positive number of bytes";
  if (!/^[0-9a-fA-F]{64}$/.test(f.sha256.trim())) e.sha256 = "SHA-256 must be 64 hexadecimal characters";
  const sig = f.signature.trim();
  if (!sig) e.signature = "Paste the content of the .sig file";
  else if (!/^[A-Za-z0-9+/]+={0,2}$/.test(sig)) e.signature = "Signature must be the base64 content of the .sig file";
  if (f.minimumUpdatableVersion.trim() && !VERSION_RE.test(f.minimumUpdatableVersion.trim())) {
    e.minimumUpdatableVersion = "Minimum version must look like 1.2.3";
  }
  if (f.notes.length > 10_000) e.notes = "Release notes are limited to 10,000 characters";
  return e;
}

export function toCreatePayload(f: PosReleaseForm) {
  return {
    version: f.version.trim(),
    channel: f.channel,
    status: "draft" as const,
    artifactUrl: f.artifactUrl.trim(),
    sizeBytes: Number(f.sizeBytes.trim()),
    sha256: f.sha256.trim().toLowerCase(),
    signature: f.signature.trim(),
    notes: f.notes.trim(),
    ...(f.minimumOs.trim() ? { minimumOs: f.minimumOs.trim() } : {}),
    ...(f.minimumUpdatableVersion.trim() ? { minimumUpdatableVersion: f.minimumUpdatableVersion.trim() } : {}),
  };
}

/** Actions offered per row. Revoked is final; published never returns to draft. */
export function releaseRowActions(r: Pick<AdminPosRelease, "status" | "channel">): Array<
  "publish" | "promote_stable" | "move_beta" | "revoke"
> {
  if (r.status === "revoked") return [];
  const out: Array<"publish" | "promote_stable" | "move_beta" | "revoke"> = [];
  if (r.status === "draft") out.push("publish");
  out.push(r.channel === "beta" ? "promote_stable" : "move_beta");
  out.push("revoke");
  return out;
}

export function fetchPosReleases() {
  return apiGet<AdminPosReleaseList>("/admin/pos/releases");
}

export function createPosRelease(f: PosReleaseForm) {
  return apiPost<ReturnType<typeof toCreatePayload>, { ok: true; release: AdminPosRelease; warnings: string[] }>(
    "/admin/pos/releases",
    toCreatePayload(f),
  );
}

export function updatePosRelease(id: string, patch: Partial<Pick<AdminPosRelease, "channel" | "status" | "notes">>) {
  return apiPatch<typeof patch, { ok: true; release: AdminPosRelease }>(`/admin/pos/releases/${encodeURIComponent(id)}`, patch);
}
