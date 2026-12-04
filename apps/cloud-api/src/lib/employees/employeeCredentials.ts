/**
 * EMP.1b.1 — Credential architecture preparation for EMP.1b.2.
 *
 * Stores hashes only. Does not issue sessions or authenticate employees.
 * Existing local plaintext POS PINs must never be migrated into Cloud.
 */

import bcrypt from "bcryptjs";

export const EMPLOYEE_PIN_ALGORITHM = "bcrypt" as const;
export const EMPLOYEE_PIN_BCRYPT_ROUNDS = 12;

export type EmployeeCredentialPublicMeta = {
  hasPin: boolean;
  pinAlgorithm: typeof EMPLOYEE_PIN_ALGORITHM | null;
  rotatedAt: string | null;
  revokedAt: string | null;
};

/**
 * Hash a PIN for future storage. Never log or return the plaintext.
 * Callers must not persist plaintext.
 */
export async function hashEmployeePin(pin: string): Promise<{
  pinHash: string;
  pinAlgorithm: typeof EMPLOYEE_PIN_ALGORITHM;
}> {
  const normalized = String(pin ?? "");
  if (!normalized) {
    throw new Error("employee_pin_empty");
  }
  const pinHash = await bcrypt.hash(normalized, EMPLOYEE_PIN_BCRYPT_ROUNDS);
  return { pinHash, pinAlgorithm: EMPLOYEE_PIN_ALGORITHM };
}

/** Verify a candidate PIN against a stored hash (for EMP.1b.2 tests / future login). */
export async function verifyEmployeePin(
  pin: string,
  pinHash: string | null | undefined,
): Promise<boolean> {
  if (!pinHash) return false;
  try {
    return await bcrypt.compare(String(pin ?? ""), pinHash);
  } catch {
    return false;
  }
}

export function toCredentialPublicMeta(input: {
  pinHash?: string | null;
  pinAlgorithm?: string | null;
  rotatedAt?: Date | string | null;
  revokedAt?: Date | string | null;
}): EmployeeCredentialPublicMeta {
  const rotatedAt =
    input.rotatedAt instanceof Date
      ? input.rotatedAt.toISOString()
      : input.rotatedAt
        ? String(input.rotatedAt)
        : null;
  const revokedAt =
    input.revokedAt instanceof Date
      ? input.revokedAt.toISOString()
      : input.revokedAt
        ? String(input.revokedAt)
        : null;
  return {
    hasPin: Boolean(input.pinHash),
    pinAlgorithm: input.pinHash ? EMPLOYEE_PIN_ALGORITHM : null,
    rotatedAt,
    revokedAt,
  };
}
