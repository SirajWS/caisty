import { eq } from "drizzle-orm";

import { db } from "../db/client.js";
import { businessProfiles } from "../db/schema/businessProfiles.js";
import { isSupportedBusinessCurrency } from "../../../../packages/business-currency/src/index.ts";

type LockTx = {
  select: typeof db.select;
  update: typeof db.update;
};

export function isBusinessCurrencyLocked(
  row: { currencyLockedAt?: Date | null } | null | undefined,
): boolean {
  return Boolean(row?.currencyLockedAt);
}

export function businessCurrencyNeedsReview(
  currency: string | null | undefined,
): boolean {
  return !isSupportedBusinessCurrency(currency);
}

export function currencyLockError(message: string) {
  return {
    ok: false as const,
    error: "currency_locked" as const,
    message,
  };
}

export type BusinessLockViolation = {
  error: "country_locked" | "currency_locked";
  message: string;
};

/**
 * BUSINESS.PROFILE.FIX.1 — after the first POS activation the business country
 * and currency are both locked. The lock is the profile's `currencyLockedAt`
 * timestamp, which is never cleared (device deactivation or removal keeps it).
 * Re-sending the unchanged values is allowed so other fields stay editable.
 */
export function businessLockViolation(
  existing: {
    country: string | null;
    currency: string | null;
    currencyLockedAt?: Date | null;
  },
  requested: { country?: unknown; currency?: unknown },
  normalizeCountry: (value: string | null | undefined) => string | null,
): BusinessLockViolation | null {
  if (!isBusinessCurrencyLocked(existing)) return null;

  if (requested.country !== undefined) {
    // Compare normalized codes, falling back to the raw upper-case code so the
    // lock never depends on the country catalogue being loaded.
    const code = (value: unknown) => {
      const raw = typeof value === "string" ? value.trim() : "";
      return raw ? (normalizeCountry(raw) ?? raw.toUpperCase()) : null;
    };
    if (code(requested.country) !== code(existing.country)) {
      return {
        error: "country_locked",
        message:
          "Business country is locked because your POS has been activated.",
      };
    }
  }

  if (typeof requested.currency === "string") {
    const cur = requested.currency.trim().toUpperCase().slice(0, 3);
    if (cur !== String(existing.currency ?? "").trim().toUpperCase()) {
      return {
        error: "currency_locked",
        message:
          "Business currency is locked because your POS has been activated.",
      };
    }
  }

  return null;
}

export async function lockBusinessCurrencyIfNeeded(
  orgId: string,
  tx: LockTx = db,
): Promise<
  | { ok: true; lockedAt: Date | null }
  | { ok: false; code: "BUSINESS_CURRENCY_INVALID"; message: string }
> {
  const [row] = await tx
    .select({
      currency: businessProfiles.currency,
      currencyLockedAt: businessProfiles.currencyLockedAt,
    })
    .from(businessProfiles)
    .where(eq(businessProfiles.orgId, orgId))
    .for("update")
    .limit(1);

  if (!row) {
    return {
      ok: false,
      code: "BUSINESS_CURRENCY_INVALID",
      message: "Complete business setup before activating a POS device.",
    };
  }

  if (!isSupportedBusinessCurrency(row.currency)) {
    return {
      ok: false,
      code: "BUSINESS_CURRENCY_INVALID",
      message:
        "Business currency is missing or unsupported. Set a valid currency before activating POS.",
    };
  }

  if (row.currencyLockedAt) {
    return { ok: true, lockedAt: row.currencyLockedAt };
  }

  const now = new Date();
  const [updated] = await tx
    .update(businessProfiles)
    .set({
      currencyLockedAt: now,
      updatedAt: now,
    })
    .where(eq(businessProfiles.orgId, orgId))
    .returning({ currencyLockedAt: businessProfiles.currencyLockedAt });

  return { ok: true, lockedAt: updated?.currencyLockedAt ?? now };
}
