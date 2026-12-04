/**
 * EMP.1b.2 — Numeric PIN policy for commercial POS.
 * Low entropy → rely on online rate limiting (employeeAuthRateLimit).
 *
 * EMP.PIN.1 — PINs are exactly 4 digits (create, reset and login).
 * Credentials stored under the former 4–8 digit policy are never truncated or
 * rewritten: a longer PIN simply no longer passes input validation, so that
 * employee must receive a new 4-digit PIN through the owner-only reset flow
 * (which rotates the credential and revokes open sessions).
 */

export const EMPLOYEE_PIN_LENGTH = 4;
export const EMPLOYEE_PIN_MIN_LENGTH = EMPLOYEE_PIN_LENGTH;
export const EMPLOYEE_PIN_MAX_LENGTH = EMPLOYEE_PIN_LENGTH;
/** Hard ceiling against oversized payloads (DoS). */
export const EMPLOYEE_PIN_ABSOLUTE_MAX_LENGTH = 32;

export type EmployeePinValidation =
  | { ok: true; pin: string }
  | {
      ok: false;
      reason: "empty" | "non_numeric" | "too_short" | "too_long" | "oversized";
    };

/**
 * Commercial POS PIN: exactly 4 digits, numeric only.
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
