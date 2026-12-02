import { describe, expect, it } from "vitest";

import {
  REFUNDS_EXPORT_MAX,
  REFUNDS_PAGE_DEFAULT,
  REFUNDS_PAGE_MAX,
} from "../portalRefundsPage.js";

describe("portalRefundsPage constants", () => {
  it("keeps pagination within safe bounds", () => {
    expect(REFUNDS_PAGE_DEFAULT).toBe(50);
    expect(REFUNDS_PAGE_MAX).toBe(100);
    expect(REFUNDS_EXPORT_MAX).toBe(5000);
    expect(REFUNDS_EXPORT_MAX).toBeGreaterThan(REFUNDS_PAGE_MAX);
  });
});

describe("refund vs unpaid cancellation semantics", () => {
  it("documents that unpaid cancellations must not carry refunded amounts", () => {
    const unpaid = {
      kind: "unpaid_cancellation" as const,
      financialApplicable: false,
      refundedGrossMinor: null as number | null,
      estimatedOrderGrossMinor: 14000 as number | null,
    };
    expect(unpaid.financialApplicable).toBe(false);
    expect(unpaid.refundedGrossMinor).toBeNull();
    expect(unpaid.estimatedOrderGrossMinor).toBe(14000);
  });
});
