/**
 * EMP.1b.3 — Display name validation for employee management.
 */

export const EMPLOYEE_DISPLAY_NAME_MIN = 1;
export const EMPLOYEE_DISPLAY_NAME_MAX = 80;

export type DisplayNameValidation =
  | { ok: true; displayName: string }
  | {
      ok: false;
      reason: "empty" | "too_long" | "invalid_chars";
    };

export function validateEmployeeDisplayName(raw: unknown): DisplayNameValidation {
  if (raw == null) return { ok: false, reason: "empty" };
  const displayName = String(raw).trim().replace(/\s+/g, " ");
  if (!displayName) return { ok: false, reason: "empty" };
  if (displayName.length > EMPLOYEE_DISPLAY_NAME_MAX) {
    return { ok: false, reason: "too_long" };
  }
  // Printable characters excluding control chars; allow letters/numbers/spaces/basic punctuation.
  if (!/^[\p{L}\p{N} .'\-_]+$/u.test(displayName)) {
    return { ok: false, reason: "invalid_chars" };
  }
  return { ok: true, displayName };
}
