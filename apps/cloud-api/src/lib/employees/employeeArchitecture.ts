/**
 * EMP.1b.1 — Documented future architecture (sessions + attribution).
 * Not executable authentication. EMP.1b.2 implements login/session issuance.
 */

/**
 * Future employee session shape (EMP.1b.2).
 * Employee login must never invoke device bind, approval, or license issuance.
 * Station identity remains the authorized device's existing station_code.
 */
export type FutureEmployeeSession = {
  sessionId: string;
  orgId: string;
  employeeId: string;
  deviceId: string;
  issuedAt: string;
  expiresAt: string;
  revokedAt: string | null;
};

/**
 * Combined authorization for future POS operations:
 * 1) Device must already be seat-approved + license-valid (existing paths).
 * 2) Employee session must be active, org-matched, and bound to that device.
 * Neither step creates seats. Session creation ≠ device activation.
 */
export const FUTURE_EMPLOYEE_AUTH_COMBINATION = {
  devicePrerequisite: "existing_authenticatePosDevice_and_seat_binding",
  employeePrerequisite: "emp_1b_2_session_on_authorized_device",
  seatImpact: "none",
  stationSource: "devices.station_code",
} as const;

/**
 * Future new-record attribution (later EMP packages). Additive only.
 * Do not backfill fabricated employee IDs onto historical receipts.
 */
export const FUTURE_TRANSACTION_ATTRIBUTION_FIELDS = [
  "orgId",
  "deviceId",
  "stationCode",
  "employeeId",
  "shiftId",
  "transactionId",
  "receiptNumber",
] as const;

export const EMP_1B1_OUT_OF_SCOPE = [
  "employee_login_endpoints",
  "employee_session_jwts",
  "employee_management_crud_routes",
  "pos_login_changes",
  "multi_station_codes_per_device",
  "historical_employee_backfill",
  "financial_gate_activation",
] as const;
