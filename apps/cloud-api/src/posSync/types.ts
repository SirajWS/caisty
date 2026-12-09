export type PosSyncEventType =
  | "order"
  | "receipt"
  | "payment"
  | "receipt_event"
  | "shift"
  | "channel"
  | "payment_method_correction";

export type PosSyncBatchMeta = {
  batchId: string;
  sequence?: number;
  sentAt?: string;
};

export type PosSyncOrderLinePayload = {
  lineIndex: number;
  productName?: string;
  sku?: string;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  taxRateBps?: number;
};

export type PosSyncOrderPayload = {
  localOrderId: string;
  status?: string;
  totalCents: number;
  currency?: string;
  soldAt: string;
  lines?: PosSyncOrderLinePayload[];
  platform?: string;
  providerOrderId?: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail?: string;
  deliveryAddress?: string;
  customerNote?: string;
  paymentStatus?: string;
  /** EMP.1e — proof that an authorized employee session cancelled the order. */
  cancellation?: {
    sessionId: string;
    cancelledAt: string;
    proof: string;
  };
};

export type PosSyncReceiptOriginalLinePayload = {
  lineIndex: number;
  originalLineId?: string;
  sku?: string;
  /**
   * REPORTS.PRODUCT.IDENTITY.1 — Cloud catalog product id recorded by the POS
   * (lower-case UUID after validation). Optional: older POS versions omit it.
   * Stored only when it is a catalog product of the same organization.
   */
  catalogProductId?: string | null;
  productName?: string;
  quantity: number;
  unitPriceCents: number;
  preDiscountGrossCents: number;
  itemDiscountCents: number;
  cartDiscountCents: number;
  finalGrossCents: number;
  taxCents: number;
  netCents: number;
  taxRateBps: number;
};

export type PosSyncReceiptPayload = {
  localReceiptId: string;
  localOrderId?: string;
  receiptNumber?: string;
  netCents: number;
  taxCents?: number;
  grossCents: number;
  currency?: string;
  soldAt: string;
  fiscalStatus?: "pending" | "signed" | "failed";
  /** Explicit 1 or 2. Omitted means unknown; never defaulted. */
  financialCalculationVersion?: 1 | 2;
  originalLines?: PosSyncReceiptOriginalLinePayload[];
  /**
   * EMP.SALES.1 — attestation by the employee session signed in at checkout.
   * Never a token or PIN; Cloud derives the employee from its session row.
   */
  soldBy?: {
    sessionId: string;
    displayName: string;
    proof: string;
    /** Cloud-issued proof of the session's display name. */
    nameProof?: string;
  };
  /**
   * RECEIPT.PRESENTATION.CLOUD.1 — validated presentation frozen at checkout
   * (company, footer, image references, station, queue). Never financial.
   */
  presentation?: import("../lib/receiptPresentationSchema.js").ReceiptPresentationV1;
  presentationSha256?: string;
  /** Set when the POS sent a presentation that failed validation (dropped). */
  presentationRejected?: string;
};

export type PosSyncPaymentPayload = {
  localPaymentId: string;
  localOrderId?: string;
  localReceiptId?: string;
  method: string;
  amountCents: number;
  currency?: string;
  paidAt: string;
};

/**
 * PROVIDER.PAYMENT.METHOD.SYNC.1 — audited cash/card correction of an already
 * recorded manual provider-order settlement. Never changes amount, currency,
 * paid_at or identity of the payment; only its method, with an audit record.
 * The correction id is the sync event id.
 */
export type PosSyncPaymentMethodCorrectionPayload = {
  localPaymentId: string;
  localOrderId: string;
  previousMethod: "cash" | "card";
  newMethod: "cash" | "card";
  amountCents: number;
  currency?: string;
  correctedAt: string;
  reasonCode: string;
  /** Optional employee-session attestation (verified by Cloud). */
  correctedBy?: { sessionId: string; proof: string };
};

export type PosSyncReceiptEventPayload = {
  eventId: string;
  eventType: "created" | "printed" | "reprinted";
  localReceiptId: string;
  occurredAt: string;
  schemaVersion: number;
  actor?: string;
  payload?: Record<string, unknown>;
  receiptNumber?: string;
};

export type PosSyncShiftPayload = {
  localShiftId: string;
  status: "open" | "closed";
  cashier?: string;
  businessDate: string;
  startedAt: string;
  endedAt?: string | null;
  openingFloatMinor: number;
  closingFloatMinor?: number | null;
  previousClosingFloatMinor?: number | null;
  currency?: string;
  schemaVersion: number;
};

export type PosSyncChannelPayload = {
  op: "upsert" | "delete";
  channelId: string;
  clientUpdatedAt: string;
  name?: string;
  slug?: string;
  enabled?: boolean;
  status?: string;
  provider?: string;
  mode?: string | null;
  storeId?: string | null;
  providerStoreId?: string;
  statusMapping?: Record<string, unknown>;
  statusMap?: Record<string, unknown>;
  notes?: string | null;
  logoDataUrl?: string | null;
  publicSettings?: Record<string, unknown>;
  createdAt?: string;
};

export type PosSyncEventIngestError = {
  code: string;
  error: string;
};

export type PosSyncEvent = {
  eventId: string;
  type: PosSyncEventType;
  payload:
    | PosSyncOrderPayload
    | PosSyncReceiptPayload
    | PosSyncPaymentPayload
    | PosSyncReceiptEventPayload
    | PosSyncShiftPayload
    | PosSyncChannelPayload
    | PosSyncPaymentMethodCorrectionPayload
    | Record<string, unknown>;
  ingestError?: PosSyncEventIngestError;
};

export type PosSyncBatchRequest = {
  deviceId: string;
  licenseKey: string;
  batch: PosSyncBatchMeta;
  events: PosSyncEvent[];
  telemetry?: {
    appVersion?: string;
    offlineQueueCount?: number;
  };
};

export type PosSyncFailedEvent = {
  eventId: string;
  error: string;
  code: string;
};

/** Authoritative Cloud receipt identity for a POS receipt sync event. */
export type PosSyncReceiptIdentityAck = {
  eventId: string;
  localReceiptId: string;
  cloudReceiptId: string;
};

export type PosSyncBatchResponse = {
  ok: true;
  batchId: string;
  posBatchId: string;
  status: "completed" | "duplicate_batch";
  accepted: string[];
  duplicate: string[];
  failed: PosSyncFailedEvent[];
  counts: {
    accepted: number;
    duplicate: number;
    failed: number;
  };
  /** Optional for older POS clients; present when receipt events were ingested. */
  receiptIdentities: PosSyncReceiptIdentityAck[];
};

export type PosSyncErrorResponse = {
  ok: false;
  error: string;
  message?: string;
};

export const POS_SYNC_IDEMPOTENCY_SCOPE = "pos.sync.batch";

export type PosPullEntityType =
  | "orders"
  | "receipts"
  | "payments"
  | "receiptEvents"
  | "shifts"
  | "channels";

export type PosPullCursors = Record<PosPullEntityType, string | null>;

export type PosPullRequest = {
  schemaVersion: 1;
  deviceId: string;
  licenseKey: string;
  cursors: PosPullCursors;
  limit: number;
};

export type PosPullOrderLineSnapshot = {
  id: string;
  lineIndex: number;
  productName: string | null;
  sku: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  taxRateBps: number | null;
  createdAt: string;
};

export type PosPullOrderSnapshot = {
  id: string;
  localOrderId: string;
  providerOrderId: string | null;
  platform: string | null;
  sourceDeviceId: string;
  status: string;
  paymentStatus: string | null;
  paymentMethod: string | null;
  /**
   * ORDERS.SYNC.1 — fulfillment details for registers of the same
   * organization (no email). Null when not recorded.
   */
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  customerNote: string | null;
  paid?: boolean;
  paidAt?: string | null;
  totalCents: number;
  currency: string;
  soldAt: string;
  createdAt: string;
  updatedAt: string;
  lines: PosPullOrderLineSnapshot[];
};

export type PosPullReceiptOriginalPayment = {
  localPaymentId: string;
  method: string;
  amountCents: number;
  currency: string;
  paidAt: string;
};

export type OriginalLineFinancialSource =
  | "authoritative"
  | "legacy_reconstructed"
  | "unavailable";

export type PosPullReceiptOriginalLine = {
  originalLineId: string | null;
  lineIndex: number;
  sku: string | null;
  productName: string | null;
  originalQty: number;
  unitPriceCents: number;
  originalDiscountCents: number;
  originalLineGrossCents: number;
  originalLineNetCents: number;
  originalLineTaxCents: number;
  taxRateBps: number | null;
  complete: boolean;
  refundedQty: number;
  remainingQty: number;
  preDiscountGrossCents?: number;
  itemDiscountCents?: number;
  cartDiscountCents?: number;
  remainingLineGrossCents?: number;
  remainingLineTaxCents?: number;
  remainingLineNetCents?: number;
  refundedLineGrossCents?: number;
  refundedLineTaxCents?: number;
  refundedLineNetCents?: number;
};

export type PosPullReceiptCorrectionEvent = {
  eventId: string;
  eventType: string;
  occurredAt: string;
};

export type PosPullReceiptSnapshot = {
  id: string;
  localReceiptId: string;
  localOrderId: string | null;
  localPaymentId: string | null;
  sourceDeviceId: string;
  /** EMP.1e — Cloud station code of the selling device (from devices). */
  stationCode?: string | null;
  receiptNumber: string | null;
  netCents: number;
  taxCents: number;
  grossCents: number;
  currency: string;
  /** Explicit 1 or 2. null = omitted / unknown historical provenance. */
  financialCalculationVersion?: number | null;
  fiscalStatus: string;
  status: string;
  soldAt: string;
  createdAt: string;
  updatedAt: string;
  /** Additive REFUND.2b.6c.1 fields. Older POS clients ignore them. */
  currencyPrecision?: number | null;
  originalPaymentMethod?: string | null;
  originalPaymentPresent?: boolean;
  mixedTender?: boolean;
  originalPayments?: PosPullReceiptOriginalPayment[];
  originalLinesComplete?: boolean;
  originalLines?: PosPullReceiptOriginalLine[];
  originalLinesAuthoritative?: boolean;
  originalLineFinancialSource?: OriginalLineFinancialSource;
  quantityRefundsSupported?: boolean;
  refundedAmountCents?: number;
  remainingAmountCents?: number;
  remainingTaxCents?: number;
  remainingNetCents?: number;
  refundEventCount?: number;
  correctionEvents?: PosPullReceiptCorrectionEvent[];
  correctionEventsTruncated?: boolean;
  legacyIncomplete?: boolean;
  /** EMP.SALES.1 — Cloud-verified original seller; null = not recorded. */
  employeeLabel?: string | null;
  /** RECEIPT.PRESENTATION.CLOUD.1 — frozen at checkout; absent = not recorded. */
  presentation?: import("../lib/receiptPresentationSchema.js").ReceiptPresentationV1;
};

export type PosPullPaymentSnapshot = {
  id: string;
  localPaymentId: string;
  localOrderId: string | null;
  localReceiptId: string | null;
  sourceDeviceId: string;
  method: string;
  amountCents: number;
  currency: string;
  paidAt: string;
  createdAt: string;
  updatedAt: string;
};

export type PosPullReceiptEventSnapshot = {
  id: string;
  eventId: string;
  receiptId: string;
  localReceiptId: string | null;
  sourceDeviceId: string;
  eventType: string;
  occurredAt: string;
  createdAt: string;
  metadata: Record<string, unknown>;
};

export type PosPullShiftSnapshot = {
  id: string;
  localShiftId: string;
  sourceDeviceId: string;
  cashier: string | null;
  status: string;
  openingFloatMinor: number;
  closingFloatMinor: number | null;
  previousClosingFloatMinor: number | null;
  currency: string;
  businessDate: string;
  openedAt: string;
  closedAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type PosPullChannelSnapshot = {
  id: string;
  slug: string;
  name: string;
  enabled: boolean;
  provider: string | null;
  mode: string | null;
  storeId: string | null;
  statusMapping: Record<string, unknown>;
  notes: string | null;
  logoDataUrl: string | null;
  publicSettings: Record<string, unknown>;
  deleted: boolean;
  deletedAt: string | null;
  /** null for portal-created channels; UUID for POS-created channels */
  sourceDeviceId: string | null;
  clientUpdatedAt: string;
  createdAt: string;
  updatedAt: string;
};

export type PosPullResponse = {
  ok: true;
  schemaVersion: 1;
  serverTime: string;
  scope: {
    orgId: string;
    deviceId: string;
  };
  changes: {
    orders: PosPullOrderSnapshot[];
    receipts: PosPullReceiptSnapshot[];
    payments: PosPullPaymentSnapshot[];
    receiptEvents: PosPullReceiptEventSnapshot[];
    shifts: PosPullShiftSnapshot[];
    channels: PosPullChannelSnapshot[];
  };
  nextCursors: PosPullCursors;
  hasMore: Record<PosPullEntityType, boolean>;
};
