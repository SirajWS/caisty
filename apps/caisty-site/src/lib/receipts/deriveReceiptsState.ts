import { formatMinorUnits } from "../money/formatMinorUnits";
import { pickOperationalPaymentCurrency } from "@caisty/business-currency";
import { formatPortalDate, formatPortalTime } from "../formatLatin";
import { financialCurrencyScope } from "../portal/financialCurrencyScope";
import { derivePosPaymentBreakdown } from "../portal/derivePosPaymentBreakdown";
import { readPortalPosFinancial } from "../portal/posFinancial";
import { getReceiptsCountKpiLabel, mapReceiptsPeriodToApi } from "./receiptsPeriod";
import {
  presentFiscalStatus,
  type FiscalConfigInput,
  type FiscalStatusLabels,
  type WithFiscalConfig,
} from "../fiscal/fiscalStatusPresentation";
import type {
  DeriveReceiptsInput,
  ReceiptEventRow,
  ReceiptPaymentCard,
  ReceiptsDerivedState,
  ReceiptsKpi,
  ReceiptTableRow,
} from "./types";

function formatMoney(minor: number, currency: string, locale: string): string {
  return formatMinorUnits(minor, currency, locale);
}

function formatDate(iso: string | null, locale: string, timezone: string): string {
  return formatPortalDate(iso, locale, timezone);
}

function formatTime(iso: string | null, locale: string, timezone: string): string {
  return formatPortalTime(iso, locale, timezone);
}

function formatPaymentLabel(
  method: string | null | undefined,
  t: DeriveReceiptsInput["t"],
): string {
  if (!method?.trim()) return "—";
  const m = method.trim().toLowerCase();
  if (m === "cash" || m.includes("cash")) return t.receipts.paymentCash;
  if (
    m === "card" ||
    m.includes("card") ||
    m === "credit" ||
    m === "debit"
  ) {
    return t.receipts.paymentCard;
  }
  if (m === "voucher" || m.includes("voucher") || m.includes("gift")) {
    return t.receipts.paymentVoucher;
  }
  return t.receipts.paymentOther;
}

function formatStatusLabel(status: string, t: DeriveReceiptsInput["t"]): string {
  switch (status) {
    case "active":
      return t.receipts.statusActive;
    case "refunded":
      return t.receipts.statusRefunded;
    case "partial_refund":
      return t.receipts.statusPartialRefund;
    case "voided":
      return t.receipts.statusVoided;
    default:
      return status;
  }
}

// FISCAL.STATUS.1: the stored status is presented through the organization's fiscal
// configuration (no raw "pending" where no fiscal integration exists).
function formatFiscalStatus(
  status: string,
  dash: string,
  config: FiscalConfigInput | null | undefined,
  labels: FiscalStatusLabels,
): string {
  if (!status.trim() && !config) return dash;
  return presentFiscalStatus({ config, storedStatus: status, labels }).label;
}

function formatPrintStatus(
  status: string | null | undefined,
  t: DeriveReceiptsInput["t"],
): string {
  switch (status) {
    case "created":
      return t.receipts.printStatusCreated;
    case "print_requested":
    case "printed":
      return t.receipts.printStatusPrintRequested;
    case "reprint_requested":
    case "reprinted":
      return t.receipts.printStatusReprintRequested;
    default:
      return t.receipts.printStatusUnknown;
  }
}

function formatEventLabel(
  eventType: string,
  t: DeriveReceiptsInput["t"],
): string {
  switch (eventType) {
    case "created":
      return t.receipts.eventCreated;
    case "printed":
    case "print_requested":
      return t.receipts.eventPrinted;
    case "reprinted":
    case "reprint_requested":
      return t.receipts.eventReprinted;
    case "refund":
      return t.receipts.eventRefunded;
    case "partial_refund":
      return t.receipts.eventPartialRefund;
    case "payment_changed":
      return t.receipts.eventPaymentChanged;
    case "voided":
      return t.receipts.eventVoided;
    default:
      return eventType;
  }
}

function waitingKpi(id: string, label: string, hint: string, dash: string): ReceiptsKpi {
  return { id, label, value: dash, hint };
}

function receiptsCountLabel(input: DeriveReceiptsInput): string {
  const applied = input.data.applied;
  const mapped = mapReceiptsPeriodToApi(applied);
  return getReceiptsCountKpiLabel(
    mapped.period,
    input.t.receipts,
    input.t.reports,
    mapped.from && mapped.to ? { from: mapped.from, to: mapped.to } : undefined,
    input.locale,
  );
}

function deriveSummary(input: DeriveReceiptsInput): ReceiptsKpi[] {
  const r = input.t.receipts;
  const dash = input.t.labels.dash;
  const page = input.data.page;
  const countLabel = receiptsCountLabel(input);

  if (!page) {
    const hint = r.waitingPosSyncShort;
    return [
      waitingKpi("receipts_today", countLabel, hint, dash),
      waitingKpi("active", r.kpiActiveReceipts, hint, dash),
      waitingKpi("printed", r.kpiPrinted, hint, dash),
      waitingKpi("reprinted", r.kpiReprinted, hint, dash),
    ];
  }

  const { summary } = page;
  return [
    {
      id: "receipts_today",
      label: countLabel,
      value: String(page.pagination.total),
      hint: r.kpiMatchedReceiptsHint,
    },
    {
      id: "active",
      label: r.kpiActiveReceipts,
      value: String(summary.activeCount),
    },
    {
      id: "printed",
      label: r.kpiPrinted,
      value: String(summary.printedCount),
    },
    {
      id: "reprinted",
      label: r.kpiReprinted,
      value: String(summary.reprintedCount),
    },
  ];
}

function derivePayments(input: DeriveReceiptsInput): ReceiptPaymentCard[] {
  const r = input.t.receipts;
  const dash = input.t.labels.dash;
  const page = input.data.page;

  if (!page || page.summary.receiptsCount === 0) {
    return [
      { id: "cash", label: r.paymentCash, value: dash, tone: "unknown" },
      { id: "card", label: r.paymentCard, value: dash, tone: "unknown" },
      { id: "voucher", label: r.paymentVoucher, value: dash, tone: "unknown" },
      { id: "other", label: r.paymentOther, value: dash, tone: "unknown" },
    ];
  }

  const { paymentSummary } = page.summary;
  const scope = financialCurrencyScope(page.summary);
  if (!scope.showMoney) {
    return [
      { id: "cash", label: r.paymentCash, value: dash, tone: "unknown" },
      { id: "card", label: r.paymentCard, value: dash, tone: "unknown" },
      { id: "voucher", label: r.paymentVoucher, value: dash, tone: "unknown" },
      { id: "other", label: r.paymentOther, value: dash, tone: "unknown" },
    ];
  }
  const currency = pickOperationalPaymentCurrency({
    recordedCurrency: paymentSummary.currency,
    fallbackCurrency: page.receipts[0]?.currency,
    hasRecordedAmounts:
      paymentSummary.cashCents > 0 ||
      paymentSummary.cardCents > 0 ||
      paymentSummary.voucherCents > 0 ||
      paymentSummary.otherCents > 0,
  });

  const card = (
    id: ReceiptPaymentCard["id"],
    label: string,
    cents: number,
  ): ReceiptPaymentCard => ({
    id,
    label,
    value: formatMoney(cents, currency, input.locale),
    tone: cents > 0 ? "ok" : "unknown",
  });

  return [
    card("cash", r.paymentCash, paymentSummary.cashCents),
    card("card", r.paymentCard, paymentSummary.cardCents),
    card("voucher", r.paymentVoucher, paymentSummary.voucherCents),
    card("other", r.paymentOther, paymentSummary.otherCents),
  ];
}

function mapReceiptRow(
  receipt: NonNullable<DeriveReceiptsInput["data"]["page"]>["receipts"][number],
  input: WithFiscalConfig<DeriveReceiptsInput>,
): ReceiptTableRow {
  const dash = input.t.labels.dash;
  const timezone = input.data.page?.timezone ?? "Europe/Berlin";

  const printStatus = receipt.printStatus ?? (receipt.lastEventType || "unknown");
  const unknownPrint =
    printStatus === "unknown" ||
    (!receipt.printStatus && !receipt.lastEventType);

  return {
    id: receipt.id,
    receiptNumber:
      receipt.receiptNumber?.trim() || receipt.localReceiptId || dash,
    date: formatDate(receipt.issuedAt, input.locale, timezone),
    time: formatTime(receipt.issuedAt, input.locale, timezone),
    cashier: receipt.cashier?.trim() || input.t.receipts.cashierNotRecorded,
    payment: formatPaymentLabel(receipt.paymentMethod, input.t),
    amount: formatMoney(receipt.amountCents, receipt.currency, input.locale),
    refundedAmount: formatMoney(
      receipt.refundedAmountCents ?? 0,
      receipt.currency,
      input.locale,
    ),
    remainingAmount: formatMoney(
      typeof receipt.remainingAmountCents === "number"
        ? receipt.remainingAmountCents
        : receipt.amountCents - (receipt.refundedAmountCents ?? 0),
      receipt.currency,
      input.locale,
    ),
    refundedAmountCents: receipt.refundedAmountCents ?? 0,
    remainingAmountCents:
      typeof receipt.remainingAmountCents === "number"
        ? receipt.remainingAmountCents
        : receipt.amountCents - (receipt.refundedAmountCents ?? 0),
    status: formatStatusLabel(receipt.status, input.t),
    statusRaw: receipt.status,
    fiscal: formatFiscalStatus(
      receipt.fiscalStatus,
      dash,
      input.fiscalConfig,
      input.t.fiscalStatus,
    ),
    printCount: unknownPrint ? input.t.receipts.printStatusUnknown : String(receipt.printCount),
    reprintCount: unknownPrint
      ? input.t.receipts.printStatusUnknown
      : String(receipt.reprintCount),
    lastEvent: formatPrintStatus(printStatus, input.t),
    source: receipt,
  };
}

function mapEventRows(input: DeriveReceiptsInput): ReceiptEventRow[] {
  const dash = input.t.labels.dash;
  const detail = input.data.detail;
  const timezone = input.data.page?.timezone ?? "Europe/Berlin";

  if (!detail) return [];

  if (detail.timeline?.length) {
    return detail.timeline.map((entry) => ({
      id: entry.id,
      time: formatTime(entry.occurredAt, input.locale, timezone),
      label: formatEventLabel(entry.kind, input.t),
      actor: entry.actor?.trim() || dash,
      summary: entry.summary?.trim() || dash,
      kind:
        entry.kind === "created" ||
        entry.kind === "printed" ||
        entry.kind === "reprinted" ||
        entry.kind === "refund" ||
        entry.kind === "partial_refund" ||
        entry.kind === "payment_changed" ||
        entry.kind === "voided"
          ? entry.kind
          : "other",
    }));
  }

  return detail.events.map((event) => ({
    id: event.id,
    time: formatTime(event.occurredAt, input.locale, timezone),
    label: formatEventLabel(event.eventType, input.t),
    actor: event.actor?.trim() || dash,
    summary: dash,
    kind:
      event.eventType === "created"
        ? "created"
        : event.eventType === "printed"
          ? "printed"
          : event.eventType === "reprinted"
            ? "reprinted"
            : event.eventType === "refund"
              ? "refund"
              : event.eventType === "partial_refund"
                ? "partial_refund"
                : event.eventType === "payment_changed"
                  ? "payment_changed"
                  : event.eventType === "voided"
                    ? "voided"
                    : "other",
  }));
}

function derivePrintStats(input: DeriveReceiptsInput) {
  const r = input.t.receipts;
  const dash = input.t.labels.dash;
  const detail = input.data.detail;
  const timezone = input.data.page?.timezone ?? "Europe/Berlin";

  if (!detail) {
    return {
      originalPrint: dash,
      reprintCount: dash,
      lastPrintTime: dash,
      reprintActor: dash,
    };
  }

  const { printStats } = detail;
  const status =
    printStats.status ??
    (printStats.hasOriginalPrint
      ? printStats.reprintCount > 0
        ? "reprint_requested"
        : "print_requested"
      : "unknown");
  const unknown = status === "unknown";

  return {
    originalPrint: formatPrintStatus(status, input.t),
    reprintCount: unknown
      ? r.printStatusUnknown
      : String(printStats.reprintRequestCount ?? printStats.reprintCount),
    lastPrintTime: printStats.lastPrintAt
      ? `${formatDate(printStats.lastPrintAt, input.locale, timezone)} ${formatTime(printStats.lastPrintAt, input.locale, timezone)}`
      : dash,
    reprintActor:
      printStats.reprintActor?.trim() ||
      detail.receipt.reprintActor?.trim() ||
      (unknown ? r.cashierNotRecorded : dash),
  };
}

export function deriveReceiptsState(
  input: WithFiscalConfig<DeriveReceiptsInput>,
): ReceiptsDerivedState {
  const page = input.data.page;
  const receipts =
    page?.receipts.map((receipt) => mapReceiptRow(receipt, input)) ?? [];
  const finance = readPortalPosFinancial(
    page?.summary.posFinancial ?? page?.posFinancial,
  );
  const l = input.t.dashboard.live;
  const r = input.t.receipts;
  const o = input.t.orders;
  const dash = input.t.labels.dash;
  const scope = financialCurrencyScope(page?.summary);
  const posFinancialAvailable = Boolean(finance);
  const financialUnavailableNotice =
    page && !posFinancialAvailable ? l.posFinancialUnavailable : undefined;
  const showMoney = Boolean(finance && scope.showMoney);

  const financeRevenue =
    !finance || !showMoney
      ? [
          { id: "original", label: l.financeOriginal, value: dash },
          { id: "refunded", label: l.financeRefunded, value: dash },
          { id: "adjusted", label: l.financeAdjusted, value: dash },
        ]
      : [
          {
            id: "original",
            label: l.financeOriginal,
            value: formatMoney(
              finance.original.grossMinor,
              finance.currency,
              input.locale,
            ),
          },
          {
            id: "refunded",
            label: l.financeRefunded,
            value: formatMoney(
              finance.refunded.grossMinor,
              finance.currency,
              input.locale,
            ),
          },
          {
            id: "adjusted",
            label: l.financeAdjusted,
            value: formatMoney(
              finance.adjusted.grossMinor,
              finance.currency,
              input.locale,
            ),
          },
        ];

  const financeActivity = !finance
    ? [
        { id: "sales", label: l.financeOriginalSales, value: dash },
        { id: "full", label: l.financeFullRefunds, value: dash },
        { id: "partial", label: l.financePartialRefunds, value: dash },
        { id: "events", label: l.financeRefundEvents, value: dash },
        { id: "affected", label: l.financeAffectedReceipts, value: dash },
      ]
    : [
        {
          id: "sales",
          label: l.financeOriginalSales,
          value: String(finance.original.receiptCount),
        },
        {
          id: "full",
          label: l.financeFullRefunds,
          value: String(finance.counts.fullyRefundedReceiptCount),
        },
        {
          id: "partial",
          label: l.financePartialRefunds,
          value: String(finance.counts.partiallyRefundedReceiptCount),
        },
        {
          id: "events",
          label: l.financeRefundEvents,
          value: String(finance.counts.confirmedRefundEventCount),
        },
        {
          id: "affected",
          label: l.financeAffectedReceipts,
          value: String(finance.counts.distinctRefundedReceiptCount),
        },
      ];

  const financeNotes = finance
    ? [
        r.financePeriodHint,
        l.financeSalePeriodNote,
        l.financeEventPeriodNote,
        l.financeTimezoneNote.split("{{timezone}}").join(finance.timezone),
      ]
    : [];

  return {
    summary: deriveSummary(input),
    payments: derivePayments(input),
    financeRevenue,
    financeActivity,
    financeNotes,
    paymentBreakdown: derivePosPaymentBreakdown({
      posFinancial: finance,
      labels: {
        cash: r.paymentCash,
        card: r.paymentCard,
        voucher: r.paymentVoucher,
        other: r.paymentOther,
        unallocated: l.financeUnallocated,
        total: o.paymentTotal,
      },
      locale: input.locale,
      dash,
      show: showMoney,
    }),
    paymentFootnotes: finance
      ? [l.financeCashNotVerified, l.financePayoutNotVerified]
      : [],
    posFinancialAvailable,
    financialUnavailableNotice,
    receipts,
    events: mapEventRows(input),
    printStats: derivePrintStats(input),
    detailReceipt: input.data.detail?.receipt ?? null,
    refundSummary: input.data.detail?.refundSummary ?? null,
    hasPaymentChange: input.data.detail?.hasPaymentChange ?? false,
    hasReceipts: (page?.pagination.total ?? 0) > 0,
  };
}
