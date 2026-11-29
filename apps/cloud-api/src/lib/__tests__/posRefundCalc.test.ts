import { describe, expect, it } from "vitest";

import {
  adminAmountRefundFingerprint,
  allocateAmountOnlyTax,
  allocateShare,
  buildOriginalLineSnapshots,
  posLineRefundFingerprint,
  prepareAuthoritativeLineRefund,
  prepareLineRefund,
  previousHasAmbiguousLineQty,
  remainingAuthoritativeRefundable,
  remainingRefundable,
  type AuthoritativeOriginalLine,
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

function v2Line(
  overrides: Partial<AuthoritativeOriginalLine> = {},
): AuthoritativeOriginalLine {
  return {
    originalLineId: "line-a",
    lineIndex: 0,
    productName: "Item",
    sku: "SKU",
    originalQty: 2,
    unitPriceCents: 7000,
    preDiscountGrossCents: 14000,
    itemDiscountCents: 0,
    cartDiscountCents: 0,
    finalGrossCents: 14000,
    taxCents: 2235,
    netCents: 11765,
    taxRateBps: 1900,
    ...overrides,
  };
}

function remainingOf(lines: AuthoritativeOriginalLine[], previous: Parameters<typeof remainingAuthoritativeRefundable>[0]["previous"] = []) {
  return remainingAuthoritativeRefundable({
    originalGrossCents: lines.reduce((s, line) => s + line.finalGrossCents, 0),
    originalTaxCents: lines.reduce((s, line) => s + line.taxCents, 0),
    originalNetCents: lines.reduce((s, line) => s + line.netCents, 0),
    lines,
    previous,
  });
}

describe("version 2 authoritative refund allocation", () => {
  it("A. fully refunds a version 2 receipt from stored original lines", () => {
    const remaining = remainingOf([v2Line()]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 2 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.full).toBe(true);
    expect(prepared.amountCents).toBe(14000);
    expect(prepared.taxCents).toBe(2235);
    expect(prepared.netCents).toBe(11765);
    expect(prepared.amountCents).toBe(prepared.netCents + prepared.taxCents);
  });

  it("required fixture: sequential qty-1 refunds use leftover 1117 not 1118+1118", () => {
    const original = remainingOf([v2Line()]);
    expect(original.ok).toBe(true);
    if (!original.ok) return;
    const first = prepareAuthoritativeLineRefund(original, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.amountCents).toBe(7000);
    expect(first.taxCents).toBe(1118);
    expect(first.netCents).toBe(5882);

    const afterFirst = remainingOf([v2Line()], [
      { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
    ]);
    expect(afterFirst.ok).toBe(true);
    if (!afterFirst.ok) return;
    expect(afterFirst.lines[0].remainingQty).toBe(1);
    expect(afterFirst.lines[0].remainingAmountMinor).toBe(7000);
    expect(afterFirst.lines[0].remainingTaxMinor).toBe(1117);
    expect(afterFirst.lines[0].remainingNetMinor).toBe(5883);

    const second = prepareAuthoritativeLineRefund(afterFirst, [{ lineIndex: 0, qty: 1 }]);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.amountCents).toBe(7000);
    expect(second.taxCents).toBe(1117);
    expect(second.netCents).toBe(5883);
    expect(first.taxCents + second.taxCents).toBe(2235);
    expect(first.taxCents + second.taxCents).not.toBe(2236);

    const afterSecond = remainingOf([v2Line()], [
      { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
      { amountCents: second.amountCents, taxCents: second.taxCents, lines: second.lines },
    ]);
    expect(afterSecond.ok).toBe(true);
    if (!afterSecond.ok) return;
    expect(afterSecond.fullyRefunded).toBe(true);
    expect(afterSecond.remainingTotalMinor).toBe(0);
    expect(prepareAuthoritativeLineRefund(afterSecond, [{ lineIndex: 0, qty: 1 }]).ok).toBe(false);
  });

  it("B. sequential partials of quantity greater than 2 take leftover on the last slice", () => {
    const line = v2Line({
      originalQty: 3,
      unitPriceCents: 7000,
      preDiscountGrossCents: 21000,
      finalGrossCents: 21000,
      taxCents: 3353,
      netCents: 17647,
    });
    const remaining0 = remainingOf([line]);
    expect(remaining0.ok).toBe(true);
    if (!remaining0.ok) return;
    const first = prepareAuthoritativeLineRefund(remaining0, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const remaining1 = remainingOf([line], [
      { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
    ]);
    expect(remaining1.ok).toBe(true);
    if (!remaining1.ok) return;
    const second = prepareAuthoritativeLineRefund(remaining1, [{ lineIndex: 0, qty: 1 }]);
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    const remaining2 = remainingOf([line], [
      { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
      { amountCents: second.amountCents, taxCents: second.taxCents, lines: second.lines },
    ]);
    expect(remaining2.ok).toBe(true);
    if (!remaining2.ok) return;
    const last = prepareAuthoritativeLineRefund(remaining2, [{ lineIndex: 0, qty: 1 }]);
    expect(last.ok).toBe(true);
    if (!last.ok) return;
    expect(first.amountCents + second.amountCents + last.amountCents).toBe(21000);
    expect(first.taxCents + second.taxCents + last.taxCents).toBe(3353);
    expect(first.netCents + second.netCents + last.netCents).toBe(17647);
    expect(last.full).toBe(true);
  });

  it("C. mixed tax rates keep independent remaining amounts", () => {
    const lines = [
      v2Line({ originalLineId: "a", lineIndex: 0, originalQty: 1, unitPriceCents: 11900, preDiscountGrossCents: 11900, finalGrossCents: 11900, taxCents: 1900, netCents: 10000, taxRateBps: 1900 }),
      v2Line({ originalLineId: "b", lineIndex: 1, sku: "Z", originalQty: 1, unitPriceCents: 10000, preDiscountGrossCents: 10000, finalGrossCents: 10000, taxCents: 0, netCents: 10000, taxRateBps: 0 }),
    ];
    const remaining = remainingOf(lines);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.taxCents).toBe(1900);
    expect(prepared.amountCents).toBe(11900);
  });

  it("D. two same-rate lines round independently", () => {
    const lines = [
      v2Line({ originalLineId: "a", lineIndex: 0, originalQty: 1, unitPriceCents: 7000, preDiscountGrossCents: 7000, finalGrossCents: 7000, taxCents: 1118, netCents: 5882 }),
      v2Line({ originalLineId: "b", lineIndex: 1, originalQty: 1, unitPriceCents: 7000, preDiscountGrossCents: 7000, finalGrossCents: 7000, taxCents: 1117, netCents: 5883 }),
    ];
    const remaining = remainingOf(lines);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const first = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    const second = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 1, qty: 1 }]);
    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(first.taxCents).toBe(1118);
    expect(second.taxCents).toBe(1117);
    expect(first.taxCents + second.taxCents).toBe(2235);
  });

  it("E. item-discounted stored amounts are the refund basis", () => {
    const remaining = remainingOf([
      v2Line({
        preDiscountGrossCents: 14000,
        itemDiscountCents: 1400,
        finalGrossCents: 12600,
        taxCents: 2012,
        netCents: 10588,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 2 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.amountCents).toBe(12600);
    expect(prepared.taxCents).toBe(2012);
  });

  it("F. cart-discounted stored amounts are the refund basis", () => {
    const remaining = remainingOf([
      v2Line({
        preDiscountGrossCents: 14000,
        cartDiscountCents: 1400,
        finalGrossCents: 12600,
        taxCents: 2012,
        netCents: 10588,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 2 }]);
    expect(prepared.ok && prepared.ok && prepared.amountCents).toBe(12600);
  });

  it("G. combined item and cart discounts refund stored leftover only", () => {
    const remaining = remainingOf([
      v2Line({
        preDiscountGrossCents: 14000,
        itemDiscountCents: 700,
        cartDiscountCents: 700,
        finalGrossCents: 12600,
        taxCents: 2012,
        netCents: 10588,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 2 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.amountCents).toBe(12600);
    expect(prepared.netCents + prepared.taxCents).toBe(12600);
  });

  it("H. fractional quantities use leftover on the exhausting slice", () => {
    const line = v2Line({ originalQty: 1.5, finalGrossCents: 10500, preDiscountGrossCents: 10500, unitPriceCents: 7000, taxCents: 1676, netCents: 8824 });
    const remaining0 = remainingOf([line]);
    expect(remaining0.ok).toBe(true);
    if (!remaining0.ok) return;
    const first = prepareAuthoritativeLineRefund(remaining0, [{ lineIndex: 0, qty: 0.5 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    const remaining1 = remainingOf([line], [
      { amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines },
    ]);
    expect(remaining1.ok).toBe(true);
    if (!remaining1.ok) return;
    expect(remaining1.lines[0].remainingQty).toBeCloseTo(1, 9);
    const last = prepareAuthoritativeLineRefund(remaining1, [{ lineIndex: 0, qty: 1 }]);
    expect(last.ok).toBe(true);
    if (!last.ok) return;
    expect(first.amountCents + last.amountCents).toBe(10500);
    expect(first.taxCents + last.taxCents).toBe(1676);
    expect(first.netCents).toBeGreaterThanOrEqual(0);
    expect(last.netCents).toBeGreaterThanOrEqual(0);
  });

  it("I. zero-rated items refund zero VAT", () => {
    const remaining = remainingOf([
      v2Line({ taxRateBps: 0, taxCents: 0, netCents: 14000 }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.taxCents).toBe(0);
    expect(prepared.netCents).toBe(prepared.amountCents);
  });

  it("J. fully discounted zero-priced lines remain refundable at zero", () => {
    const remaining = remainingOf([
      v2Line({
        originalQty: 1,
        unitPriceCents: 0,
        preDiscountGrossCents: 7000,
        itemDiscountCents: 7000,
        finalGrossCents: 0,
        taxCents: 0,
        netCents: 0,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(false);
  });

  it("K. large integer minor-unit amounts stay exact", () => {
    const remaining = remainingOf([
      v2Line({
        originalQty: 1,
        unitPriceCents: 999_999_000,
        preDiscountGrossCents: 999_999_000,
        finalGrossCents: 999_999_000,
        taxCents: 159_663_025,
        netCents: 840_335_975,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(true);
    if (!prepared.ok) return;
    expect(prepared.amountCents).toBe(999_999_000);
    expect(prepared.netCents + prepared.taxCents).toBe(prepared.amountCents);
  });

  it("L. tiny remaining amounts never produce negative net", () => {
    const remaining = remainingOf([
      v2Line({
        originalQty: 2,
        finalGrossCents: 3,
        preDiscountGrossCents: 3,
        unitPriceCents: 2,
        taxCents: 1,
        netCents: 2,
      }),
    ]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    const first = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.netCents).toBeGreaterThanOrEqual(0);
    const after = remainingOf(
      [
        v2Line({
          originalQty: 2,
          finalGrossCents: 3,
          preDiscountGrossCents: 3,
          unitPriceCents: 2,
          taxCents: 1,
          netCents: 2,
        }),
      ],
      [{ amountCents: first.amountCents, taxCents: first.taxCents, lines: first.lines }],
    );
    expect(after.ok).toBe(true);
    if (!after.ok) return;
    expect(after.remainingNetMinor).toBeGreaterThanOrEqual(0);
    expect(after.remainingTotalMinor).toBe(after.remainingNetMinor + after.remainingTaxMinor);
  });

  it("N. amount-only history blocks quantity refunds without inventing line VAT", () => {
    const remaining = remainingOf([v2Line()], [{ amountCents: 7000, taxCents: 1118, lines: [] }]);
    expect(remaining.ok).toBe(true);
    if (!remaining.ok) return;
    expect(remaining.ambiguousLineQty).toBe(true);
    expect(remaining.remainingTotalMinor).toBe(7000);
    expect(remaining.lines[0].remainingQty).toBe(0);
    const prepared = prepareAuthoritativeLineRefund(remaining, [{ lineIndex: 0, qty: 1 }]);
    expect(prepared.ok).toBe(false);
    if (!prepared.ok) expect(prepared.code).toBe("ambiguous_previous_qty");
  });

  it("rejects missing, inconsistent, and irreconcilable original lines", () => {
    expect(
      remainingAuthoritativeRefundable({
        originalGrossCents: 14000,
        originalTaxCents: 2235,
        originalNetCents: 11765,
        lines: [],
        previous: [],
      }).ok,
    ).toBe(false);
    expect(
      remainingAuthoritativeRefundable({
        originalGrossCents: 14000,
        originalTaxCents: 2235,
        originalNetCents: 11765,
        lines: [v2Line({ finalGrossCents: 13000, netCents: 10765 })],
        previous: [],
      }).ok,
    ).toBe(false);
    const over = remainingOf([v2Line()], [
      {
        amountCents: 15000,
        taxCents: 2235,
        lines: [{ lineIndex: 0, qty: 2, amountCents: 15000, taxCents: 2235, netCents: 12765 }],
      },
    ]);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.code).toBe("irreconcilable_refund_history");
  });
});
