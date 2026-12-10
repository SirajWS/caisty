// apps/caisty-site/src/lib/portalApi.ts

import { mapPortalApiError } from "./caistyTerminology";

// Basis-URL für das Portal-Backend
// Development: http://localhost:3333
// Production: https://api.caisty.com
const RAW_API_BASE = import.meta.env.VITE_CLOUD_API_URL || 
  (import.meta.env.DEV ? "http://localhost:3333" : "https://api.caisty.com");

// alle Trailing-Slashes entfernen
const API_BASE = RAW_API_BASE.replace(/\/+$/, "");

// Debug-Log, damit wir in Browser-Konsole sehen, was wirklich benutzt wird
// (kannst du später wieder entfernen, wenn alles läuft)
// console.log("Caisty Portal API_BASE =", API_BASE);

const PORTAL_TOKEN_KEY = "caisty.portal.token";

export class PortalAuthError extends Error {
  readonly reason?: string;
  readonly code?: string;

  constructor(message: string, reason?: string, code?: string) {
    super(message);
    this.name = "PortalAuthError";
    this.reason = reason;
    this.code = code;
  }
}

export type PortalStatus = "active" | "pending" | "blocked";
export type LicenseStatus = "active" | "revoked" | "expired";

// kleine Zusammenfassung für Konto-Seite
export interface PortalPrimaryLicenseSummary {
  id: string;
  key: string;
  plan: string;
  status: LicenseStatus | string;
  validUntil: string | null;
}

export interface PortalCustomer {
  id: string;
  orgId: string;
  name: string;
  email: string;
  portalStatus: PortalStatus;
  /** From GET /portal/me: Stripe Billing Portal available (active Stripe subscription + cus_ id). */
  stripeBillingPortalEligible?: boolean;
  /**
   * From GET /portal/me: inferred from active Starter/Pro subscription.priceCents
   * vs checkout gross amounts; null if no row or no match (e.g. legacy pricing).
   */
  paidBillingPeriod?: "monthly" | "yearly" | null;
  // nur bei /portal/me befüllt
  primaryLicense?: PortalPrimaryLicenseSummary | null;
}

interface AuthResponse {
  ok: boolean;
  token?: string;
  customer?: PortalCustomer;
  message?: string;
  reason?: string;
  code?: string;
  requiresVerification?: boolean;
  verifyLink?: string;
}

export interface PortalRegisterResult {
  ok: true;
  requiresVerification: true;
  message: string;
  customer: { id: string; email: string; name: string };
  verifyLink?: string;
}

// ---------- Token-Storage ----------

export function getStoredPortalToken(): string | null {
  try {
    return localStorage.getItem(PORTAL_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function setStoredPortalToken(token: string | null) {
  try {
    if (!token) {
      localStorage.removeItem(PORTAL_TOKEN_KEY);
    } else {
      localStorage.setItem(PORTAL_TOKEN_KEY, token);
    }
  } catch {
    // ignore
  }
}

// kompatibel zu altem Code
export function storePortalToken(token: string) {
  setStoredPortalToken(token);
}

export function clearPortalToken() {
  setStoredPortalToken(null);
}

// ---------- Auth ----------

export async function portalRegister(input: {
  name: string;
  email: string;
  password: string;
}): Promise<PortalRegisterResult> {
  const res = await fetch(`${API_BASE}/portal/register`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  const data = (await res.json()) as AuthResponse;

  if (!res.ok || !data.ok) {
    if (data.reason === "email_taken") {
      throw new PortalAuthError(
        "An account with this email already exists.",
        "email_taken",
      );
    }
    throw new PortalAuthError(
      data.message ?? "Registrierung fehlgeschlagen.",
      data.reason,
    );
  }

  if (!data.requiresVerification || !data.customer) {
    throw new PortalAuthError("Unexpected registration response.");
  }

  return {
    ok: true,
    requiresVerification: true,
    message:
      data.message ??
      "Account created. Please check your inbox and verify your email address.",
    customer: {
      id: data.customer.id,
      email: data.customer.email,
      name: data.customer.name,
    },
    verifyLink: data.verifyLink,
  };
}

export async function portalLogin(input: {
  email: string;
  password: string;
}): Promise<PortalCustomer> {
  const res = await fetch(`${API_BASE}/portal/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });

  const data = (await res.json()) as AuthResponse;

  if (!res.ok || !data.ok) {
    const errorMessage =
      data.message ||
      (data.reason === "google_auth_required"
        ? "Dieses Konto wurde mit Google erstellt. Bitte melde dich mit Google an."
        : data.reason === "email_not_verified"
          ? "Please verify your email address before logging in."
          : "Login fehlgeschlagen.");
    throw new PortalAuthError(errorMessage, data.reason, data.code);
  }

  if (!data.token || !data.customer) {
    throw new PortalAuthError("Login fehlgeschlagen.");
  }

  storePortalToken(data.token);
  return data.customer;
}

interface VerifyEmailResponse {
  ok: boolean;
  message?: string;
  email?: string;
  error?: string;
}

export async function verifyEmail(token: string): Promise<VerifyEmailResponse> {
  const res = await fetch(`${API_BASE}/api/auth/verify-email`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token }),
  });

  const data = (await res.json()) as VerifyEmailResponse;

  if (!res.ok || !data.ok) {
    throw new Error(
      data.error === "INVALID_OR_EXPIRED_TOKEN" ||
        data.error === "TOKEN_ALREADY_USED"
        ? "INVALID_OR_EXPIRED_TOKEN"
        : data.error || "Verification failed.",
    );
  }

  return data;
}

interface ResendVerificationResponse {
  ok: boolean;
  message?: string;
  error?: string;
  verifyLink?: string;
}

export async function resendVerificationEmail(
  email: string,
): Promise<ResendVerificationResponse> {
  const res = await fetch(`${API_BASE}/api/auth/resend-verification`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

  const data = (await res.json()) as ResendVerificationResponse;

  if (!res.ok || !data.ok) {
    throw new Error(data.error || "Could not resend verification email.");
  }

  return data;
}

// Google OAuth Login
export function getGoogleAuthUrl(): string {
  return `${API_BASE}/portal/auth/google`;
}

// ---------- Password Reset ----------

interface ForgotPasswordResponse {
  ok: boolean;
  message?: string;
  error?: string;
  resetLink?: string; // Nur in Development
}

export async function requestPasswordReset(
  email: string,
): Promise<ForgotPasswordResponse> {
  const res = await fetch(`${API_BASE}/portal/auth/forgot-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

  const data = (await res.json()) as ForgotPasswordResponse;

  if (!res.ok || !data.ok) {
    throw new Error(data.error || "Fehler beim Anfordern des Reset-Links");
  }

  // Debug: Log die Response (nur in Development)
  if (import.meta.env.DEV) {
    console.log("Password reset response:", data);
  }

  return data;
}

interface ResetPasswordResponse {
  ok: boolean;
  token?: string;
  message?: string;
  error?: string;
}

export async function resetPassword(
  token: string,
  newPassword: string,
): Promise<ResetPasswordResponse> {
  const res = await fetch(`${API_BASE}/portal/auth/reset-password`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, newPassword }),
  });

  const data = (await res.json()) as ResetPasswordResponse;

  if (!res.ok || !data.ok) {
    throw new Error(data.error || "Fehler beim Zurücksetzen des Passworts");
  }

  return data;
}

export async function fetchPortalMe(): Promise<PortalCustomer | null> {
  const token = getStoredPortalToken();
  if (!token) return null;

  const res = await fetch(`${API_BASE}/portal/me`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearPortalToken();
    return null;
  }

  if (!res.ok) {
    throw new Error("Konnte Kundendaten nicht laden.");
  }

  const data = (await res.json()) as {
    ok: boolean;
    customer?: PortalCustomer;
  };

  if (!data.ok || !data.customer) return null;
  return data.customer;
}

export type StripeBillingPortalResponse = {
  ok: boolean;
  url?: string;
  error?: string;
  message?: string;
};

/**
 * Opens Stripe Customer Billing Portal for the logged-in portal customer.
 * Caller should assign `window.location.href` to the returned URL.
 */
export async function createStripeBillingPortalSession(
  returnUrl?: string,
): Promise<string> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new Error("Nicht angemeldet.");
  }

  const res = await fetch(`${API_BASE}/api/billing/portal`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(returnUrl ? { returnUrl } : {}),
  });

  const data = (await res.json()) as StripeBillingPortalResponse;

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  if (!res.ok || !data.ok || !data.url) {
    throw new Error(
      data.message ??
        (data.error === "no_stripe_customer"
          ? "No Stripe customer found for this account."
          : "Billing portal could not be opened."),
    );
  }

  return data.url;
}

// Konto-Update
export async function updatePortalAccount(input: {
  name?: string;
  email?: string;
}): Promise<PortalCustomer> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/account`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });

  const data = (await res.json()) as {
    ok: boolean;
    customer?: PortalCustomer;
    message?: string;
  };

  if (!res.ok || !data.ok || !data.customer) {
    throw new Error(
      data.message ?? "Konto konnte nicht aktualisiert werden.",
    );
  }

  return data.customer;
}

// Passwort ändern
export async function changePortalPassword(input: {
  currentPassword: string;
  newPassword: string;
}): Promise<void> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/change-password`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });

  const data = (await res.json()) as { ok: boolean; message?: string };

  if (!res.ok || !data.ok) {
    throw new Error(
      data.message ?? "Passwort konnte nicht geändert werden.",
    );
  }
}

// ---------- Datentypen für Portal-Listen ----------

export interface PortalLicense {
  id: string;
  key: string;
  plan: string; // "trial" | "starter" | "pro" | "business"
  status: LicenseStatus | string;
  /** Positive integer = hard cap. null = unlimited (Business). */
  maxDevices: number | null;
  /** Present when API marks unlimited seats explicitly. */
  unlimitedDevices?: boolean;
  /** Occupied seats from getLicenseSeatSummary / occupying policy. */
  usedSeats?: number;
  devicesCount?: number;
  validUntil: string | null; // ISO
  createdAt: string; // ISO
}

export interface PortalDevice {
  id: string;
  name: string;
  deviceId: string;
  lastSeenAt: string | null; // ISO oder null
  status: "online" | "offline" | "never_seen" | string;
  /** License seat binding — separate from connection status. */
  bindingStatus?: "bound" | "released";
  releasedAt?: string | null;
  licenseKey: string | null;
  licensePlan?: string | null;
  /**
   * Legacy/grouped shape from /portal/devices. Kept optional for backward
   * compatibility; `licenseKey` is derived from this when absent.
   */
  licenseKeys?: Array<{ key: string; plan?: string | null }> | null;
  /** Reported by POS heartbeat when available. */
  appVersion?: string | null;
  platform?: string | null;
  storeName?: string | null;
  location?: string | null;
}

/** Normalize the /portal/devices response into a stable PortalDevice shape. */
export function normalizePortalDevice(raw: PortalDevice): PortalDevice {
  const licenseKey =
    raw.licenseKey ?? raw.licenseKeys?.[0]?.key ?? null;
  const licensePlan =
    raw.licensePlan ?? raw.licenseKeys?.[0]?.plan ?? null;

  return {
    ...raw,
    id: raw.id ?? raw.deviceId,
    deviceId: raw.deviceId ?? raw.id,
    bindingStatus: raw.bindingStatus ?? "bound",
    releasedAt: raw.releasedAt ?? null,
    licenseKey,
    licensePlan,
  };
}

export type PortalOrdersPaymentSummary = {
  cashCents: number;
  cardCents: number;
  voucherCents: number;
  otherCents: number;
  currency: string;
};

export type PortalOnlinePaymentSummary = {
  cashPaidCents: number;
  cardPaidCents: number;
  onlinePaidCents: number;
  pendingCents: number;
  currency: string;
};

export type PortalOpenShiftRecord = {
  shiftId: string;
  status: "open" | "closed";
  cashier: string | null;
  deviceName: string | null;
  businessDate: string;
  startedAt: string;
  durationMinutes: number;
  openingFloatMinor: number;
  currency: string;
};

export type PortalOrdersSummary = {
  allOrdersCount: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  receiptsCount: number;
  refundsCount: number;
  hasOpenShift: boolean;
  /** @deprecated Use allOrdersCount */
  ordersCount: number;
  revenueCents: number;
  posRevenueCents: number;
  onlineRevenueCents: number;
  averageOrderMinor: number;
  mixedCurrency?: boolean;
  financialCurrency?: string;
  includedTransactionCount?: number;
  excludedTransactionCount?: number;
  excludedCurrencies?: string[];
  hasCurrencyInconsistencies?: boolean;
  openShift: PortalOpenShiftRecord | null;
  paymentSummary: PortalOrdersPaymentSummary;
  onlinePaymentSummary: PortalOnlinePaymentSummary;
  posFinancial?: PortalPosFinancialSummary;
};

export type PortalOrderStatus =
  | "new"
  | "accepted"
  | "open"
  | "in_progress"
  | "ready"
  | "delivered"
  | "completed"
  | "cancelled"
  | "refunded";

export type PortalOrderSource =
  | "pos"
  | "provider"
  | "online"
  | "delivery"
  | "unknown";

export type PortalOrderPaymentStatus = "pending" | "paid" | "cancelled" | "unknown";

export type PortalOrderTimelineEntry = {
  id: string;
  kind:
    | "created"
    | "preparing"
    | "ready"
    | "paid"
    | "completed"
    | "cancelled"
    | "refunded";
  label: string;
  occurredAt: string;
  actor: string | null;
  summary: string | null;
};

export type PortalOrderRecord = {
  id: string;
  localOrderId: string;
  deviceId: string;
  soldAt: string | null;
  businessDate: string | null;
  rawStatus: string;
  normalizedStatus: PortalOrderStatus;
  statusLabel: string;
  /** @deprecated Use normalizedStatus */
  status: string;
  paymentMethod: string | null;
  paymentStatus: PortalOrderPaymentStatus;
  paymentDisplay: string;
  amountCents: number;
  currency: string;
  cashier: string | null;
  deviceName: string;
  receiptId: string | null;
  receiptNumber: string | null;
  receiptStatus: PortalReceiptStatus | null;
  refundedAmountCents: number;
  remainingAmountCents?: number;
  hasPaymentChange: boolean;
  lines: PortalReceiptLineItem[];
  timeline: PortalOrderTimelineEntry[];
  orderSource: PortalOrderSource;
  isProviderOrder: boolean;
  platform: string | null;
  providerName: string | null;
  providerOrderId: string | null;
  customerName: string | null;
  customerPhone: string | null;
  customerEmail: string | null;
  deliveryAddress: string | null;
  customerNote: string | null;
  detailsSummary: string | null;
};

export type PortalReceiptLineItem = {
  productName: string | null;
  sku: string | null;
  quantity: number;
  unitPriceCents: number;
  lineTotalCents: number;
  /** RECEIPT.CONSISTENCY.1a — tax rate stored with the line (receipt detail). */
  taxRateBps?: number | null;
};

/** RECEIPT.CONSISTENCY.1a — authoritative (v2) original line amounts. */
export type PortalAuthoritativeOriginalLine = {
  taxRateBps: number;
  netCents: number;
  taxCents: number;
  itemDiscountCents: number;
  cartDiscountCents: number;
};

/** POS receipt business lifecycle status (Sprint 5.1+). */
export type PortalReceiptStatus =
  | "active"
  | "refunded"
  | "partial_refund"
  | "voided";

export type PortalReceiptRecord = {
  id: string;
  localReceiptId: string;
  receiptNumber: string | null;
  issuedAt: string | null;
  customer: string | null;
  paymentMethod: string | null;
  /** Business lifecycle status; all synced receipts are `active` until refund/void sprints. */
  status: PortalReceiptStatus;
  fiscalStatus: string;
  amountCents: number;
  currency: string;
  items: PortalReceiptLineItem[];
};

export interface PortalOrdersResponse {
  timezone: string;
  period: "today";
  summary: PortalOrdersSummary;
  posFinancial?: PortalPosFinancialSummary;
  orders: PortalOrderRecord[];
  providerOrders: PortalOrderRecord[];
  receipts: PortalReceiptRecord[];
  recentOrders: PortalOrderRecord[];
}

export type PortalOrderPaymentRecord = {
  method: string;
  amountCents: number;
  currency: string;
  paidAt: string | null;
};

export type PortalReceiptTimelineEntry = {
  id: string;
  kind: string;
  label: string;
  occurredAt: string;
  actor: string | null;
  summary: string | null;
};

export type PortalOrderDetailResponse = PortalOrderRecord & {
  payments: PortalOrderPaymentRecord[];
  receipt: PortalReceiptRecord | null;
  receiptTimeline: PortalReceiptTimelineEntry[];
  discountCents: number;
  taxCents: number;
  netCents: number;
  queueNumber: string | null;
  tableName: string | null;
  customerName: string | null;
  notes: string | null;
  platform: string | null;
  providerOrderId: string | null;
  providerName: string | null;
  orderSource: PortalOrderSource;
  isProviderOrder: boolean;
  customerPhone: string | null;
  customerEmail: string | null;
  deliveryAddress: string | null;
  customerNote: string | null;
  paymentStatus: PortalOrderPaymentStatus;
  paymentDisplay: string;
};

export type PortalReceiptEventRecord = {
  id: string;
  receiptId: string;
  eventType: "created" | "printed" | "reprinted" | string;
  occurredAt: string;
  actor: string | null;
  payload: Record<string, unknown>;
  schemaVersion: number;
};

export type PortalPrintStatus =
  | "unknown"
  | "created"
  | "print_requested"
  | "reprint_requested";

export type PortalReceiptListItem = PortalReceiptRecord & {
  deviceName: string | null;
  stationCode?: string | null;
  printCount: number;
  reprintCount: number;
  printStatus?: PortalPrintStatus;
  lastEventType: string | null;
  lastEventAt: string | null;
  cashier: string | null;
  refundedAmountCents?: number;
  remainingAmountCents?: number;
};

export type PortalReceiptsSummary = {
  receiptsCount: number;
  activeCount: number;
  printedCount: number;
  reprintedCount: number;
  refundsCount: number;
  posRevenueCents: number;
  mixedCurrency?: boolean;
  financialCurrency?: string;
  includedTransactionCount?: number;
  excludedTransactionCount?: number;
  excludedCurrencies?: string[];
  hasCurrencyInconsistencies?: boolean;
  paymentSummary: PortalOrdersPaymentSummary;
  posFinancial?: PortalPosFinancialSummary;
};

export type PortalReceiptsResponse = {
  timezone: string;
  period: string;
  from?: string;
  to?: string;
  summary: PortalReceiptsSummary;
  posFinancial?: PortalPosFinancialSummary;
  receipts: PortalReceiptListItem[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    page: number;
    totalPages: number;
  };
};

export type PortalReceiptPrintStats = {
  status?: PortalPrintStatus;
  printRequestCount?: number;
  reprintRequestCount?: number;
  reprintCount: number;
  lastPrintAt: string | null;
  reprintActor?: string | null;
  hasOriginalPrint: boolean;
};

export type PortalReceiptRefundSummary = {
  originalAmountCents: number;
  refundedAmountCents: number;
  remainingAmountCents?: number;
  refundableAmountCents: number;
  currency: string;
};

/** RECEIPT.PRESENTATION.CLOUD.1 — issuer / footer / station / queue frozen at checkout. */
export type PortalReceiptPresentation = {
  v: 1;
  issuer: Partial<
    Record<
      "brand" | "legalName" | "addressLine1" | "postalCode" | "city" | "country" | "phone" | "vatId" | "taxNumber",
      string
    >
  >;
  branding: {
    logoSha256?: string;
    footerNote?: string;
    footerPromoText?: string;
    footerQrMode?: "auto" | "upload";
    footerQrLink?: string;
    footerImageSha256?: string;
  };
  station?: { code?: string; name?: string };
  queueNumber?: number;
};

export type PortalReceiptDetailResponse = {
  receipt: PortalReceiptRecord & {
    /** null / absent = not recorded (receipts before migration 049, or none sent). */
    presentation?: PortalReceiptPresentation | null;
    deviceName: string | null;
    stationCode?: string | null;
    cashier?: string | null;
    reprintActor?: string | null;
    printStatus?: PortalPrintStatus;
    localOrderId: string | null;
    netCents: number;
    taxCents: number;
    grossCents: number;
    /** TAX.LEGACY.1: 2 = inclusive; 1 or null = legacy VAT calculation. */
    financialCalculationVersion?: number | null;
    authoritativeOriginalLines?: PortalAuthoritativeOriginalLine[];
  };
  events: PortalReceiptEventRecord[];
  timeline: PortalReceiptTimelineEntry[];
  refundSummary: PortalReceiptRefundSummary;
  hasPaymentChange: boolean;
  printStats: PortalReceiptPrintStats;
};

export type PortalReceiptsQuery = {
  period?: string;
  from?: string;
  to?: string;
  paymentMethod?: string;
  status?: string;
  search?: string;
  sort?: string;
  limit?: number;
  offset?: number;
  page?: number;
};

export type PortalPosFinancialPayments = {
  cashMinor: number;
  cardMinor: number;
  voucherMinor: number;
  otherMinor: number;
  unallocatedMinor: number;
};

export type PortalPosFinancialLayer = {
  grossMinor: number;
  netMinor: number;
  vatMinor: number;
  incompleteNetVat: boolean;
  payments: PortalPosFinancialPayments;
};

/** TAX.LEGACY.1: stored totals per VAT calculation version. */
export type PortalVatCalculationTotals = {
  receiptCount: number;
  grossMinor: number;
  netMinor: number;
  vatMinor: number;
};

export type PortalVatByCalculation = {
  inclusive: PortalVatCalculationTotals;
  legacy: PortalVatCalculationTotals;
};

export interface PortalPosFinancialSummary {
  timezone: string;
  period: { fromInclusive: string | null; toInclusive: string | null };
  salePeriodSemantics: "original_sold_at";
  refundPeriodSemantics: "confirmed_event_occurred_at";
  currency: string;
  currencyPrecision: number;
  original: PortalPosFinancialLayer & {
    receiptCount: number;
    version2ReceiptCount: number;
    unversionedReceiptCount: number;
    /** TAX.LEGACY.1 (absent on older Cloud builds). */
    vatByCalculation?: PortalVatByCalculation;
  };
  refunded: PortalPosFinancialLayer & {
    confirmedEventCount: number;
    distinctReceiptCount: number;
    vatByCalculation?: PortalVatByCalculation;
  };
  /** TAX.LEGACY.1: the period contains legacy (as recorded) VAT receipts. */
  legacyVatPresent?: boolean;
  adjusted: PortalPosFinancialLayer;
  counts: {
    unpaidCancellationCount: number | null;
    unpaidCancellationAvailable: boolean;
    unpaidCancellationNote: string;
    fullyRefundedReceiptCount: number;
    partiallyRefundedReceiptCount: number;
    confirmedRefundEventCount: number;
    distinctRefundedReceiptCount: number;
    fullyRefundedCountSemantics: "sale_period_receipt_status";
    refundEventCountSemantics: "event_period";
  };
  averageOriginalReceiptMinor: number;
  exclusions: {
    foreignCurrency: number;
    missingCurrency: number;
    unsupportedCurrency: number;
    invalidFinancial: number;
    inconsistentCurrency: number;
  };
  mixedCurrency: boolean;
  incompleteNetVat: boolean;
  cashHandoverVerified: false;
  providerPayoutVerified: false;
  fiscalReceiptsCount: number;
};

export interface PortalDashboardSummary {
  timezone: string;
  period: "today";
  todayRevenueCents: number;
  posRevenueCents: number;
  onlineRevenueCents: number;
  ordersToday: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  receiptsToday: number;
  refundsCount: number;
  averageOrderMinor: number;
  currency: string;
  mixedCurrency?: boolean;
  financialCurrency?: string;
  includedTransactionCount?: number;
  excludedTransactionCount?: number;
  excludedCurrencies?: string[];
  hasCurrencyInconsistencies?: boolean;
  lastSynchronizationAt: string | null;
  hasSalesData: boolean;
  taxes?: PortalReportsTaxes;
  posFinancial?: PortalPosFinancialSummary;
  paymentSummary: PortalOrdersPaymentSummary;
  onlinePaymentSummary: PortalOnlinePaymentSummary;
  recentOrders: Array<{
    id: string;
    localOrderId: string;
    soldAt: string | null;
    normalizedStatus: PortalOrderStatus;
    statusLabel: string;
    paymentMethod: string | null;
    paymentDisplay: string;
    amountCents: number;
    currency: string;
    receiptId: string | null;
    receiptNumber: string | null;
    receiptStatus: PortalReceiptStatus | null;
    isProviderOrder: boolean;
    providerName: string | null;
  }>;
}

/** POS sales analytics — monetary fields are ISO 4217 minor units. */
export type PortalReportsPeriod =
  | "today"
  | "yesterday"
  | "this_week"
  | "7_days"
  | "30_days"
  | "this_month"
  | "12_months"
  | "this_year"
  | "all_time"
  | "custom";

export interface PortalReportsOverview {
  revenueMinor: number;
  ordersCount: number;
  receiptsCount: number;
  refundsCount: number;
  averageOrderMinor: number;
  vatMinor: number;
  currency: string;
}

export interface PortalReportsRevenuePoint {
  label: string;
  bucketStart: string;
  revenueMinor: number;
  ordersCount: number;
  originalGrossMinor?: number;
  refundedGrossMinor?: number;
  adjustedGrossMinor?: number;
  originalNetMinor?: number | null;
  refundedNetMinor?: number | null;
  adjustedNetMinor?: number | null;
  originalVatMinor?: number | null;
  refundedVatMinor?: number | null;
  adjustedVatMinor?: number | null;
  incompleteNetVat?: boolean;
}

export interface PortalReportsHourlyPoint {
  hour: number;
  revenueMinor: number;
  ordersCount: number;
  originalGrossMinor?: number;
  refundedGrossMinor?: number;
  adjustedGrossMinor?: number;
  originalNetMinor?: number | null;
  refundedNetMinor?: number | null;
  adjustedNetMinor?: number | null;
  originalVatMinor?: number | null;
  refundedVatMinor?: number | null;
  adjustedVatMinor?: number | null;
  incompleteNetVat?: boolean;
}

export interface PortalProductReportingRow {
  productKey: string;
  sku: string | null;
  productName: string;
  identityKind: string;
  originalQuantity: number | null;
  refundedQuantity: number | null;
  adjustedQuantity: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  quantityAttributionComplete: boolean;
}

export interface PortalProductNameGroup {
  productName: string;
  skuCount: number;
  originalQuantity: number | null;
  refundedQuantity: number | null;
  adjustedQuantity: number | null;
  originalGrossMinor: number;
  refundedGrossMinor: number;
  adjustedGrossMinor: number;
  quantityAttributionComplete: boolean;
}

export interface PortalProductReporting {
  rankingBasis: "adjusted_gross";
  products: PortalProductReportingRow[];
  nameGroups: PortalProductNameGroup[];
  unattributedOriginalGrossMinor: number;
  unattributedRefundedGrossMinor: number;
  unattributedAdjustedGrossMinor: number;
}

export interface PortalReportsPaymentMethods {
  cashMinor: number;
  cardMinor: number;
  voucherMinor: number;
  otherMinor: number;
  currency: string;
}

export interface PortalReportsTopProduct {
  productName: string;
  quantity: number;
  revenueMinor: number;
  category: string | null;
}

export interface PortalReportsTaxes {
  netRevenueMinor: number;
  vatMinor: number;
  grossRevenueMinor: number;
  fiscalReceiptsCount: number;
  currency: string;
}

export interface PortalReportsBusinessTrends {
  bestSalesDay: string | null;
  bestSalesHour: string | null;
  largestReceiptMinor: number;
  mostUsedPayment: string | null;
  mostSoldProduct: string | null;
  currency: string;
}

export interface PortalReportsSummary {
  timezone: string;
  period: PortalReportsPeriod;
  from?: string;
  to?: string;
  hasSalesData: boolean;
  mixedCurrency?: boolean;
  financialCurrency?: string;
  includedTransactionCount?: number;
  excludedTransactionCount?: number;
  excludedCurrencies?: string[];
  hasCurrencyInconsistencies?: boolean;
  overview: PortalReportsOverview;
  /** Same period splits as Dashboard/Orders (from portal sales period stats). */
  posRevenueCents: number;
  onlineRevenueCents: number;
  liveOrdersCount: number;
  onlineOrdersCount: number;
  revenueSeries: PortalReportsRevenuePoint[];
  salesByHour: PortalReportsHourlyPoint[];
  paymentMethods: PortalReportsPaymentMethods;
  onlinePaymentSummary: PortalOnlinePaymentSummary;
  topProducts: PortalReportsTopProduct[];
  topEmployees: [];
  taxes: PortalReportsTaxes;
  businessTrends: PortalReportsBusinessTrends;
  posFinancial?: PortalPosFinancialSummary;
  productReporting?: PortalProductReporting;
}

export interface PortalInvoiceAmountBreakdown {
  netCents: number;
  taxCents: number;
  grossCents: number;
  vatRatePercent: number;
}

export interface PortalInvoice {
  id: string;
  number: string;
  status: string;
  amountCents: number;
  currency: string;
  createdAt: string;
  dueAt: string | null;
  periodStart: string | null;
  periodEnd: string | null;
  billingPeriod?: "monthly" | "yearly" | null;
  billingPeriodLabel?: string | null;
  plan?: string | null;
  /** Present from invoice detail API: matches checkout-style net / VAT / gross. */
  amountBreakdown?: PortalInvoiceAmountBreakdown | null;
}

// Detail-Typ für einzelne Rechnung
export interface PortalInvoiceDetail {
  invoice: PortalInvoice;
  customer: {
    id: string;
    name: string;
    email: string;
  };
  org: {
    id: string;
    name: string;
    address?: string;
    vatId?: string;
  } | null;
}

// ---------- generischer GET-Helper ----------

async function authGet<T>(path: string): Promise<T> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new Error("Kein Portal-Token vorhanden.");
  }

  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  if (!res.ok) {
    throw new Error(`Fehler beim Laden von ${path}: ${res.status}`);
  }

  return (await res.json()) as T;
}

async function authPost<T>(path: string): Promise<T> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new Error("Kein Portal-Token vorhanden.");
  }

  const res = await fetch(`${API_BASE}${path}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as T & { message?: string; code?: string };
  if (!res.ok) {
    throw new Error(data.message ?? `Fehler bei ${path}: ${res.status}`);
  }

  return data;
}

export type ReleasePortalDeviceResult = {
  ok: true;
  deviceId: string;
  releasedAt: string;
  licenseDevices: { used: number; limit: number } | null;
};

// ---------- Portal-Listen ----------

export async function fetchPortalLicenses(): Promise<PortalLicense[]> {
  return authGet<PortalLicense[]>("/portal/licenses");
}

/** WAVE2-A — subscription lifecycle / 30-day trial status (read-only). */
export async function fetchPortalSubscriptionStatus<T>(): Promise<T> {
  return authGet<T>("/portal/subscription-status");
}

export async function fetchPortalDevices(): Promise<PortalDevice[]> {
  const raw = await authGet<PortalDevice[]>("/portal/devices");
  return Array.isArray(raw) ? raw.map(normalizePortalDevice) : [];
}

export async function releasePortalDevice(
  deviceId: string,
): Promise<ReleasePortalDeviceResult> {
  return authPost<ReleasePortalDeviceResult>(
    `/portal/devices/${encodeURIComponent(deviceId)}/release`,
  );
}

export async function fetchPortalOrders(): Promise<PortalOrdersResponse> {
  return authGet<PortalOrdersResponse>("/portal/orders");
}

export async function fetchPortalOrderDetail(
  orderId: string,
): Promise<PortalOrderDetailResponse> {
  return authGet<PortalOrderDetailResponse>(
    `/portal/orders/${encodeURIComponent(orderId)}`,
  );
}

export async function fetchPortalReceipts(
  query: PortalReceiptsQuery = {},
): Promise<PortalReceiptsResponse> {
  const params = new URLSearchParams();
  if (query.period) params.set("period", query.period);
  if (query.period === "custom") {
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
  }
  if (query.paymentMethod) params.set("paymentMethod", query.paymentMethod);
  if (query.status) params.set("status", query.status);
  if (query.search) params.set("search", query.search);
  if (query.sort) params.set("sort", query.sort);
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.offset != null) params.set("offset", String(query.offset));
  if (query.page != null) params.set("page", String(query.page));
  const qs = params.toString();
  return authGet<PortalReceiptsResponse>(
    qs ? `/portal/receipts?${qs}` : "/portal/receipts",
  );
}

/** Organization receipt image by SHA-256 reference (org from the portal token). */
export async function fetchPortalReceiptAsset(
  sha256: string,
): Promise<{ ok: boolean; sha256: string; dataUrl: string }> {
  return authGet<{ ok: boolean; sha256: string; dataUrl: string }>(
    `/portal/receipt-assets/${encodeURIComponent(sha256)}`,
  );
}

// RECEIPT.BRANDING.CLOUD.1 — organization receipt branding (owner only).
export type PortalReceiptBranding =
  | { configured: false; version: 0 }
  | {
      configured: true;
      version: number;
      logoSha256: string | null;
      footerImageSha256: string | null;
      footerNote: string | null;
      footerPromoText: string | null;
      updatedAt: string;
    };

export type PortalReceiptBrandingSave = {
  expectedVersion: number;
  logoSha256: string | null;
  footerImageSha256: string | null;
  footerNote: string | null;
  footerPromoText: string | null;
};

/** A branding call that failed with the API's status and code (409 carries `current`). */
export class PortalReceiptBrandingError extends Error {
  status: number;
  code: string;
  current?: PortalReceiptBranding;
  field?: string;
  reason?: string;
  constructor(status: number, body: Record<string, unknown>) {
    super(String(body.message || body.code || `HTTP ${status}`));
    this.status = status;
    this.code = String(body.code || `http_${status}`);
    if (body.current && typeof body.current === "object") this.current = body.current as PortalReceiptBranding;
    if (typeof body.field === "string") this.field = body.field;
    if (typeof body.reason === "string") this.reason = body.reason;
  }
}

async function brandingRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = getStoredPortalToken();
  if (!token) throw new PortalReceiptBrandingError(401, { code: "TOKEN_MISSING" });
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      ...(init.body ? { "Content-Type": "application/json" } : {}),
      Authorization: `Bearer ${token}`,
    },
  });
  if (res.status === 401) {
    clearPortalToken();
    throw new PortalReceiptBrandingError(401, { code: "TOKEN_INVALID" });
  }
  let body: Record<string, unknown> = {};
  try {
    body = (await res.json()) as Record<string, unknown>;
  } catch {
    body = {};
  }
  if (!res.ok || body.ok === false) throw new PortalReceiptBrandingError(res.status, body);
  return body as T;
}

export async function fetchPortalReceiptBranding(): Promise<PortalReceiptBranding> {
  const out = await brandingRequest<{ ok: true; branding: PortalReceiptBranding }>("/portal/receipt-branding");
  return out.branding;
}

export async function savePortalReceiptBranding(input: PortalReceiptBrandingSave): Promise<PortalReceiptBranding> {
  const out = await brandingRequest<{ ok: true; branding: PortalReceiptBranding }>("/portal/receipt-branding", {
    method: "PUT",
    body: JSON.stringify(input),
  });
  return out.branding;
}

export async function uploadPortalReceiptBrandingAsset(input: {
  sha256: string;
  dataUrl: string;
}): Promise<{ sha256: string; byteSize: number; mimeType: string; status: string }> {
  return brandingRequest("/portal/receipt-branding/assets", { method: "POST", body: JSON.stringify(input) });
}

export async function fetchPortalReceiptDetail(
  receiptId: string,
): Promise<PortalReceiptDetailResponse> {
  return authGet<PortalReceiptDetailResponse>(
    `/portal/receipts/${encodeURIComponent(receiptId)}`,
  );
}

export type PortalRefundsEventRow = {
  kind: "refund" | "unpaid_cancellation";
  eventId: string;
  occurredAt: string;
  eventType: "partial_refund" | "full_refund" | "unpaid_cancellation";
  refundClassification: "partial" | "full" | "unknown" | null;
  receiptId: string | null;
  receiptNumber: string | null;
  correctionDocumentId: string | null;
  correctionDisplayReference: string | null;
  localOrderId: string | null;
  reason: string | null;
  originalGrossMinor: number | null;
  refundedGrossMinor: number | null;
  refundedNetMinor: number | null;
  refundedVatMinor: number | null;
  /** TAX.LEGACY.1: original receipt's calculation version (2, 1 or null). */
  financialCalculationVersion?: number | null;
  cumulativeRefundedGrossMinor: number | null;
  remainingGrossMinor: number | null;
  estimatedOrderGrossMinor: number | null;
  paymentMethod: string | null;
  originDeviceId: string | null;
  originDeviceName: string | null;
  executionDeviceId: string | null;
  executionDeviceName: string | null;
  actor: string | null;
  employeeId?: string | null;
  employeeName?: string | null;
  currency: string;
  status: string;
  financialApplicable: boolean;
  providerPayoutStatus: string | null;
  originalSoldAt: string | null;
};

export type PortalRefundsSummary = {
  confirmedRefundedGrossMinor: number;
  confirmedRefundedNetMinor: number;
  confirmedRefundedVatMinor: number;
  confirmedRefundEventCount: number;
  distinctAffectedReceipts: number;
  fullyRefundedReceipts: number;
  partiallyRefundedReceipts: number;
  unpaidCancellationCount: number;
  unpaidCancellationAvailable: boolean;
  unpaidCancellationNote: string;
  fullyRefundedCountSemantics: string;
  refundEventCountSemantics: string;
  payments: {
    cashMinor: number;
    cardMinor: number;
    voucherMinor: number;
    otherMinor: number;
    unallocatedMinor: number;
    totalMinor: number;
  };
  currency: string;
  currencyPrecision: number;
  posFinancial: PortalPosFinancialSummary;
};

export type PortalRefundsResponse = {
  timezone: string;
  period: string;
  from: string | null;
  to: string | null;
  summary: PortalRefundsSummary;
  events: PortalRefundsEventRow[];
  pagination: {
    total: number;
    limit: number;
    offset: number;
    page: number;
    totalPages: number;
  };
  filterOptions: {
    devices: Array<{ id: string; name: string; stationCode: string | null }>;
  };
};

export type PortalRefundsQuery = {
  period?: string;
  from?: string;
  to?: string;
  search?: string;
  eventType?: string;
  refundType?: string;
  paymentMethod?: string;
  originDeviceId?: string;
  executionDeviceId?: string;
  actorId?: string;
  limit?: number;
  offset?: number;
  page?: number;
  exportAll?: boolean;
};

export async function fetchPortalRefunds(
  query: PortalRefundsQuery = {},
): Promise<PortalRefundsResponse> {
  const params = new URLSearchParams();
  if (query.period) params.set("period", query.period);
  if (query.period === "custom") {
    if (query.from) params.set("from", query.from);
    if (query.to) params.set("to", query.to);
  }
  if (query.search) params.set("search", query.search);
  if (query.eventType) params.set("eventType", query.eventType);
  if (query.refundType) params.set("refundType", query.refundType);
  if (query.paymentMethod) params.set("paymentMethod", query.paymentMethod);
  if (query.originDeviceId) params.set("originDeviceId", query.originDeviceId);
  if (query.executionDeviceId) {
    params.set("executionDeviceId", query.executionDeviceId);
  }
  if (query.actorId) params.set("actorId", query.actorId);
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.offset != null) params.set("offset", String(query.offset));
  if (query.page != null) params.set("page", String(query.page));
  if (query.exportAll) params.set("exportAll", "1");
  const qs = params.toString();
  return authGet<PortalRefundsResponse>(
    qs ? `/portal/refunds?${qs}` : "/portal/refunds",
  );
}

export type PortalCorrectionRefundedLine = {
  originalLineId: string | null;
  originalLineIndex: number | null;
  storedProductName: string | null;
  storedTaxRateBps: number | null;
  storedUnitAmountCents: number | null;
  refundedQuantity: number | null;
  refundedGrossAmountCents: number | null;
  refundedNetAmountCents: number | null;
  refundedVatAmountCents: number | null;
};

export type PortalCorrectionReceiptDocument = {
  correctionDocumentId: string;
  displayReference: string;
  displayReferenceKind: "original_receipt_number_and_event_id" | "event_id";
  unstableOrdinalHint: number | null;
  sequenceHintStable: false;
  refundEventId: string;
  originalReceiptId: string;
  originalReceiptNumber: string | null;
  organizationId: string;
  eventType: string;
  occurredAt: string;
  refundReasonCode: string | null;
  refundReasonLabel: string | null;
  refundReasonText: string | null;
  actorId: string | null;
  /** EMP.1e — display only; actorId stays the audit identity. */
  employeeId?: string | null;
  employeeName?: string | null;
  refundStationCode?: string | null;
  originalStationCode?: string | null;
  refundDeviceId: string | null;
  originalSaleDeviceId: string | null;
  providerPayoutStatus: string | null;
  refundClassification: "partial" | "final" | "unknown";
  currency: string;
  currencyPrecision: number | null;
  financialCalculationVersion: number | null;
  originalGrossAmountCents: number;
  originalNetAmountCents: number;
  originalVatAmountCents: number;
  originalPaymentMethod: string | null;
  refundedGrossAmountCents: number | null;
  refundedNetAmountCents: number | null;
  refundedVatAmountCents: number | null;
  refundedQuantity: number | null;
  refundedLineAllocations: PortalCorrectionRefundedLine[];
  cumulativeRefundedGrossAmountCentsAsOfEvent: number | null;
  cumulativeRefundedNetAmountCentsAsOfEvent: number | null;
  cumulativeRefundedVatAmountCentsAsOfEvent: number | null;
  remainingGrossAmountCentsAsOfEvent: number | null;
  remainingNetAmountCentsAsOfEvent: number | null;
  remainingVatAmountCentsAsOfEvent: number | null;
  complete: boolean;
  legacyReconstructed: boolean;
  incompleteLines: boolean;
  issuanceProvenance: "cloud_confirmed_event" | "stored_receipt_event";
  equalOccurredAtTieBreakApplied: boolean;
  missingFields: string[];
  integrityLimitations: string[];
  amountUnitNote: string;
};

export type PortalCorrectionDocumentSummary = Pick<
  PortalCorrectionReceiptDocument,
  | "correctionDocumentId"
  | "displayReference"
  | "displayReferenceKind"
  | "unstableOrdinalHint"
  | "sequenceHintStable"
  | "refundEventId"
  | "originalReceiptId"
  | "originalReceiptNumber"
  | "organizationId"
  | "eventType"
  | "occurredAt"
  | "refundReasonCode"
  | "refundReasonLabel"
  | "refundClassification"
  | "currency"
  | "currencyPrecision"
  | "financialCalculationVersion"
  | "refundedGrossAmountCents"
  | "refundedNetAmountCents"
  | "refundedVatAmountCents"
  | "refundedQuantity"
  | "complete"
  | "legacyReconstructed"
  | "incompleteLines"
  | "issuanceProvenance"
>;

export type PortalCorrectionListResponse = {
  ok: true;
  totalCount: number;
  limit: number;
  offset: number;
  ordering: {
    fields: ["occurredAt", "correctionDocumentId"];
    direction: "asc";
    note?: string;
  };
  corrections: PortalCorrectionDocumentSummary[];
};

export const PORTAL_CORRECTION_PAGE_MAX = 100;

export async function fetchPortalReceiptCorrections(
  receiptId: string,
  query: { limit?: number; offset?: number } = {},
): Promise<PortalCorrectionListResponse> {
  const params = new URLSearchParams();
  if (query.limit != null) params.set("limit", String(query.limit));
  if (query.offset != null) params.set("offset", String(query.offset));
  const qs = params.toString();
  const path = `/portal/receipts/${encodeURIComponent(receiptId)}/corrections${
    qs ? `?${qs}` : ""
  }`;
  const payload = await authGet<PortalCorrectionListResponse | { ok?: false }>(
    path,
  );
  if (
    !payload ||
    payload.ok !== true ||
    !Array.isArray(payload.corrections) ||
    !Number.isInteger(payload.totalCount)
  ) {
    throw new Error(`Invalid correction list from ${path}`);
  }
  return payload;
}

export async function fetchPortalCorrectionDocument(
  receiptId: string,
  eventId: string,
): Promise<PortalCorrectionReceiptDocument> {
  const path = `/portal/receipts/${encodeURIComponent(receiptId)}/corrections/${encodeURIComponent(eventId)}`;
  const payload = await authGet<{
    ok?: boolean;
    document?: PortalCorrectionReceiptDocument;
  }>(path);
  if (!payload?.ok || !payload.document?.correctionDocumentId) {
    throw new Error(`Invalid correction document from ${path}`);
  }
  return payload.document;
}

export type PortalShiftRecord = {
  id: string;
  localShiftId: string;
  status: "open" | "closed";
  cashier: string | null;
  deviceId: string;
  deviceName: string | null;
  businessDate: string;
  startedAt: string;
  endedAt: string | null;
  durationMinutes: number | null;
  openingFloatMinor: number;
  closingFloatMinor: number | null;
  previousClosingFloatMinor: number | null;
  currency: string;
};

export type PortalShiftsQuery = {
  status?: string;
  from?: string;
  to?: string;
  deviceId?: string;
  limit?: number;
};

export async function fetchPortalShifts(
  query: PortalShiftsQuery = {},
): Promise<{ shifts: PortalShiftRecord[] }> {
  const params = new URLSearchParams();
  if (query.status) params.set("status", query.status);
  if (query.from) params.set("from", query.from);
  if (query.to) params.set("to", query.to);
  if (query.deviceId) params.set("deviceId", query.deviceId);
  if (query.limit != null) params.set("limit", String(query.limit));
  const qs = params.toString();
  return authGet<{ shifts: PortalShiftRecord[] }>(
    qs ? `/portal/shifts?${qs}` : "/portal/shifts",
  );
}

export async function fetchPortalDashboardSummary(): Promise<PortalDashboardSummary> {
  return authGet<PortalDashboardSummary>("/portal/dashboard/summary");
}

export async function fetchPortalReportsSummary(
  period: string,
  range?: { from: string; to: string },
): Promise<PortalReportsSummary> {
  const query = new URLSearchParams({ period });
  if (period === "custom" && range) {
    query.set("from", range.from);
    query.set("to", range.to);
  }
  return authGet<PortalReportsSummary>(
    `/portal/reports/summary?${query.toString()}`,
  );
}

export async function fetchPortalInvoices(): Promise<PortalInvoice[]> {
  // Bestehender /portal/invoices-Endpunkt (Liste als Array)
  return authGet<PortalInvoice[]>("/portal/invoices");
}

// ---------- Invoice-Detail & HTML ----------

export async function fetchPortalInvoice(
  id: string,
): Promise<PortalInvoiceDetail> {
  // Erwartet Shape { ok, invoice, customer, org } aus der API
  const data = await authGet<any>(`/portal/invoices/${id}`);
  if (!data.ok) {
    throw new Error(data.message ?? "Rechnung konnte nicht geladen werden.");
  }
  return {
    invoice: data.invoice as PortalInvoice,
    customer: data.customer,
    org: data.org ?? null,
  };
}

export function getPortalInvoiceHtmlUrl(id: string): string {
  return `${API_BASE}/portal/invoices/${id}/html`;
}

export async function fetchPortalInvoiceHtml(id: string): Promise<string> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new Error("Nicht angemeldet.");
  }

  const res = await fetch(getPortalInvoiceHtmlUrl(id), {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  if (!res.ok) {
    throw new Error(`Rechnungs-HTML konnte nicht geladen werden (${res.status}).`);
  }

  return res.text();
}

// ---------- Trial-Lizenz einmalig anlegen ----------

export interface PortalLicenseCreateResponse {
  ok: boolean;
  license?: PortalLicense;
  message?: string;
  reason?: string;
}

export async function createTrialLicense(): Promise<PortalLicense> {
  const token = getStoredPortalToken();
  if (!token) {
    throw new Error("Nicht angemeldet.");
  }

  const res = await fetch(`${API_BASE}/portal/trial-license`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({}),
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as PortalLicenseCreateResponse;

  if (!res.ok || !data.ok || !data.license) {
    if (
      data.reason === "already_had_trial" ||
      data.reason === "trial_already_used"
    ) {
      throw new Error(
        data.message ??
          "Für dieses Konto wurde bereits eine Testlizenz angelegt.",
      );
    }

    if (data.reason === "active_plan_exists") {
      throw new Error(
        data.message ??
          "Für dieses Konto existiert bereits ein aktiver, bezahlter Plan.",
      );
    }

    throw new Error(
      data.message ?? "Testlizenz konnte nicht erstellt werden.",
    );
  }

  return data.license;
}

// ---------- Upgrade (Starter/Pro) ----------

export type PortalUpgradeStartResponse = {
  ok: boolean;
  message?: string;
  reason?: string;
  subscription?: {
    id: string;
    plan: string;
    status: string;
  };
  invoice?: {
    id: string;
    number: string;
    amountCents: number;
    currency: string;
    status: string;
    issuedAt: string;
    dueAt: string;
  };
  redirectUrl?: string;
  paypalOrderId?: string;
};

export async function startPortalUpgrade(
  plan: "starter" | "pro",
): Promise<PortalUpgradeStartResponse> {
  const token = getStoredPortalToken();
  if (!token) throw Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/upgrade/start`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ plan }),
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as PortalUpgradeStartResponse;

  if (!res.ok || !data.ok) {
    throw new Error(
      data.message ?? "Upgrade konnte nicht gestartet werden.",
    );
  }

  return data;
}

// ---------- Support / Kontakt aus Portal ----------

function sanitizePortalClientError(message: string): string {
  const m = message.trim();
  if (
    /postgres|relation |violates|null value|constraint|sqlstate|internal server error/i.test(
      m,
    )
  ) {
    return "Die Anfrage konnte nicht verarbeitet werden. Bitte versuche es später erneut.";
  }
  return m;
}

export interface PortalSupportMessage {
  id: string;
  subject: string;
  message: string;
  status: "open" | "in_progress" | "closed" | string;
  createdAt: string; // ISO
  replyText?: string | null;
  repliedAt?: string | null;
  customerId?: string;
  customerName?: string;
  customerEmail?: string;
}

export async function createPortalSupportMessage(input: {
  subject: string;
  message: string;
}): Promise<PortalSupportMessage> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/support-messages`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(input),
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const ct = res.headers.get("content-type") ?? "";
  let data: any = {};
  if (ct.includes("application/json")) {
    data = await res.json();
  }

  if (!res.ok || data.ok === false) {
    const raw =
      data.error ||
      data.message ||
      "Nachricht konnte nicht gesendet werden.";
    throw new Error(sanitizePortalClientError(String(raw)));
  }

  const msg = (data.item ?? (data.id ? data : null)) as PortalSupportMessage | null;
  if (!msg?.id) {
    throw new Error(
      sanitizePortalClientError(
        "Unerwartete Antwort vom Server. Bitte versuche es erneut.",
      ),
    );
  }
  return msg;
}

export async function fetchPortalSupportMessages(): Promise<
  PortalSupportMessage[]
> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/support-messages`, {
    headers: {
      Authorization: `Bearer ${token}`,
    },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const ct = res.headers.get("content-type") ?? "";
  let data: any = {};
  if (ct.includes("application/json")) {
    data = await res.json();
  }

  if (!res.ok) {
    throw new Error(
      sanitizePortalClientError(
        String(
          data.message ||
            data.error ||
            "Support-Anfragen konnten nicht geladen werden.",
        ),
      ),
    );
  }

  if (Array.isArray(data)) {
    return data as PortalSupportMessage[];
  }

  return (data.items || data.messages || []) as PortalSupportMessage[];
}

// ---------- Business profile ----------

export type PortalBusinessAddress = {
  street?: string;
  city?: string;
  zip?: string;
  country?: string;
};

export type PortalFiscalStatus =
  | "not_required"
  | "required"
  | "required_coming_soon"
  | "pending_setup"
  | "active"
  | "error";

export type PortalComplianceStatus =
  | "incomplete"
  | "ready"
  | "action_required";

export type PortalPosConfigurationStatus = "not_ready" | "ready";

export interface PortalBusinessProfile {
  companyName: string;
  legalName: string;
  country: string | null;
  currency: string;
  currencyLockedAt?: string | null;
  currencyLockNeedsReview?: boolean;
  /** CURRENCY.INTL.1 — currency the country suggests (never enforced). */
  suggestedCurrency?: string | null;
  /** Organization IANA timezone; null = not configured. */
  timezone?: string | null;
  /** Timezone reports actually use (legacy Europe/Berlin when not configured). */
  reportingTimezone?: string;
  defaultLanguage: string;
  businessAddress: PortalBusinessAddress;
  vatId: string;
  taxId: string;
  fiscalStatus: PortalFiscalStatus;
  fiscalProvider: string;
  fiscalProviderDisplayKey: string;
  providerType?: string;
  providerLabel?: string;
  fiscalRequired?: boolean;
  fiscalEnvironment: string;
  complianceStatus: PortalComplianceStatus;
  posConfigurationStatus: PortalPosConfigurationStatus;
  fiscalProfileKey?: string;
  fiscalConfigurationLabel?: string;
  /** @deprecated use fiscalConfigurationLabel */
  fiscalPackage: string;
  receiptMode: "standard" | "certified" | "standard_until_certified" | "certified_germany";
  supportedExports?: string[];
  posDownloadAllowed?: boolean;
  fiscalNotice?: string | null;
  mode?: "api_service" | "standard" | "coming_soon";
  posReadiness: PortalPosConfigurationStatus;
}

export type PortalPosFiscalConfig = {
  country: string | null;
  currency: string;
  fiscalRequired: boolean;
  providerKey: string;
  providerLabel: string;
  providerType: string;
  fiscalStatus: string;
  receiptMode: string;
  fiscalConfigurationLabel: string;
  posDownloadAllowed: boolean;
  fiscalNotice: string | null;
  supportedExports: string[];
  mode: string;
};

export type PortalBusinessPatch = {
  companyName?: string;
  legalName?: string;
  country?: string | null;
  currency?: string;
  /** IANA timezone, or null to clear. */
  timezone?: string | null;
  defaultLanguage?: string;
  businessAddress?: PortalBusinessAddress;
  vatId?: string;
  taxId?: string;
};

type PortalBusinessResponse = {
  ok: boolean;
  business?: PortalBusinessProfile;
  error?: string;
  message?: string;
};

export async function fetchPortalBusiness(): Promise<PortalBusinessProfile> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/business`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as PortalBusinessResponse;

  if (!res.ok || !data.ok || !data.business) {
    throw new Error(
      mapPortalApiError(
        new Error(data.message ?? data.error ?? "business_profile_missing"),
        {
          businessMissing:
            "Complete your Business profile.",
          default:
            data.message ??
            (data.error === "migration_required"
              ? "Business profile storage is not ready. Please contact support or apply the latest database migration."
              : "Business profile could not be loaded."),
        },
      ),
    );
  }

  return data.business;
}

export async function updatePortalBusiness(
  patch: PortalBusinessPatch,
): Promise<PortalBusinessProfile> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/business`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(patch),
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as PortalBusinessResponse;

  if (!res.ok || !data.ok || !data.business) {
    const err = new Error(
      data.message ??
        (data.error === "migration_required"
          ? "Business profile storage is not ready. Please contact support or apply the latest database migration."
          : data.error ?? "Business profile could not be saved."),
    ) as Error & { code?: string };
    // BUSINESS.PROFILE.FIX.1 — keep the API code so the form can translate it.
    err.code = data.error;
    throw err;
  }

  return data.business;
}

export async function fetchPortalBusinessPosConfig(): Promise<PortalPosFiscalConfig> {
  const token = getStoredPortalToken();
  if (!token) throw new Error("Nicht angemeldet.");

  const res = await fetch(`${API_BASE}/portal/business/pos-config`, {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    clearPortalToken();
    throw new Error("Nicht angemeldet.");
  }

  const data = (await res.json()) as {
    ok: boolean;
    config?: PortalPosFiscalConfig;
    error?: string;
  };

  if (!res.ok || !data.ok || !data.config) {
    throw new Error(data.error ?? "POS configuration could not be loaded.");
  }

  return data.config;
}
