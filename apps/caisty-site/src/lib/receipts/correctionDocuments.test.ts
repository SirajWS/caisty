import { afterEach, describe, expect, it, vi } from "vitest";

import {
  buildCorrectionPdfFilename,
  compactCorrectionReference,
  fetchAllPortalReceiptCorrections,
  formatCorrectionMinorUnits,
  isPortalCorrectionPdfLocaleSupported,
} from "./correctionDocuments";
import { PORTAL_CORRECTION_PAGE_MAX } from "../portalApi";

const mocks = vi.hoisted(() => ({
  fetchPortalReceiptCorrections: vi.fn(),
  fetchPortalCorrectionDocument: vi.fn(),
}));

vi.mock("../portalApi", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../portalApi.js")>();
  return {
    ...actual,
    fetchPortalReceiptCorrections: mocks.fetchPortalReceiptCorrections,
    fetchPortalCorrectionDocument: mocks.fetchPortalCorrectionDocument,
  };
});

describe("correction document presentation", () => {
  it("allows the Portal correction PDF in every Portal language, Arabic included (REPORTS.PDF.ARABIC.1)", () => {
    expect(isPortalCorrectionPdfLocaleSupported("ar")).toBe(true);
    expect(isPortalCorrectionPdfLocaleSupported("en")).toBe(true);
    expect(isPortalCorrectionPdfLocaleSupported("de")).toBe(true);
    expect(isPortalCorrectionPdfLocaleSupported("fr")).toBe(true);
  });

  it("builds a compact presentation-only reference from the full UUID", () => {
    expect(
      compactCorrectionReference("e5854ff7-439a-4284-883f-675cc70ed620"),
    ).toBe("REF · E5854FF7");
  });

  it("keeps the canonical UUID in a collision-safe filename", () => {
    const name = buildCorrectionPdfFilename(
      "R20261129-K17-0002",
      "e5854ff7-439a-4284-883f-675cc70ed620",
    );
    expect(name).toBe(
      "correction-r20261129-k17-0002-e5854ff7-439a-4284-883f-675cc70ed620.pdf",
    );
    expect(name).toContain("e5854ff7-439a-4284-883f-675cc70ed620");
  });

  it("formats TND/LYD/EUR refunds as negative minor units without a factor-of-ten error", () => {
    expect(formatCorrectionMinorUnits(7000, "TND", "en-GB", "—")).toMatch(/7[.,]000/);
    expect(formatCorrectionMinorUnits(7000, "TND", "en-GB", "—")).toMatch(/-/);
    expect(formatCorrectionMinorUnits(7000, "TND", "en-GB", "—")).not.toMatch(/70[.,]000/);
    expect(formatCorrectionMinorUnits(14000, "TND", "en-GB", "—")).toMatch(/14[.,]000/);
    expect(formatCorrectionMinorUnits(14000, "TND", "en-GB", "—")).not.toMatch(/140[.,]000/);
    expect(formatCorrectionMinorUnits(1330, "TND", "en-GB", "—")).toMatch(/1[.,]330/);
    expect(formatCorrectionMinorUnits(1118, "TND", "en-GB", "—")).toMatch(/1[.,]118/);
    expect(formatCorrectionMinorUnits(224, "EUR", "en-GB", "—")).toMatch(/2[.,]24/);
    expect(formatCorrectionMinorUnits(13125, "LYD", "en-GB", "—")).toMatch(/13[.,]125/);
    expect(formatCorrectionMinorUnits(0, "TND", "en-GB", "—")).not.toMatch(/-/);
    expect(formatCorrectionMinorUnits(null, "TND", "en-GB", "Unavailable")).toBe(
      "Unavailable",
    );
  });
});

describe("correction list pagination", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("retrieves documents beyond the first 32 events", async () => {
    const first = Array.from({ length: PORTAL_CORRECTION_PAGE_MAX }, (_, i) => ({
      correctionDocumentId: `00000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    }));
    const rest = Array.from({ length: 8 }, (_, i) => ({
      correctionDocumentId: `00000000-0000-4000-8000-${String(i + 101).padStart(12, "0")}`,
    }));
    mocks.fetchPortalReceiptCorrections
      .mockResolvedValueOnce({
        ok: true,
        totalCount: 108,
        limit: 100,
        offset: 0,
        corrections: first,
      })
      .mockResolvedValueOnce({
        ok: true,
        totalCount: 108,
        limit: 100,
        offset: 100,
        corrections: rest,
      });

    const page = await fetchAllPortalReceiptCorrections(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(page.totalCount).toBe(108);
    expect(page.corrections).toHaveLength(108);
    expect(mocks.fetchPortalReceiptCorrections).toHaveBeenCalledTimes(2);
    expect(mocks.fetchPortalReceiptCorrections).toHaveBeenNthCalledWith(
      1,
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      { limit: 100, offset: 0 },
    );
  });
});
