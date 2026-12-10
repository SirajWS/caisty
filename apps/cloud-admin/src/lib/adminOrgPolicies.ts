// WAVE2-B — Caisty Admin: minimum POS version policy (TAX.1 R2) and read-only
// payment-method correction trail. API calls + pure helpers. Nothing here enables
// enforcement by itself: a change needs an explicit action and a written reason.
import { apiGet, apiPut } from "./api";

export type PosVersionPolicyView = {
  ok: true;
  globalMinimumVersion: string | null;
  effective: boolean;
  policy: {
    orgId: string;
    minVersionEnforced: boolean;
    revision: number;
    updatedAt: string | null;
    source: "server" | "default" | "unavailable";
  };
  events: Array<{
    revision: number;
    minVersionEnforced: boolean;
    previousMinVersionEnforced: boolean;
    changeSource: "admin" | "onboarding";
    changeReason: string;
    updatedByAdminUserId: string;
    updatedAt: string;
  }>;
};

export type PaymentCorrectionItem = {
  eventId: string;
  occurredAt: string;
  correctedAt: string | null;
  previousMethod: string | null;
  newMethod: string | null;
  amountMinor: number | null;
  currency: string | null;
  reasonCode: string | null;
  actorType: string | null;
  actorName: string | null;
  deviceId: string | null;
  paymentId: string | null;
  localOrderId: string | null;
  correctionId: string | null;
};

export const fetchPosVersionPolicy = (orgId: string) =>
  apiGet<PosVersionPolicyView>(`/admin/orgs/${encodeURIComponent(orgId)}/pos-version-policy`);

export const savePosVersionPolicy = (
  orgId: string,
  body: { expectedRevision: number; minVersionEnforced: boolean; reason: string },
) => apiPut<typeof body, { ok: boolean }>(`/admin/orgs/${encodeURIComponent(orgId)}/pos-version-policy`, body);

export const fetchPaymentCorrections = (orgId: string) =>
  apiGet<{ ok: true; items: PaymentCorrectionItem[] }>(`/admin/orgs/${encodeURIComponent(orgId)}/payment-corrections`);

/** Same bounds as the server (10..500 characters after trimming). */
export function validatePolicyReason(reason: string): string | null {
  const n = reason.trim().length;
  if (n < 10) return "Enter a reason of at least 10 characters.";
  if (n > 500) return "The reason may have at most 500 characters.";
  return null;
}

/** What the setting means in plain words; the global minimum must also be configured. */
export function describePosVersionState(v: Pick<PosVersionPolicyView, "globalMinimumVersion" | "effective" | "policy">): string {
  if (v.policy.source === "unavailable") return "Policy storage could not be read.";
  if (!v.policy.minVersionEnforced) return "Not enforced for this organization (default).";
  if (!v.globalMinimumVersion) return "Opted in, but no global minimum version is configured, so nothing is enforced.";
  return v.effective
    ? `Enforced: registers older than ${v.globalMinimumVersion} cannot start new sales.`
    : "Opted in, not effective.";
}

/** Amount in major units with the currency's usual 2 or 3 decimals; presentation only. */
export function formatCorrectionAmount(minor: number | null, currency: string | null): string {
  if (minor == null) return "—";
  const p = currency && ["TND", "KWD", "BHD", "OMR", "JOD", "LYD", "IQD"].includes(currency) ? 3 : 2;
  const abs = String(Math.abs(Math.round(minor))).padStart(p + 1, "0");
  return `${minor < 0 ? "-" : ""}${abs.slice(0, -p)}.${abs.slice(-p)}${currency ? ` ${currency}` : ""}`;
}
