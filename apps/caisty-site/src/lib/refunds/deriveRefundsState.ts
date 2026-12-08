import type { PortalTranslations } from "../translations/portal";
import {
  formatDocumentDateTime,
  formatDocumentMoney,
} from "../documents/formatters";
import { appliedPeriodLabel } from "../reports/reportsPeriod";
import { refundActorLabel } from "./refundActorLabel";
import type { DerivedRefundsState, RefundsData, RefundsTableRow } from "./types";

function money(
  minor: number | null | undefined,
  currency: string,
  locale: string,
  dash: string,
): string {
  if (minor == null || !Number.isFinite(minor)) return dash;
  return formatDocumentMoney(minor, currency, locale);
}

export function deriveRefundsState(input: {
  data: RefundsData;
  t: PortalTranslations;
  locale: string;
}): DerivedRefundsState {
  const { data, t, locale } = input;
  const r = t.refunds;
  const page = data.page;
  const dash = r.dash;
  const na = r.na;
  // CURRENCY.INTL.1 — no TND default; each event carries its recorded currency.
  const currency = page?.summary.currency || "";
  const timezone = page?.timezone || "Europe/Berlin";

  const typeLabel = (eventType: string) => {
    if (eventType === "partial_refund") return r.typePartial;
    if (eventType === "full_refund") return r.typeFull;
    if (eventType === "unpaid_cancellation") return r.typeUnpaid;
    return eventType;
  };

  const rows: RefundsTableRow[] = (page?.events || []).map((event) => {
    const when = new Date(event.occurredAt);
    const whenLabel = Number.isNaN(when.getTime())
      ? dash
      : formatDocumentDateTime(when, locale, timezone);
    return {
      id: event.eventId,
      event,
      whenLabel,
      typeLabel: typeLabel(event.eventType),
      receiptLabel:
        event.receiptNumber || event.localOrderId || dash,
      correctionLabel: event.correctionDisplayReference || na,
      reasonLabel: event.reason?.trim() || dash,
      originalLabel: event.financialApplicable
        ? money(event.originalGrossMinor, event.currency || currency, locale, dash)
        : na,
      refundedLabel: event.financialApplicable
        ? money(event.refundedGrossMinor, event.currency || currency, locale, dash)
        : na,
      netLabel: event.financialApplicable
        ? money(event.refundedNetMinor, event.currency || currency, locale, dash)
        : na,
      vatLabel: event.financialApplicable
        ? money(event.refundedVatMinor, event.currency || currency, locale, dash)
        : na,
      cumulativeLabel: event.financialApplicable
        ? money(
            event.cumulativeRefundedGrossMinor,
            event.currency || currency,
            locale,
            dash,
          )
        : na,
      remainingLabel: event.financialApplicable
        ? money(event.remainingGrossMinor, event.currency || currency, locale, dash)
        : na,
      estimatedLabel:
        event.kind === "unpaid_cancellation"
          ? money(
              event.estimatedOrderGrossMinor,
              event.currency || currency,
              locale,
              dash,
            )
          : na,
      paymentLabel: event.paymentMethod || (event.financialApplicable ? dash : na),
      originDeviceLabel: event.originDeviceName || dash,
      execDeviceLabel: event.executionDeviceName || dash,
      actorLabel: refundActorLabel(event, r.ownerAuthorization) || dash,
      statusLabel: typeLabel(event.eventType),
    };
  });

  const summary = page?.summary;
  const summaryCards = summary
    ? [
        {
          id: "gross",
          label: r.summaryRefundedGross,
          value: money(summary.confirmedRefundedGrossMinor, currency, locale, dash),
        },
        {
          id: "net",
          label: r.summaryRefundedNet,
          value: money(summary.confirmedRefundedNetMinor, currency, locale, dash),
        },
        {
          id: "vat",
          label: r.summaryRefundedVat,
          value: money(summary.confirmedRefundedVatMinor, currency, locale, dash),
        },
        {
          id: "events",
          label: r.summaryRefundEvents,
          value: String(summary.confirmedRefundEventCount),
        },
        {
          id: "affected",
          label: r.summaryAffectedReceipts,
          value: String(summary.distinctAffectedReceipts),
        },
        {
          id: "full",
          label: r.summaryFullyRefunded,
          value: String(summary.fullyRefundedReceipts),
          hint: r.countSemantics,
        },
        {
          id: "partial",
          label: r.summaryPartiallyRefunded,
          value: String(summary.partiallyRefundedReceipts),
        },
        {
          id: "unpaid",
          label: r.summaryUnpaidCancels,
          value: String(summary.unpaidCancellationCount),
          hint: r.unpaidNote,
        },
      ]
    : [];

  const paymentRows = summary
    ? [
        {
          id: "cash",
          label: t.receipts.paymentCash,
          value: money(summary.payments.cashMinor, currency, locale, dash),
        },
        {
          id: "card",
          label: t.receipts.paymentCard,
          value: money(summary.payments.cardMinor, currency, locale, dash),
        },
        {
          id: "voucher",
          label: t.receipts.paymentVoucher,
          value: money(summary.payments.voucherMinor, currency, locale, dash),
        },
        {
          id: "other",
          label: t.receipts.paymentOther,
          value: money(summary.payments.otherMinor, currency, locale, dash),
        },
        {
          id: "unallocated",
          label: t.dashboard.live.financeUnallocated,
          value: money(summary.payments.unallocatedMinor, currency, locale, dash),
        },
        {
          id: "total",
          label: t.pdfDocuments.paymentTotal,
          value: money(summary.payments.totalMinor, currency, locale, dash),
        },
      ]
    : [];

  return {
    hasEvents: rows.length > 0,
    rows,
    timezone,
    periodLabel: appliedPeriodLabel(data.applied, t.reports, locale),
    summaryCards,
    paymentRows,
    devices: (page?.filterOptions.devices || []).map((d) => ({
      id: d.id,
      name: d.name,
    })),
    customer: null,
  };
}
