// RECEIPT.PRESENTATION.CLOUD.1 — the Portal shows the issuer exactly as the
// selling station froze it; no stored presentation = "not recorded".
import { describe, expect, it, vi } from "vitest";

import { buildReceiptDetailPdfModel } from "../documents/buildReceiptDetailPdfModel";
import { buildReceiptDetailDocumentLabels } from "../documents/documentLabels";
import type { PortalReceiptDetailResponse, PortalReceiptPresentation } from "../portalApi";
import { getPortalTranslations } from "../translations";
import {
  historicalReceiptIdentity,
  loadRecordedReceiptLogo,
  prepareLogoForPdf,
  receiptIssuerView,
  verifiedReceiptAsset,
} from "./receiptIssuer";

const LOGO =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
// Same reference the Cloud and PostgreSQL compute (049 dry run).
const LOGO_SHA = "624fc0a006e31b1610bb226be8b1a87911b9c54a390e789e1f30c2517d64db19";

const PRESENTATION: PortalReceiptPresentation = {
  v: 1,
  issuer: {
    brand: "Staging Siraj",
    legalName: "Siraj SARL",
    addressLine1: "12 Rue de Carthage",
    postalCode: "1000",
    city: "Tunis",
    country: "TN",
    vatId: "1234567/A/M/000",
  },
  branding: { logoSha256: LOGO_SHA, footerNote: "Merci pour votre visite" },
  station: { code: "K19", name: "Caisse secondaire" },
  queueNumber: 5,
};

function detail(presentation: PortalReceiptPresentation | null): PortalReceiptDetailResponse {
  return {
    receipt: {
      id: "c10d0000-0000-4000-8000-000000000005",
      localReceiptId: "4db98005",
      receiptNumber: "R20261207-K19-0005",
      issuedAt: "2026-12-07T10:00:00.000Z",
      customer: null,
      paymentMethod: "cash",
      status: "active",
      fiscalStatus: "pending",
      amountCents: 27000,
      currency: "TND",
      deviceName: "Renamed Device Today",
      stationCode: "K19",
      cashier: "abir",
      localOrderId: "o1",
      netCents: 21870,
      taxCents: 5130,
      grossCents: 27000,
      items: [],
      presentation,
    } as unknown as PortalReceiptDetailResponse["receipt"],
    events: [],
    timeline: [],
    refundSummary: { originalAmountCents: 27000, refundedAmountCents: 0, refundableAmountCents: 27000, currency: "TND" },
    hasPaymentChange: false,
    printStats: { status: "unknown", printRequestCount: 0, reprintRequestCount: 0, hasOriginalPrint: false, reprintCount: 0, lastPrintAt: null, reprintActor: null },
  } as unknown as PortalReceiptDetailResponse;
}

const meta = { locale: "en-GB", timezone: "Europe/Berlin", currency: "TND", businessName: "Today's Business" } as never;

describe("receiptIssuerView", () => {
  it.each(["en", "de", "fr", "ar"] as const)("%s: rows from the recorded presentation, translated labels", (lang) => {
    const r = getPortalTranslations(lang).receipts;
    const view = receiptIssuerView(PRESENTATION, r);
    expect(view.recorded).toBe(true);
    expect(view.rows).toEqual([
      [r.issuerName, "Staging Siraj"],
      [r.issuerLegalName, "Siraj SARL"],
      [r.issuerAddress, "12 Rue de Carthage, 1000 Tunis, TN"],
      [r.issuerVatId, "1234567/A/M/000"],
      [r.issuerStation, "K19 — Caisse secondaire"],
      [r.issuerQueue, "#005"],
      [r.issuerFooter, "Merci pour votre visite"],
    ]);
    expect(view.logoSha256).toBe(LOGO_SHA);
    expect(r.issuerNotRecorded.length).toBeGreaterThan(0);
  });

  it("missing or unknown presentation is not recorded", () => {
    const r = getPortalTranslations("en").receipts;
    expect(receiptIssuerView(null, r)).toEqual({ recorded: false, rows: [], logoSha256: null });
    expect(receiptIssuerView({ ...PRESENTATION, v: 2 } as never, r).recorded).toBe(false);
  });
});

describe("recorded logo", () => {
  it("is shown only when its SHA-256 is the reference", async () => {
    expect(await verifiedReceiptAsset(LOGO_SHA, LOGO)).toBe(LOGO);
    expect(await verifiedReceiptAsset("e".repeat(64), LOGO)).toBe("");
    expect(await verifiedReceiptAsset(LOGO_SHA, "data:image/svg+xml;base64,PHN2Zy8+")).toBe("");
    const ok = vi.fn(async (sha: string) => ({ ok: true, sha256: sha, dataUrl: LOGO }));
    expect(await loadRecordedReceiptLogo(LOGO_SHA, ok)).toBe(LOGO);
    const swapped = vi.fn(async (sha: string) => ({ ok: true, sha256: sha, dataUrl: LOGO.replace("A60e6", "A60e7") }));
    expect(await loadRecordedReceiptLogo(LOGO_SHA, swapped)).toBe("");
    const failing = vi.fn(async () => {
      throw new Error("503");
    });
    expect(await loadRecordedReceiptLogo(LOGO_SHA, failing)).toBe("");
    expect(await loadRecordedReceiptLogo(null, ok)).toBe("");
  });
});

describe("Portal receipt PDF issuer", () => {
  it.each(["en", "de", "fr", "ar"] as const)("%s: recorded issuer in the PDF, totals unchanged", (lang) => {
    const t = getPortalTranslations(lang);
    const model = buildReceiptDetailPdfModel({ meta, labels: buildReceiptDetailDocumentLabels(t), detail: detail(PRESENTATION) });
    expect(model.issuer?.rows[0]).toEqual([t.receipts.issuerName, "Staging Siraj"]);
    expect(JSON.stringify(model.issuer)).not.toContain("Today's Business");
    expect(model.totals.find(([k]) => k === t.receipts.grossTotal)?.[1]).toMatch(/27[.,]000/);
  });

  it("without a stored presentation the PDF model has no issuer (rendered as not recorded)", () => {
    const t = getPortalTranslations("en");
    const model = buildReceiptDetailPdfModel({ meta, labels: buildReceiptDetailDocumentLabels(t), detail: detail(null) });
    expect(model.issuer).toBeNull();
    expect(buildReceiptDetailDocumentLabels(t).issuerNotRecorded).toBe(t.receipts.issuerNotRecorded);
  });
});

describe("historical header identity (never the account's current identity)", () => {
  it("recorded issuer and station, or not recorded", () => {
    expect(historicalReceiptIdentity(PRESENTATION, "Not recorded")).toEqual({
      businessName: "Staging Siraj",
      storeName: "K19 — Caisse secondaire",
      stationName: "Caisse secondaire",
    });
    expect(historicalReceiptIdentity(null, "Not recorded")).toEqual({
      businessName: "Not recorded",
      storeName: "Not recorded",
      stationName: null,
    });
  });

  it.each(["en", "de", "fr", "ar"] as const)("%s: PDF header and device use the recorded values", (lang) => {
    const t = getPortalTranslations(lang);
    const labels = buildReceiptDetailDocumentLabels(t);
    const recorded = buildReceiptDetailPdfModel({ meta, labels, detail: detail(PRESENTATION) });
    expect(recorded.headerIdentity).toEqual({ businessName: "Staging Siraj", storeName: "K19 — Caisse secondaire" });
    expect(recorded.summary.find(([k]) => k === labels.colDevice)?.[1]).toBe("Caisse secondaire");
    const legacy = buildReceiptDetailPdfModel({ meta, labels, detail: detail(null) });
    expect(legacy.headerIdentity).toEqual({ businessName: t.receipts.issuerNotRecorded, storeName: t.receipts.issuerNotRecorded });
    expect(JSON.stringify(legacy.headerIdentity)).not.toContain("Today's Business");
    // Older receipts keep the existing device label.
    expect(legacy.summary.find(([k]) => k === labels.colDevice)?.[1]).toBe("Renamed Device Today");
  });
});

describe("prepareLogoForPdf", () => {
  const WEBP = "data:image/webp;base64,UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==";
  const loader = (png: string) =>
    vi.fn(async () => ({ width: 200, height: 50, toPng: () => png }));

  it("embeds PNG as recorded, fitted with its aspect ratio", async () => {
    const out = await prepareLogoForPdf(LOGO, { loader: loader("unused") });
    expect(out).toEqual({ dataUrl: LOGO, widthMm: 30, heightMm: 7.5 });
  });

  it("converts a verified WebP logo to PNG for the PDF", async () => {
    const out = await prepareLogoForPdf(WEBP, { loader: loader(LOGO) });
    expect(out?.dataUrl).toBe(LOGO);
  });

  it("no logo when the image cannot be decoded or the conversion fails", async () => {
    expect(await prepareLogoForPdf(WEBP, { loader: vi.fn(async () => null) })).toBeNull();
    expect(await prepareLogoForPdf(WEBP, { loader: loader("") })).toBeNull();
    expect(await prepareLogoForPdf("data:image/svg+xml;base64,PHN2Zy8+", { loader: loader(LOGO) })).toBeNull();
  });
});

