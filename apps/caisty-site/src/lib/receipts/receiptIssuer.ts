/**
 * RECEIPT.PRESENTATION.CLOUD.1 — the issuer of a receipt exactly as the
 * selling station froze it at checkout (Cloud `presentation`). A receipt
 * without a stored presentation is "not recorded"; today's business profile
 * is never used in its place.
 */
import type { PortalReceiptPresentation } from "../portalApi";

export type ReceiptIssuerLabels = {
  issuerName: string;
  issuerLegalName: string;
  issuerAddress: string;
  issuerVatId: string;
  issuerTaxNumber: string;
  issuerPhone: string;
  issuerStation: string;
  issuerQueue: string;
  issuerFooter: string;
};

export type ReceiptIssuerView =
  | { recorded: false; rows: []; logoSha256: null }
  | { recorded: true; rows: Array<[string, string]>; logoSha256: string | null };

const SHA256_HEX = /^[0-9a-f]{64}$/;

const text = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function receiptIssuerView(
  presentation: PortalReceiptPresentation | null | undefined,
  labels: ReceiptIssuerLabels,
): ReceiptIssuerView {
  if (!presentation || presentation.v !== 1) return { recorded: false, rows: [], logoSha256: null };
  const issuer = presentation.issuer ?? {};
  const branding = presentation.branding ?? {};
  const rows: Array<[string, string]> = [];
  const push = (label: string, value: string) => {
    if (value) rows.push([label, value]);
  };
  push(labels.issuerName, text(issuer.brand));
  if (text(issuer.legalName) !== text(issuer.brand)) push(labels.issuerLegalName, text(issuer.legalName));
  const place = [text(issuer.postalCode), text(issuer.city)].filter(Boolean).join(" ");
  push(labels.issuerAddress, [text(issuer.addressLine1), place, text(issuer.country)].filter(Boolean).join(", "));
  push(labels.issuerVatId, text(issuer.vatId));
  push(labels.issuerTaxNumber, text(issuer.taxNumber));
  push(labels.issuerPhone, text(issuer.phone));
  const station = presentation.station;
  push(
    labels.issuerStation,
    [text(station?.code), text(station?.name)].filter(Boolean).join(" — "),
  );
  if (Number.isInteger(presentation.queueNumber)) {
    push(labels.issuerQueue, `#${String(presentation.queueNumber).padStart(3, "0")}`);
  }
  push(
    labels.issuerFooter,
    [text(branding.footerNote), text(branding.footerPromoText)].filter(Boolean).join(" · "),
  );
  const logo = text(branding.logoSha256);
  return { recorded: true, rows, logoSha256: SHA256_HEX.test(logo) ? logo : null };
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The image only when its SHA-256 is the recorded reference (never a substitute). */
export async function verifiedReceiptAsset(sha256: string, dataUrl: unknown): Promise<string> {
  if (!SHA256_HEX.test(sha256) || typeof dataUrl !== "string") return "";
  if (!/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(dataUrl)) return "";
  try {
    return (await sha256Hex(dataUrl)) === sha256 ? dataUrl : "";
  } catch {
    return "";
  }
}

/** Fetch + verify the recorded logo; "" when missing, unavailable or not identical. */
export async function loadRecordedReceiptLogo(
  sha256: string | null,
  fetcher: (sha256: string) => Promise<{ ok?: boolean; sha256?: string; dataUrl?: string }>,
): Promise<string> {
  if (!sha256) return "";
  try {
    const res = await fetcher(sha256);
    if (!res?.ok || res.sha256 !== sha256) return "";
    return await verifiedReceiptAsset(sha256, res.dataUrl);
  } catch {
    return "";
  }
}

/**
 * Account-independent identity for a historical receipt document header:
 * the recorded issuer and station, or "not recorded" (never today's account).
 */
export function historicalReceiptIdentity(
  presentation: PortalReceiptPresentation | null | undefined,
  notRecorded: string,
): { businessName: string; storeName: string; stationName: string | null } {
  if (!presentation || presentation.v !== 1) {
    return { businessName: notRecorded, storeName: notRecorded, stationName: null };
  }
  const brand = text(presentation.issuer?.brand) || text(presentation.issuer?.legalName);
  const station = [text(presentation.station?.code), text(presentation.station?.name)].filter(Boolean).join(" — ");
  return {
    businessName: brand || notRecorded,
    storeName: station || notRecorded,
    stationName: text(presentation.station?.name) || null,
  };
}

export type PdfLogo = { dataUrl: string; widthMm: number; heightMm: number };

type ImageLoader = (dataUrl: string) => Promise<{ width: number; height: number; toPng: () => string } | null>;

/** Browser image decode (+ PNG re-encode for WebP, which jsPDF cannot embed). */
const browserImageLoader: ImageLoader = (dataUrl) =>
  new Promise((resolve) => {
    if (typeof Image === "undefined" || typeof document === "undefined") return resolve(null);
    const img = new Image();
    img.onload = () => {
      const width = img.naturalWidth;
      const height = img.naturalHeight;
      resolve({
        width,
        height,
        toPng: () => {
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) return "";
          ctx.drawImage(img, 0, 0);
          return canvas.toDataURL("image/png");
        },
      });
    };
    img.onerror = () => resolve(null);
    img.src = dataUrl;
  });

/**
 * A verified recorded logo prepared for the PDF: PNG / JPEG as recorded,
 * WebP converted to PNG (pixels unchanged); fitted into maxW × maxH mm with
 * its aspect ratio. null when it cannot be decoded (the PDF then has no logo).
 */
export async function prepareLogoForPdf(
  verifiedDataUrl: string,
  { maxWidthMm = 30, maxHeightMm = 15, loader = browserImageLoader }: { maxWidthMm?: number; maxHeightMm?: number; loader?: ImageLoader } = {},
): Promise<PdfLogo | null> {
  const match = /^data:image\/(png|jpeg|webp);base64,/.exec(verifiedDataUrl || "");
  if (!match) return null;
  try {
    const decoded = await loader(verifiedDataUrl);
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) return null;
    const dataUrl = match[1] === "webp" ? decoded.toPng() : verifiedDataUrl;
    if (!/^data:image\/(png|jpeg);base64,/.test(dataUrl)) return null;
    const scale = Math.min(maxWidthMm / decoded.width, maxHeightMm / decoded.height);
    return { dataUrl, widthMm: decoded.width * scale, heightMm: decoded.height * scale };
  } catch {
    return null;
  }
}
