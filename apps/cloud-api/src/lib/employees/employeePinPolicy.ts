/**
 * EMP.1b.2 — Numeric PIN policy for commercial POS.
 * Low entropy → rely on online rate limiting (employeeAuthRateLimit).
 */

export const EMPLOYEE_PIN_MIN_LENGTH = 4;
export const EMPLOYEE_PIN_MAX_LENGTH = 8;
/** Hard ceiling against oversized payloads (DoS). */
export const EMPLOYEE_PIN_ABSOLUTE_MAX_LENGTH = 32;

export type EmployeePinValidation =
  | { ok: true; pin: string }
  | {
      ok: false;
      reason: "empty" | "non_numeric" | "too_short" | "too_long" | "oversized";
    };

/**
 * Recommended commercial POS PIN: 4–8 digits, numeric only.
 * Does not log or echo the PIN.
 */
export function validateEmployeePinInput(raw: unknown): EmployeePinValidation {
  if (raw == null) return { ok: false, reason: "empty" };
  const pin = String(raw);
  if (!pin) return { ok: false, reason: "empty" };
  if (pin.length > EMPLOYEE_PIN_ABSOLUTE_MAX_LENGTH) {
    return { ok: false, reason: "oversized" };
  }
  if (!/^\d+$/.test(pin)) return { ok: false, reason: "non_numeric" };
  if (pin.length < EMPLOYEE_PIN_MIN_LENGTH) {
    return { ok: false, reason: "too_short" };
  }
  if (pin.length > EMPLOYEE_PIN_MAX_LENGTH) {
    return { ok: false, reason: "too_long" };
  }
  return { ok: true, pin };
}
