import { describe, expect, it } from "vitest";

import {
  adminAmountRefundFingerprint,
  allocateAmountOnlyTax,
  allocateShare,
  buildOriginalLineSnapshots,
  posLineRefundFingerprint,
  prepareLineRefund,
  previousHasAmbiguousLineQty,
  remainingRefundable,
} from "../posRefundCalc.js";

function eurLine(overrides: Partial<Parameters<typeof buildOriginalLineSnapshots>[0]["lines"][0]> = {}) {
  return {
    lineIndex: 0,
    productName: "Coffee",
    sku: "C1",
    quantity: 2,
    unitPriceCents: 500,
    lineTotalCents: 1000,
    taxRateBps: 1900,
    ...overrides,
  };
}

describe("posRefundCalc", () => {
  it("allocates the last remaining quantity as the residual amount", () => {
    expect(allocateShare(1000, 1, 3)).toBe(333);
    expect(allocateShare(1000, 2, 3)).toBe(667);
    expect(allocateShare(1000, 3, 3)).toBe(1000);
  });

  it("preserves original EUR prices and discounts on a full refund", () => {
    const lines = buildOriginalLineSnapshots({
      grossCents: 900,
      taxCents: 171,
      lines: [
        eurLine({ lineTotalCents: 1000, quantity: 2 }),
      ],
    });
    expect(lines[0].afterCartCents).toBe(900);
    expect(lines[0].unitPriceCents).toBe(500);
    const remaining = remainingRefundable({
      originalGrossCents: 900,
      originalTaxCents: 171,
      lines,
      previous: [],
    });
    const prepared = prepareLineRefund(remaining, [{ lineIndex: 0, qty: 2 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.full).toBe(true);
    expect(prepared.amountCents).toBe(900);
    expect(prepared.taxCents).toBe(171);
    expect(prepared.netCents).toBe(729);
  });

  it("supports TND millime precision on partial quantity refunds", () => {
    const lines = buildOriginalLineSnapshots({
      grossCents: 254000,
      taxCents: 48260,
      lines: [
        {
          lineIndex: 0,
          productName: "Plat",
          sku: null,
          quantity: 2,
          unitPriceCents: 127000,
          lineTotalCents: 254000,
          taxRateBps: 1900,
        },
      ],
    });
    const remaining = remainingRefundable({
      originalGrossCents: 254000,
      originalTaxCents: 48260,
      lines,
      previous: [],
    });
    const prepared = prepareLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.amountCents).toBe(127000);
    expect(prepared.taxCents).toBe(24130);
  });

  it("applies sequential partials then the residual final refund", () => {
    const lines = buildOriginalLineSnapshots({
      grossCents: 1000,
      taxCents: 190,
      lines: [eurLine({ quantity: 3, unitPriceCents: 334, lineTotalCents: 1000 })],
    });
    let remaining = remainingRefundable({
      originalGrossCents: 1000,
      originalTaxCents: 190,
      lines,
      previous: [],
    });
    const first = prepareLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    remaining = remainingRefundable({
      originalGrossCents: 1000,
      originalTaxCents: 190,
      lines,
      previous: [{ amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines }],
    });
    const second = prepareLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    remaining = remainingRefundable({
      originalGrossCents: 1000,
      originalTaxCents: 190,
      lines,
      previous: [
        { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
        { amountCents: second.amountCents, taxCents: second.taxCents, lines: second.lines },
      ],
    });
    const last = prepareLineRefund(remaining, [{ lineIndex: 0, qty: remaining.lines[0].remainingQty }]);
    expect(last.ok).toBe(true);
    if (!last.ok) return;
    expect(first.amountCents + second.amountCents + last.amountCents).toBe(1000);
    expect(first.taxCents + second.taxCents + last.taxCents).toBe(190);
    expect(last.full).toBe(true);
  });

  it("rejects excess quantity and amount and tax", () => {
    const lines = buildOriginalLineSnapshots({
      grossCents: 1000,
      taxCents: 190,
      lines: [eurLine()],
    });
    const remaining = remainingRefundable({
      originalGrossCents: 1000,
      originalTaxCents: 190,
      lines,
      previous: [],
    });
    expect(prepareLineRefund(remaining, [{ lineIndex: 0, qty: 3 }]).ok).toBe(false);
    const excessAmount = prepareLineRefund(
      { ...remaining, remainingTotalMinor: 10 },
      [{ lineIndex: 0, qty: 2 }],
    );
    expect(excessAmount.ok).toBe(false);
    if (!excessAmount.ok) expect(excessAmount.code).toBe("excess_amount");
    const excessTax = prepareLineRefund(
      { ...remaining, remainingTaxMinor: 1 },
      [{ lineIndex: 0, qty: 2 }],
    );
    expect(excessTax.ok).toBe(false);
    if (!excessTax.ok) expect(excessTax.code).toBe("excess_tax");
  });

  it("rejects item refunds after historical amount-only refunds", () => {
    expect(
      previousHasAmbiguousLineQty([{ amountCents: 400, lines: [] }]),
    ).toBe(true);
    const lines = buildOriginalLineSnapshots({
      grossCents: 1000,
      taxCents: 190,
      lines: [eurLine()],
    });
    const remaining = remainingRefundable({
      originalGrossCents: 1000,
      originalTaxCents: 190,
      lines,
      previous: [{ amountCents: 400, lines: [] }],
    });
    expect(remaining.ambiguousLineQty).toBe(true);
    expect(remaining.remainingTotalMinor).toBe(600);
    expect(remaining.lines[0].remainingQty).toBe(0);
    const prepared = prepareLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.code).toBe("ambiguous_previous_qty");
  });

  it("allocates residual tax on amount-only refunds without inventing quantities", () => {
    expect(allocateAmountOnlyTax(400, 1000, 190)).toBe(76);
    expect(allocateAmountOnlyTax(1000, 1000, 190)).toBe(190);
  });

  it("builds distinct fingerprints for different payloads", () => {
    const a = posLineRefundFingerprint({
      receiptId: "r1",
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 1 }],
    });
    const b = posLineRefundFingerprint({
      receiptId: "r1",
      reasonCode: "customer_request",
      refundPaymentMethod: "cash",
      lines: [{ lineIndex: 0, qty: 2 }],
    });
    expect(a).not.toBe(b);
    expect(
      adminAmountRefundFingerprint({
        receiptId: "r1",
        amountCents: 400,
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
      }),
    ).not.toBe(
      adminAmountRefundFingerprint({
        receiptId: "r1",
        amountCents: 500,
        reasonCode: "customer_request",
        refundPaymentMethod: "cash",
      }),
    );
  });
});
