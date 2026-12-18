// POS.RELEASE.1 — Caisty Business: latest stable Caisty POS installer from Caisty Cloud
// (GET /portal/pos/release), falling back to the build-time configuration in
// config/posConfig.ts when the Cloud has no published release or is unreachable.
import React from "react";

import { getPosReleaseConfig, type PosReleaseConfig } from "../../config/posConfig";
import { getStoredPortalToken } from "../portalApi";

export type CloudPosRelease = {
  version: string;
  channel: string;
  platform: string;
  pubDate: string;
  notes: string;
  downloadUrl: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  minimumOs: string;
};

export type PosReleaseView = {
  release: PosReleaseConfig;
  source: "cloud" | "build";
  minimumOs: string | null;
};

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/;

/** Accepts only a complete, HTTPS-backed release; anything else keeps the build configuration. */
export function parseCloudPosRelease(json: unknown): CloudPosRelease | null {
  if (!json || typeof json !== "object") return null;
  const r = (json as { release?: unknown }).release as Record<string, unknown> | undefined;
  if (!r || typeof r !== "object") return null;
  const str = (k: string) => (typeof r[k] === "string" ? (r[k] as string) : "");
  const url = str("downloadUrl");
  let https = false;
  try {
    https = new URL(url).protocol === "https:";
  } catch {
    https = false;
  }
  const size = typeof r.sizeBytes === "number" ? r.sizeBytes : NaN;
  if (!VERSION_RE.test(str("version")) || !https || !/^[0-9a-f]{64}$/.test(str("sha256")) || !(size > 0)) return null;
  if (!/\.exe$/i.test(str("fileName"))) return null;
  return {
    version: str("version"),
    channel: str("channel"),
    platform: str("platform"),
    pubDate: str("pubDate"),
    notes: str("notes"),
    downloadUrl: url,
    fileName: str("fileName"),
    sizeBytes: size,
    sha256: str("sha256"),
    minimumOs: str("minimumOs"),
  };
}

export function mergeCloudRelease(base: PosReleaseConfig, cloud: CloudPosRelease | null): PosReleaseView {
  if (!cloud) return { release: base, source: "build", minimumOs: null };
  return {
    source: "cloud",
    minimumOs: cloud.minimumOs || null,
    release: {
      ...base,
      latestVersion: cloud.version,
      releaseDate: cloud.pubDate || null,
      releaseNotesSummary: cloud.notes || base.releaseNotesSummary,
      releaseNotesUrl: cloud.notes ? null : base.releaseNotesUrl,
      installer: {
        ...base.installer,
        fileName: cloud.fileName,
        downloadUrl: cloud.downloadUrl,
        sizeBytes: cloud.sizeBytes,
        sha256: cloud.sha256,
        available: true,
      },
    },
  };
}

const RAW_API_BASE = import.meta.env.VITE_CLOUD_API_URL || (import.meta.env.DEV ? "http://localhost:3333" : "https://api.caisty.com");
const API_BASE = String(RAW_API_BASE).replace(/\/+$/, "");

export async function fetchCloudPosRelease(fetchImpl: typeof fetch = fetch): Promise<CloudPosRelease | null> {
  const token = getStoredPortalToken();
  if (!token) return null;
  try {
    const res = await fetchImpl(`${API_BASE}/portal/pos/release`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    return parseCloudPosRelease(await res.json());
  } catch {
    return null;
  }
}

/** Release shown in Caisty Business: build configuration first, replaced by Cloud data once loaded. */
export function usePosRelease(): PosReleaseView {
  const base = React.useMemo(() => getPosReleaseConfig(), []);
  const [view, setView] = React.useState<PosReleaseView>(() => mergeCloudRelease(base, null));
  React.useEffect(() => {
    let cancelled = false;
    void fetchCloudPosRelease().then((cloud) => {
      if (!cancelled && cloud) setView(mergeCloudRelease(base, cloud));
    });
    return () => {
      cancelled = true;
    };
  }, [base]);
  return view;
}
