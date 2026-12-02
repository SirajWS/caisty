import type {
  PortalCustomer,
  PortalRefundsEventRow,
  PortalRefundsResponse,
} from "../portalApi";
import type { AppliedReportsPeriod } from "../reports/reportsPeriod";

export type RefundsEventTab = "all" | "refund" | "unpaid_cancellation";
export type RefundsClassificationFilter = "all" | "partial" | "full";
export type RefundsPaymentFilter = "all" | "cash" | "card" | "voucher" | "other";

export type RefundsQueryState = {
  period: AppliedReportsPeriod;
  eventType: RefundsEventTab;
  refundType: RefundsClassificationFilter;
  paymentMethod: RefundsPaymentFilter;
  originDeviceId: string;
  search: string;
  page: number;
};

export type RefundsData = {
  loading: boolean;
  error: boolean;
  refreshing: boolean;
  applied: AppliedReportsPeriod;
  page: PortalRefundsResponse | null;
  selectedEvent: PortalRefundsEventRow | null;
};

export type RefundsTableRow = {
  id: string;
  event: PortalRefundsEventRow;
  whenLabel: string;
  typeLabel: string;
  receiptLabel: string;
  correctionLabel: string;
  reasonLabel: string;
  originalLabel: string;
  refundedLabel: string;
  netLabel: string;
  vatLabel: string;
  cumulativeLabel: string;
  remainingLabel: string;
  estimatedLabel: string;
  paymentLabel: string;
  originDeviceLabel: string;
  execDeviceLabel: string;
  actorLabel: string;
  statusLabel: string;
};

export type DerivedRefundsState = {
  hasEvents: boolean;
  rows: RefundsTableRow[];
  timezone: string;
  periodLabel: string;
  summaryCards: Array<{ id: string; label: string; value: string; hint?: string }>;
  paymentRows: Array<{ id: string; label: string; value: string }>;
  devices: Array<{ id: string; name: string }>;
  customer: PortalCustomer | null;
};
