import { beforeEach, describe, expect, it, vi } from "vitest";

const selectMock = vi.fn();

// CURRENCY.INTL.1 — organization timezone lookup (not configured: legacy calendar).
vi.mock("../../lib/orgTimezone.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/orgTimezone.js")>();
  return {
    ...actual,
    loadOrgTimeZoneSetting: vi.fn(async () => null),
    loadOrgReportingTimeZone: vi.fn(async () => actual.LEGACY_REPORTING_TIMEZONE),
  };
});
vi.mock("../../db/client.js", () => ({
  db: {
    select: (...args: unknown[]) => selectMock(...args),
  },
}));

import {
  fetchPosReceiptHistoryPage,
  PosReceiptHistoryQueryError,
  POS_RECEIPT_HISTORY_MAX_PAGE_SIZE,
} from "../posReceiptHistory.js";

function chainResult(rows: unknown[]) {
  const thenable = {
    from: vi.fn(() => thenable),
    leftJoin: vi.fn(() => thenable),
    where: vi.fn(() => thenable),
    orderBy: vi.fn(() => thenable),
    limit: vi.fn(() => thenable),
    offset: vi.fn(() => thenable),
    then: (resolve: (v: unknown) => unknown) => Promise.resolve(resolve(rows)),
  };
  return thenable;
}

describe("fetchPosReceiptHistoryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects missing organization context", async () => {
    await expect(fetchPosReceiptHistoryPage({ orgId: "" })).rejects.toMatchObject({
      code: "org_missing",
      statusCode: 400,
    });
  });

  it("rejects invalid payment method", async () => {
    await expect(
      fetchPosReceiptHistoryPage({ orgId: "org-1", paymentMethod: "BITCOIN" }),
    ).rejects.toBeInstanceOf(PosReceiptHistoryQueryError);
  });

  it("rejects oversized custom ranges", async () => {
    await expect(
      fetchPosReceiptHistoryPage({
        orgId: "org-1",
        from: "2024-01-01",
        to: "2025-12-31",
      }),
    ).rejects.toMatchObject({ code: "range_too_large" });
  });

  it("caps page size and returns mapped receipts", async () => {
    const receiptRow = {
      id: "cloud-1",
      localReceiptId: "local-1",
      localOrderId: "order-1",
      receiptNumber: "R20261130-K18-0001",
      soldAt: new Date("2026-11-30T11:00:00.000Z"),
      deviceId: "dev-k18",
      currency: "TND",
      netCents: 11765,
      taxCents: 2235,
      grossCents: 14000,
      status: "partial_refund",
      financialCalculationVersion: 2,
      stationCode: "K18",
      deviceName: "Register K18",
    };

    let call = 0;
    selectMock.mockImplementation(() => {
      call += 1;
      if (call === 1) return chainResult([{ total: 1 }]);
      if (call === 2) return chainResult([receiptRow]);
      if (call === 3) {
        return chainResult([
          {
            receiptId: "cloud-1",
            eventType: "partial_refund",
            payload: { amountCents: 7000 },
          },
        ]);
      }
      return chainResult([
        {
          localReceiptId: "local-1",
          localOrderId: "order-1",
          method: "CARD",
          amountCents: 14000,
        },
      ]);
    });

    const page = await fetchPosReceiptHistoryPage({
      orgId: "org-1",
      search: "K18-0001",
      pageSize: 999,
    });

    expect(page.pageSize).toBe(POS_RECEIPT_HISTORY_MAX_PAGE_SIZE);
    expect(page.timezone).toBe("Europe/Berlin");
    expect(page.receipts).toHaveLength(1);
    expect(page.receipts[0]).toMatchObject({
      receiptNumber: "R20261130-K18-0001",
      paymentMethod: "CARD",
      stationCode: "K18",
      originalGrossMinor: 14000,
      financialStatus: "partially_refunded",
    });
    expect(page.from).toBeNull();
    expect(page.to).toBeNull();
  });
});
