import { formatMinorUnits } from "../money/formatMinorUnits";
import type { PosPaymentBreakdownRow } from "../dashboard/types";
import type { PortalPosFinancialSummary } from "../portalApi";
import { readPortalPosFinancial } from "./posFinancial";

function moneyOrDash(
  minor: number,
  currency: string,
  locale: string,
  dash: string,
  show: boolean,
): string {
  return show ? formatMinorUnits(minor, currency, locale) : dash;
}

export function derivePosPaymentBreakdown(input: {
  posFinancial: unknown;
  labels: {
    cash: string;
    card: string;
    voucher: string;
    other: string;
    unallocated: string;
    total: string;
  };
  locale: string;
  dash: string;
  show: boolean;
}): PosPaymentBreakdownRow[] {
  const finance = readPortalPosFinancial(input.posFinancial);
  if (!finance) return [];
  const currency = finance.currency;
  const methods: Array<{
    id: PosPaymentBreakdownRow["id"];
    label: string;
    original: number;
    refunded: number;
    adjusted: number;
  }> = [
    {
      id: "cash",
      label: input.labels.cash,
      original: finance.original.payments.cashMinor,
      refunded: finance.refunded.payments.cashMinor,
      adjusted: finance.adjusted.payments.cashMinor,
    },
    {
      id: "card",
      label: input.labels.card,
      original: finance.original.payments.cardMinor,
      refunded: finance.refunded.payments.cardMinor,
      adjusted: finance.adjusted.payments.cardMinor,
    },
    {
      id: "voucher",
      label: input.labels.voucher,
      original: finance.original.payments.voucherMinor,
      refunded: finance.refunded.payments.voucherMinor,
      adjusted: finance.adjusted.payments.voucherMinor,
    },
    {
      id: "other",
      label: input.labels.other,
      original: finance.original.payments.otherMinor,
      refunded: finance.refunded.payments.otherMinor,
      adjusted: finance.adjusted.payments.otherMinor,
    },
  ];
  const unallocated =
    finance.original.payments.unallocatedMinor +
    finance.refunded.payments.unallocatedMinor +
    finance.adjusted.payments.unallocatedMinor;
  if (unallocated !== 0) {
    methods.push({
      id: "unallocated",
      label: input.labels.unallocated,
      original: finance.original.payments.unallocatedMinor,
      refunded: finance.refunded.payments.unallocatedMinor,
      adjusted: finance.adjusted.payments.unallocatedMinor,
    });
  }
  const rows: PosPaymentBreakdownRow[] = methods.map((row) => ({
    id: row.id,
    label: row.label,
    original: moneyOrDash(row.original, currency, input.locale, input.dash, input.show),
    refunded: moneyOrDash(row.refunded, currency, input.locale, input.dash, input.show),
    adjusted: moneyOrDash(row.adjusted, currency, input.locale, input.dash, input.show),
    adjustedMinor: input.show ? row.adjusted : undefined,
    tone: input.show && row.adjusted !== 0 ? ("ok" as const) : ("unknown" as const),
  }));
  rows.push({
    id: "total",
    label: input.labels.total,
    original: moneyOrDash(
      finance.original.grossMinor,
      currency,
      input.locale,
      input.dash,
      input.show,
    ),
    refunded: moneyOrDash(
      finance.refunded.grossMinor,
      currency,
      input.locale,
      input.dash,
      input.show,
    ),
    adjusted: moneyOrDash(
      finance.adjusted.grossMinor,
      currency,
      input.locale,
      input.dash,
      input.show,
    ),
    tone: input.show && finance.adjusted.grossMinor !== 0 ? "ok" : "unknown",
    isTotal: true,
  });
  return rows;
}

export function isAuthoritativePosFinancial(
  value: unknown,
): value is PortalPosFinancialSummary {
  return readPortalPosFinancial(value) != null;
}
