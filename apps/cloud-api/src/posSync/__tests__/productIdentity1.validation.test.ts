/**
 * REPORTS.PRODUCT.IDENTITY.1 — sale line catalog product id: shape validation
 * (validateSyncBatch) and organization verification (PosSyncService). An
 * invalid, foreign or missing id is stored as NULL; the sale is never rejected.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ mockSelect: vi.fn() }));

vi.mock("../../db/client.js", () => ({
  db: { select: mocks.mockSelect },
}));

import { PosSyncService } from "../PosSyncService.js";
import { parseCatalogProductId, validateSyncBatchRequest } from "../validateSyncBatch.js";
import type { PosSyncReceiptOriginalLinePayload } from "../types.js";

const DEVICE_ID = "00000000-0000-0000-0000-000000000099";
const BATCH_ID = "11111111-1111-4111-8111-111111111111";
const EVENT_ID = "22222222-2222-4222-8222-222222222222";
const CATALOG = "0caeb25a-936c-42e1-8db8-f235fd9c1eb3";
const ORG = "11111111-1111-1111-1111-111111111111";

function v2Line(lineIndex: number, extra: Record<string, unknown>) {
  return {
    lineIndex,
    originalLineId: `line-${lineIndex}`,
    sku: `p_local${lineIndex}`,
    quantity: 1,
    unitPriceCents: 7000,
    preDiscountGrossCents: 7000,
    itemDiscountCents: 0,
    cartDiscountCents: 0,
    finalGrossCents: 7000,
    taxCents: 1118,
    netCents: 5882,
    taxRateBps: 1900,
    ...extra,
  };
}

function validate(lines: Array<Record<string, unknown>>) {
  const result = validateSyncBatchRequest({
    deviceId: DEVICE_ID,
    licenseKey: "CSTY-TEST",
    batch: { batchId: BATCH_ID, sequence: 1 },
    events: [
      {
        eventId: EVENT_ID,
        type: "receipt",
        payload: {
          localReceiptId: "rcpt-pi1",
          netCents: 5882 * lines.length,
          taxCents: 1118 * lines.length,
          grossCents: 7000 * lines.length,
          soldAt: "2026-12-08T10:00:00.000Z",
          financialCalculationVersion: 2,
          originalLines: lines,
        },
      },
    ],
  });
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error("batch rejected");
  const event = result.request.events[0]!;
  expect(event.ingestError).toBeUndefined();
  return (event.payload as { originalLines: PosSyncReceiptOriginalLinePayload[] }).originalLines;
}

describe("parseCatalogProductId", () => {
  it("accepts UUID strings (normalized to lower case) and nothing else", () => {
    expect(parseCatalogProductId(CATALOG)).toBe(CATALOG);
    expect(parseCatalogProductId(` ${CATALOG.toUpperCase()} `)).toBe(CATALOG);
    expect(parseCatalogProductId("p_abc1234")).toBeNull();
    expect(parseCatalogProductId(`${CATALOG}x`)).toBeNull();
    expect(parseCatalogProductId("'; drop table x; --")).toBeNull();
    expect(parseCatalogProductId("")).toBeNull();
    expect(parseCatalogProductId(null)).toBeNull();
    expect(parseCatalogProductId(undefined)).toBeNull();
    expect(parseCatalogProductId(12345)).toBeNull();
    expect(parseCatalogProductId({ id: CATALOG })).toBeNull();
  });
});

describe("validateSyncBatchRequest — original line catalogProductId", () => {
  it("keeps a well-formed id and the local sku unchanged", () => {
    const [line] = validate([v2Line(0, { catalogProductId: CATALOG.toUpperCase() })]);
    expect(line.catalogProductId).toBe(CATALOG);
    expect(line.sku).toBe("p_local0");
    expect(line.finalGrossCents).toBe(7000);
  });

  it("drops malformed ids but still accepts the sale", () => {
    const lines = validate([
      v2Line(0, { catalogProductId: "p_local0" }),
      v2Line(1, { catalogProductId: 42 }),
      v2Line(2, { catalogProductId: { id: CATALOG } }),
    ]);
    expect(lines).toHaveLength(3);
    for (const line of lines) expect(line).not.toHaveProperty("catalogProductId");
  });

  it("accepts explicit null (local-only product) and a missing field (older POS versions)", () => {
    const lines = validate([v2Line(0, { catalogProductId: null }), v2Line(1, {})]);
    expect(lines).toHaveLength(2);
    expect(lines[0]).not.toHaveProperty("catalogProductId");
    expect(lines[1]).not.toHaveProperty("catalogProductId");
    expect(lines.map((l) => l.sku)).toEqual(["p_local0", "p_local1"]);
  });
});

describe("PosSyncService.verifiedCatalogProductIds", () => {
  const service = new PosSyncService() as unknown as {
    verifiedCatalogProductIds(
      orgId: string,
      lines: Array<Partial<PosSyncReceiptOriginalLinePayload>>,
    ): Promise<Set<string>>;
  };

  function selectReturning(result: Promise<unknown[]>) {
    const where = vi.fn().mockReturnValue(result);
    const from = vi.fn().mockReturnValue({ where });
    mocks.mockSelect.mockReturnValue({ from });
    return { from, where };
  }

  beforeEach(() => {
    mocks.mockSelect.mockReset();
  });

  it("does not query when no line carries a well-formed id (older POS, local-only)", async () => {
    const ids = await service.verifiedCatalogProductIds(ORG, [
      { lineIndex: 0 },
      { lineIndex: 1, catalogProductId: null },
      { lineIndex: 2, catalogProductId: "p_x" },
    ]);
    expect(ids.size).toBe(0);
    expect(mocks.mockSelect).not.toHaveBeenCalled();
  });

  it("keeps only ids the organization-scoped catalog query returns (cross-organization ids → none)", async () => {
    const foreign = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
    const { where } = selectReturning(Promise.resolve([{ id: CATALOG }]));
    const ids = await service.verifiedCatalogProductIds(ORG, [
      { lineIndex: 0, catalogProductId: CATALOG },
      { lineIndex: 1, catalogProductId: CATALOG },
      { lineIndex: 2, catalogProductId: foreign },
    ]);
    expect([...ids]).toEqual([CATALOG]);
    expect(ids.has(foreign)).toBe(false);
    expect(mocks.mockSelect).toHaveBeenCalledTimes(1);
    expect(where).toHaveBeenCalledTimes(1);
  });

  it("a failed catalog lookup stores NULL instead of rejecting the sale", async () => {
    selectReturning(Promise.reject(new Error("connection reset")));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await expect(
      service.verifiedCatalogProductIds(ORG, [{ lineIndex: 0, catalogProductId: CATALOG }]),
    ).resolves.toEqual(new Set());
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
