import { describe, expect, it } from "vitest";

import { aggregateRefundReporting } from "../refundReporting.js";

describe("refund reporting contract", () => {
  it("keeps original gross unchanged and deducts a confirmed refund once", () => {
    const result = aggregateRefundReporting({
      sales: [
        {
          soldAt: "2026-11-26T10:00:00.000Z",
          grossCents: 254000,
          taxCents: 48260,
          netCents: 205740,
          paymentMethod: "cash",
          paid: true,
        },
      ],
      corrections: [
        {
          occurredAt: "2026-11-27T10:00:00.000Z",
          amountCents: 127000,
          taxCents: 24130,
          netCents: 102870,
          refundPaymentMethod: "cash",
          financialStatus: "confirmed",
        },
      ],
    });
    expect(result.originalGrossCents).toBe(254000);
    expect(result.confirmedRefundCents).toBe(127000);
    expect(result.adjustedGrossCents).toBe(127000);
    expect(result.adjustedTaxCents).toBe(24130);
    expect(result.adjustedNetCents).toBe(102870);
    expect(result.adjustedGrossCents - result.adjustedTaxCents).toBe(result.adjustedNetCents);
  });

  it("does not let unpaid cancellations reduce paid revenue", () => {
    const result = aggregateRefundReporting({
      sales: [
        {
          soldAt: "2026-11-27T10:00:00.000Z",
          grossCents: 1000,
          taxCents: 190,
          netCents: 810,
          paymentMethod: "card",
          paid: true,
        },
      ],
      corrections: [],
      unpaidCancellations: 4,
    });
    expect(result.originalGrossCents).toBe(1000);
    expect(result.confirmedRefundCents).toBe(0);
    expect(result.unpaidCancellationCount).toBe(4);
  });

  it("attributes a refund on a later date to the correction period", () => {
    const yesterday = aggregateRefundReporting({
      sales: [
        {
          soldAt: "2026-11-26T10:00:00.000Z",
          grossCents: 1000,
          taxCents: 190,
          netCents: 810,
          paymentMethod: "cash",
          paid: true,
        },
      ],
      corrections: [
        {
          occurredAt: "2026-11-27T10:00:00.000Z",
          amountCents: 1000,
          taxCents: 190,
          netCents: 810,
          refundPaymentMethod: "cash",
          financialStatus: "confirmed",
        },
      ],
      periodStart: "2026-11-26T00:00:00.000Z",
      periodEnd: "2026-11-26T23:59:59.999Z",
    });
    const today = aggregateRefundReporting({
      sales: [
        {
          soldAt: "2026-11-26T10:00:00.000Z",
          grossCents: 1000,
          taxCents: 190,
          netCents: 810,
          paymentMethod: "cash",
          paid: true,
        },
      ],
      corrections: [
        {
          occurredAt: "2026-11-27T10:00:00.000Z",
          amountCents: 1000,
          taxCents: 190,
          netCents: 810,
          refundPaymentMethod: "cash",
          financialStatus: "confirmed",
        },
      ],
      periodStart: "2026-11-27T00:00:00.000Z",
      periodEnd: "2026-11-27T23:59:59.999Z",
    });
    expect(yesterday.originalGrossCents).toBe(1000);
    expect(yesterday.confirmedRefundCents).toBe(0);
    expect(today.originalGrossCents).toBe(0);
    expect(today.confirmedRefundCents).toBe(1000);
  });

  it("allows a negative adjusted period total when refunds belong to earlier sales", () => {
    const result = aggregateRefundReporting({
      sales: [],
      corrections: [
        {
          occurredAt: "2026-11-27T10:00:00.000Z",
          amountCents: 500,
          taxCents: 95,
          netCents: 405,
          refundPaymentMethod: "cash",
          financialStatus: "confirmed",
        },
      ],
      periodStart: "2026-11-27T00:00:00.000Z",
      periodEnd: "2026-11-27T23:59:59.999Z",
    });
    expect(result.originalGrossCents).toBe(0);
    expect(result.confirmedRefundCents).toBe(500);
    expect(result.adjustedGrossCents).toBe(-500);
  });

  it("counts a confirmed event exactly once even if listed with status", () => {
    const result = aggregateRefundReporting({
      sales: [
        {
          soldAt: "2026-11-27T10:00:00.000Z",
          grossCents: 1000,
          taxCents: 190,
          netCents: 810,
          paid: true,
        },
      ],
      corrections: [
        {
          occurredAt: "2026-11-27T11:00:00.000Z",
          amountCents: 1000,
          taxCents: 190,
          netCents: 810,
          financialStatus: "confirmed",
        },
      ],
    });
    expect(result.confirmedRefundCents).toBe(1000);
    expect(result.adjustedGrossCents).toBe(0);
  });
});
