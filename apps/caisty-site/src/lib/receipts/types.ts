import type {
  PortalCustomer,
  PortalReceiptDetailResponse,
  PortalReceiptRefundSummary,
  PortalReceiptsResponse,
} from "../portalApi";
import type { PosPaymentBreakdownRow } from "../dashboard/types";

import type { PortalTranslations } from "../translations/portal";

import type { AppliedReceiptsPeriod } from "./receiptsPeriod";

export type ReceiptsData = {
  customer: PortalCustomer;
  page: PortalReceiptsResponse | null;
  detail: PortalReceiptDetailResponse | null;
  detailReceiptId: string | null;
  detailLoading: boolean;
  loading: boolean;
  error: boolean;
  incompatibleApi: boolean;
  applied: AppliedReceiptsPeriod;
  lastSyncedAt: Date | null;
};

export type ReceiptsKpi = {
  id: string;
  label: string;
  value: string;
  hint?: string;
};

export type ReceiptPaymentCard = {
  id: "cash" | "card" | "voucher" | "other";
  label: string;
  value: string;
  tone: "ok" | "unknown";
};

export type ReceiptTableRow = {
  id: string;
  receiptNumber: string;
  date: string;
  time: string;
  cashier: string;
  payment: string;
  amount: string;
  refundedAmount: string;
  remainingAmount: string;
  refundedAmountCents: number;
  remainingAmountCents: number;
  status: string;
  statusRaw: string;
  fiscal: string;
  printCount: string;
  reprintCount: string;
  lastEvent: string;
  source: PortalReceiptsResponse["receipts"][number];
};

export type ReceiptEventRow = {
  id: string;
  time: string;
  label: string;
  actor: string;
  summary: string;
  kind:
    | "created"
    | "printed"
    | "reprinted"
    | "refund"
    | "partial_refund"
    | "payment_changed"
    | "voided"
    | "other";
};

export type ReceiptsFinanceRow = {
  id: string;
  label: string;
  value: string;
};

export type ReceiptsDerivedState = {
  summary: ReceiptsKpi[];
  payments: ReceiptPaymentCard[];
  financeRevenue: ReceiptsFinanceRow[];
  financeActivity: ReceiptsFinanceRow[];
  financeNotes: string[];
  paymentBreakdown: PosPaymentBreakdownRow[];
  paymentFootnotes: string[];
  posFinancialAvailable: boolean;
  financialUnavailableNotice?: string;
  receipts: ReceiptTableRow[];
  events: ReceiptEventRow[];
  printStats: {
    originalPrint: string;
    reprintCount: string;
    lastPrintTime: string;
    reprintActor: string;
  };
  detailReceipt: PortalReceiptDetailResponse["receipt"] | null;
  refundSummary: PortalReceiptRefundSummary | null;
  hasPaymentChange: boolean;
  hasReceipts: boolean;
};

export type DeriveReceiptsInput = {
  data: ReceiptsData;
  t: PortalTranslations;
  locale: string;
};
